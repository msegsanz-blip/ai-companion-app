/**
 * Eliminación definitiva de cuenta (servidor). Pasos, todos idempotentes y en este orden:
 *   1. Stripe (TEST): cancela suscripciones, caduca pagos abiertos y borra el cliente. Las referencias se anotan antes
 *      en account_deletions para poder reanudar aunque la cuenta ya no exista.
 *   2. Storage: borra todos los archivos del usuario (carpeta `<userId>/` de los buckets `media` y `locked`).
 *   3. Supabase Auth: borra el usuario; la base de datos borra en cascada perfil, pareja, conversaciones, mensajes,
 *      memoria, multimedia, monedero, reservas, suscripción y aceptaciones (migración 0018: el pago queda sin persona).
 *   4. Storage otra vez (por si otra pestaña subió algo entre medias) y comprobación de que no queda nada.
 * Un fallo antes del paso 3 no borra la cuenta: el usuario puede reintentar. Un fallo después queda pendiente y se
 * completa desde la tarea programada (resumePendingDeletions), sin necesidad de sesión.
 *
 * Este módulo no lee cookies ni el cuerpo de la petición: recibe el userId ya verificado por la ruta.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type Stripe from "stripe";

export const CONFIRM_PHRASE = "ELIMINAR";
export const USER_BUCKETS = ["media", "locked"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class DeletionError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.status = status;
  }
}

export type DeletionDeps = {
  db: SupabaseClient;
  /** Cliente de Stripe TEST, o null si los pagos no están configurados. */
  stripe: (() => Stripe) | null;
  log?: (entry: Record<string, unknown>) => void;
  /**
   * Opcional: confirmación por correo. Se llama una vez borrada la cuenta, con la dirección leída justo antes (solo en
   * memoria; no se guarda en account_deletions). Nunca afecta a la eliminación: sus errores se ignoran.
   */
  notifyDeleted?: (deletionId: string, email: string) => Promise<unknown>;
};

export type DeletionResult = { status: "completed" } | { status: "pending"; step: string };

type DeletionRow = { id: string; user_id: string; step: string; stripe_customers: string[]; attempts: number };

const defaultLog = (entry: Record<string, unknown>) => console.info(JSON.stringify({ event: "account", op: "delete", ...entry }));

/* ------------------------------------------------------------------------------------------- Storage */

/** Todas las rutas de archivo bajo `prefix` (recorre subcarpetas). */
export async function listTree(db: SupabaseClient, bucket: string, prefix: string): Promise<string[]> {
  const out: string[] = [];
  const pending = [prefix];
  while (pending.length) {
    const dir = pending.pop()!;
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await db.storage.from(bucket).list(dir, { limit: 1000, offset });
      if (error) throw new Error(`storage list ${bucket}: ${error.message}`);
      for (const entry of data ?? []) {
        const path = `${dir}/${entry.name}`;
        // Las carpetas no tienen id: se recorren.
        if (entry.id === null) pending.push(path);
        else out.push(path);
      }
      if (!data || data.length < 1000) break;
    }
  }
  return out;
}

/** Borra todos los archivos del usuario. Devuelve cuántos borró. Falla si, tras varios intentos, aún queda alguno. */
export async function purgeUserStorage(db: SupabaseClient, userId: string): Promise<number> {
  let removed = 0;
  for (const bucket of USER_BUCKETS) {
    for (let round = 0; ; round++) {
      const paths = await listTree(db, bucket, userId);
      if (!paths.length) break;
      if (round >= 4) throw new Error(`storage ${bucket}: quedan ${paths.length} archivos`);
      for (let i = 0; i < paths.length; i += 100) {
        const { error } = await db.storage.from(bucket).remove(paths.slice(i, i + 100));
        if (error) throw new Error(`storage remove ${bucket}: ${error.message}`);
      }
      removed += paths.length;
    }
  }
  return removed;
}

/* -------------------------------------------------------------------------------------------- Stripe */

const isMissing = (e: unknown) => (e as { code?: string; statusCode?: number })?.code === "resource_missing" || (e as { statusCode?: number })?.statusCode === 404;

async function ignoreMissing<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    if (isMissing(e)) return null;
    throw e;
  }
}

/** Clientes de Stripe del usuario: los guardados en la base de datos y los que lleven su user_id en metadata. */
async function stripeCustomersFor(deps: DeletionDeps, userId: string, known: string[]) {
  const refs = new Set(known);
  const { data, error } = await deps.db.from("payment_customers").select("customer_ref").eq("user_id", userId);
  if (error) throw new Error(`payment_customers: ${error.message}`);
  for (const r of data ?? []) refs.add(r.customer_ref as string);
  if (deps.stripe) {
    const found = await deps.stripe().customers.search({ query: `metadata['user_id']:'${userId}'`, limit: 100 });
    for (const c of found.data) refs.add(c.id);
  }
  return [...refs];
}

/** Cancela suscripciones, caduca los pagos abiertos y borra el cliente. Repetible: lo ya hecho se salta. */
export async function closeStripeCustomer(s: Stripe, ref: string) {
  const customer = await ignoreMissing(s.customers.retrieve(ref));
  if (!customer || customer.deleted) return { canceled: 0, expired: 0, deleted: false };
  if (customer.livemode) throw new Error("cliente LIVE: no se toca en esta fase");
  let canceled = 0;
  let expired = 0;
  for (const sub of (await s.subscriptions.list({ customer: ref, status: "all", limit: 100 })).data) {
    if (sub.status === "canceled" || sub.status === "incomplete_expired") continue;
    // Cancelación inmediata, sin prorrateo ni factura final (la cuenta deja de existir).
    if (await ignoreMissing(s.subscriptions.cancel(sub.id, { invoice_now: false, prorate: false }))) canceled++;
  }
  for (const cs of (await s.checkout.sessions.list({ customer: ref, status: "open", limit: 100 })).data) {
    if (await ignoreMissing(s.checkout.sessions.expire(cs.id))) expired++;
  }
  const deleted = !!(await ignoreMissing(s.customers.del(ref)));
  return { canceled, expired, deleted };
}

/* ---------------------------------------------------------------------------------------------- Auth */

async function authUserExists(db: SupabaseClient, userId: string) {
  const { data, error } = await db.auth.admin.getUserById(userId);
  if (error && (error.status === 404 || /not.found/i.test(error.message))) return false;
  if (error) throw new Error(`auth get: ${error.message}`);
  return !!data.user;
}

/** Dirección de la cuenta para la confirmación (null si no se puede leer: la eliminación sigue igual). */
async function authEmail(db: SupabaseClient, userId: string): Promise<string | null> {
  try {
    const { data } = await db.auth.admin.getUserById(userId);
    return data.user?.email ?? null;
  } catch {
    return null;
  }
}

async function deleteAuthUser(db: SupabaseClient, userId: string) {
  const { error } = await db.auth.admin.deleteUser(userId); // borrado definitivo (no «soft delete»): libera correo y Google
  if (error && !(error.status === 404 || /not.found/i.test(error.message))) throw new Error(`auth delete: ${error.message}`);
}

/* ------------------------------------------------------------------------------------------- Proceso */

async function step(db: SupabaseClient, id: string, name: string, error: string | null = null, customers: string[] | null = null) {
  const { error: e } = await db.rpc("account_deletion_step", { p_id: id, p_step: name, p_error: error, p_customers: customers });
  if (e) throw new Error(`account_deletion_step: ${e.message}`);
}

export async function deleteAccount(deps: DeletionDeps, userId: string): Promise<DeletionResult> {
  const log = deps.log ?? defaultLog;
  if (!UUID.test(userId)) throw new DeletionError("Usuario no válido.", 400);
  const begin = await deps.db.rpc("account_deletion_begin", { p_user: userId });
  if (begin.error) throw new DeletionError("No se pudo iniciar la eliminación. Inténtalo de nuevo.", 503);
  const row = (begin.data as DeletionRow[] | null)?.[0];
  if (!row) throw new DeletionError("La eliminación de tu cuenta ya está en curso. Espera unos segundos y vuelve a intentarlo.", 409);

  let current = "stripe";
  let authDeleted = !(await authUserExists(deps.db, userId).catch(() => true));
  try {
    // 1. Stripe
    const refs = authDeleted ? row.stripe_customers : await stripeCustomersFor(deps, userId, row.stripe_customers);
    await step(deps.db, row.id, "stripe", null, refs);
    if (refs.length && !deps.stripe) throw new Error("pagos no configurados: no se pueden cancelar las suscripciones");
    for (const ref of refs) log({ step: "stripe", attempt: row.attempts, ...(await closeStripeCustomer(deps.stripe!(), ref)) });

    // 2. Archivos
    current = "storage";
    await step(deps.db, row.id, current);
    log({ step: current, attempt: row.attempts, removed: await purgeUserStorage(deps.db, userId) });

    // 3. Cuenta (y en cascada todos los datos de la base de datos)
    current = "auth";
    await step(deps.db, row.id, current);
    const email = deps.notifyDeleted && !authDeleted ? await authEmail(deps.db, userId) : null;
    await deleteAuthUser(deps.db, userId);
    authDeleted = true;
    log({ step: current, attempt: row.attempts, outcome: "deleted" });
    if (email && deps.notifyDeleted) await deps.notifyDeleted(row.id, email).catch(() => undefined);

    // 4. Archivos subidos entre medias y comprobación final
    current = "storage_final";
    await step(deps.db, row.id, current);
    await purgeUserStorage(deps.db, userId);
    current = "verify";
    await step(deps.db, row.id, current);
    const fin = await deps.db.rpc("account_deletion_finish", { p_id: row.id });
    if (fin.error) throw new Error(`account_deletion_finish: ${fin.error.message}`);
    if (fin.data !== "completed") throw new Error(String(fin.data));
    log({ step: "completed", attempt: row.attempts });
    return { status: "completed" };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    log({ step: current, attempt: row.attempts, outcome: "failed", error: message.slice(0, 200) });
    await step(deps.db, row.id, current, message).catch(() => undefined);
    // Sin borrar la cuenta todavía: nada irreversible salvo lo ya cancelado; el usuario puede reintentar.
    if (!authDeleted) throw new DeletionError("No se pudo completar la eliminación. Tu cuenta sigue activa; inténtalo de nuevo en unos minutos.", 503);
    return { status: "pending", step: current };
  }
}

/** Reanuda borrados interrumpidos DESPUÉS de borrar la cuenta (los anteriores los reintenta el propio usuario). */
export async function resumePendingDeletions(deps: DeletionDeps) {
  const { data, error } = await deps.db.rpc("account_deletion_pending", { p_limit: 20 });
  if (error) throw new Error(`account_deletion_pending: ${error.message}`);
  const results: { id: string; status: string }[] = [];
  for (const row of (data ?? []) as DeletionRow[]) {
    if (await authUserExists(deps.db, row.user_id)) {
      results.push({ id: row.id, status: "awaiting_user" });
      continue;
    }
    try {
      results.push({ id: row.id, status: (await deleteAccount(deps, row.user_id)).status });
    } catch (e) {
      results.push({ id: row.id, status: e instanceof DeletionError && e.status === 409 ? "busy" : "failed" });
    }
  }
  return results;
}
