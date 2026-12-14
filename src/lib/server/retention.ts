import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StoreError } from "@/lib/server/store";

/**
 * Eliminación de parejas en una bajada de plan (0025, partner_retention_*). Reglas para el usuario:
 * - elige expresamente qué parejas conserva y confirma que las demás se ELIMINAN DEFINITIVAMENTE (sin recuperación);
 * - nada se elimina hasta que la bajada es EFECTIVA (fin del periodo pagado) y la suscripción está activa; cancelar la
 *   suscripción o un impago nunca eliminan nada;
 * - internamente, la fila se marca (deleted_at, oculta por RLS) y se purga tras RETENTION_DAYS: es solo una protección
 *   técnica ante errores operativos (p. ej. un webhook erróneo), NO una restauración que se ofrezca al usuario;
 * - la purga es diferida, idempotente, borra primero los archivos y solo se ejecuta si se activa expresamente
 *   (PARTNER_PURGE_ENABLED=true); por defecto solo informa de lo que purgaría.
 */
export { RETENTION_DAYS, purgeDate } from "@/lib/kascai/retention";

export type RetentionRequest = { id: string; targetPlan: string; keepIds: string[]; status: "pending" | "confirmed" };

async function call<T>(db: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) {
    console.info(JSON.stringify({ event: "retention", fn, outcome: "error", code: error.code }));
    throw new StoreError("No se ha podido completar la operación con tus parejas. Inténtalo de nuevo.", 503);
  }
  return (Array.isArray(data) ? data[0] : data) as T;
}


/** Petición abierta (pendiente de Stripe o confirmada y a la espera de que la bajada sea efectiva). */
export async function openRetention(db: SupabaseClient, userId: string): Promise<RetentionRequest | null> {
  const { data, error } = await db
    .from("partner_retention_requests")
    .select("id, target_plan, keep_ids, status")
    .eq("user_id", userId)
    .in("status", ["pending", "confirmed"])
    .limit(1);
  if (error) throw new StoreError("No se ha podido consultar el cambio de plan.", 503);
  const r = (data ?? [])[0] as { id: string; target_plan: string; keep_ids: string[]; status: RetentionRequest["status"] } | undefined;
  return r ? { id: r.id, targetPlan: r.target_plan, keepIds: r.keep_ids, status: r.status } : null;
}

export const requestRetention = (db: SupabaseClient, userId: string, targetPlan: string, keep: string[]) =>
  call<{ outcome: "pending" | "not_needed" | "invalid_plan" | "wrong_count" | "not_found"; request_id: string | null }>(db, "partner_retention_request", {
    p_user: userId,
    p_target_plan: targetPlan,
    p_keep: keep,
  });

export const confirmRetention = (db: SupabaseClient, userId: string, requestId: string, providerRef: string) =>
  call<string>(db, "partner_retention_confirm", { p_user: userId, p_request: requestId, p_provider_ref: providerRef });

export const cancelRetention = (db: SupabaseClient, userId: string, requestId: string, reason: string) =>
  call<string>(db, "partner_retention_cancel", { p_user: userId, p_request: requestId, p_reason: reason });

/**
 * Tras sincronizar la suscripción (webhook o consulta a Stripe): si la bajada ya es efectiva, retira las parejas no
 * elegidas (idempotente; la base de datos comprueba el plan vigente). Si la suscripción terminó (cancelada o caducada),
 * la petición se anula sin tocar ninguna pareja. Un impago (past_due) no cambia nada: se aplica cuando vuelva a estar activa.
 */
export async function settleRetention(db: SupabaseClient, userId: string, status: string): Promise<string> {
  const open = await openRetention(db, userId);
  if (!open) return "none";
  if (status === "canceled" || status === "expired") {
    await cancelRetention(db, userId, open.id, "subscription_ended");
    return "canceled";
  }
  if (open.status !== "confirmed") return "pending";
  // Impago: aunque el cambio ya sea efectivo, no se retira nada hasta que la suscripción vuelva a estar activa.
  if (status !== "active") return "waiting_payment";
  const r = await call<{ outcome: string; retired: number }>(db, "partner_retention_apply", { p_user: userId, p_request: open.id });
  console.info(JSON.stringify({ event: "retention", op: "apply", outcome: r.outcome, retired: r.retired }));
  return `${r.outcome}:${r.retired}`;
}

/** Archivos de una pareja (retrato, multimedia, originales y vistas previas), solo bajo la carpeta del usuario. */
async function partnerFiles(db: SupabaseClient, userId: string, characterId: string): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const add = (bucket: string, path: string | null) => {
    if (path && path.startsWith(`${userId}/`)) out.set(bucket, [...new Set([...(out.get(bucket) ?? []), path])]);
  };
  const { data: items, error } = await db.from("media_items").select("original_path, original_bucket, preview_path").eq("user_id", userId).eq("character_id", characterId);
  if (error) throw new Error(`media_items: ${error.message}`);
  for (const it of (items ?? []) as { original_path: string; original_bucket: string | null; preview_path: string | null }[]) {
    add(it.original_bucket ?? "media", it.original_path);
    add("media", it.preview_path);
  }
  const pending = [`${userId}/${characterId}`];
  while (pending.length) {
    const dir = pending.pop()!;
    for (let offset = 0; ; offset += 1000) {
      const { data, error: e } = await db.storage.from("media").list(dir, { limit: 1000, offset });
      if (e) throw new Error(`storage list: ${e.message}`);
      for (const entry of data ?? []) {
        if (entry.id === null) pending.push(`${dir}/${entry.name}`);
        else add("media", `${dir}/${entry.name}`);
      }
      if (!data || data.length < 1000) break;
    }
  }
  return out;
}

export type PurgeReport = { enabled: boolean; due: number; purged: number; filesRemoved: number; pending: number; errors: number };

/**
 * Purga diferida de parejas retiradas con el plazo vencido. Idempotente: si falla a mitad, la siguiente ejecución
 * vuelve a encontrar lo que quede. Primero borra los archivos y después la fila (partner_purge solo borra si no quedan
 * archivos y el plazo venció). Sin `enabled` solo cuenta lo que purgaría (no borra nada).
 */
export async function purgeRetired(db: SupabaseClient, { enabled, limit = 50 }: { enabled: boolean; limit?: number }): Promise<PurgeReport> {
  const { data, error } = await db.rpc("partner_purge_due", { p_limit: limit });
  if (error) throw new StoreError("No se ha podido consultar la purga.", 503);
  const due = (data ?? []) as { user_id: string; character_id: string }[];
  const report: PurgeReport = { enabled, due: due.length, purged: 0, filesRemoved: 0, pending: 0, errors: 0 };
  if (!enabled) return report;
  for (const d of due) {
    try {
      const files = await partnerFiles(db, d.user_id, d.character_id);
      for (const [bucket, paths] of files) {
        for (let i = 0; i < paths.length; i += 100) {
          const { error: e } = await db.storage.from(bucket).remove(paths.slice(i, i + 100));
          if (e) throw new Error(`storage remove: ${e.message}`);
        }
        report.filesRemoved += paths.length;
      }
      const { data: outcome, error: e } = await db.rpc("partner_purge", { p_user: d.user_id, p_character: d.character_id });
      if (e) throw new Error(`partner_purge: ${e.message}`);
      if (outcome === "purged") report.purged++;
      else report.pending++;
    } catch (err) {
      report.errors++;
      console.info(JSON.stringify({ event: "retention", op: "purge", outcome: "error", detail: err instanceof Error ? err.message.slice(0, 120) : "error" }));
    }
  }
  console.info(JSON.stringify({ event: "retention", op: "purge", ...report }));
  return report;
}
