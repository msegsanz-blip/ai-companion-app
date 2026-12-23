import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Session } from "@/lib/server/store";
import { costQuestion, creditsText } from "@/lib/kascai/credits";
import { StoreError } from "@/lib/server/store";

/**
 * Acceso a las funciones de negocio de la base de datos (migraciones 0008-0010). Se ejecutan con la clave de
 * servicio y SIEMPRE con el usuario de la sesión verificada; nunca con un id enviado por el navegador.
 */
async function rpc<T>(session: Session, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await session.db.rpc(fn, { p_user: session.userId, ...args });
  if (error) {
    console.info(JSON.stringify({ event: "billing", fn, outcome: "error", code: error.code }));
    throw new StoreError("No se pudo comprobar tu saldo. Inténtalo de nuevo.", 503);
  }
  return data as T;
}
const first = <T>(rows: T[] | T | null): T | null => (Array.isArray(rows) ? (rows[0] ?? null) : rows);

export type Reservation = {
  /**
   * Solo "reserved" autoriza a generar. Una clave ya usada (migración 0015) nunca autoriza otra generación:
   * in_progress (se está generando), completed (ya entregada y cobrada: se recupera de la conversación),
   * released (falló y se devolvió: hay que pedirla con otra clave), key_conflict (clave de otro contenido).
   */
  outcome:
    | "reserved"
    | "in_progress"
    | "completed"
    | "released"
    | "key_conflict"
    | "confirmation_required"
    | "insufficient_credits"
    | "limit_reached"
    | "unavailable";
  hold_id: string | null;
  source: "trial_visible" | "trial_blurred" | "plan" | "credits" | null;
  credits: number;
  locked: boolean;
};
export type ContentKind = "photo" | "audio" | "video_5s";

export async function reserve(session: Session, kind: ContentKind, idempotencyKey: string, confirmCredits: boolean) {
  // Antes de comprobar el saldo, se devuelven las reservas de vídeo abandonadas del usuario (M-6).
  await expireHolds(session);
  const r = first(await rpc<Reservation[]>(session, "billing_reserve", { p_kind: kind, p_idempotency_key: idempotencyKey, p_confirm_credits: confirmCredits }));
  if (!r) throw new StoreError("No se pudo reservar la generación.", 503);
  return r;
}
/**
 * Reserva sin ningún gasto automático (0030): prueba visible → plan → créditos SOLO con `confirmCredits` (la pulsación
 * del usuario en la tarjeta, comprobada con creditsConfirmed). Nunca reserva fotos difuminadas de prueba.
 */
export async function reserveExplicit(session: Session, kind: ContentKind, idempotencyKey: string, confirmCredits = false) {
  await expireHolds(session);
  const r = first(await rpc<Reservation[]>(session, "billing_reserve_explicit", { p_kind: kind, p_idempotency_key: idempotencyKey, p_confirm_credits: confirmCredits }));
  if (!r) throw new StoreError("No se pudo reservar la generación.", 503);
  return r;
}

/** Nota de voz pedida (0030): solo lo incluido en el plan; sin cuota, la pareja responde por escrito con una tarjeta. */
export async function reserveVoiceExplicit(session: Session, chars: number, idempotencyKey: string, messageId: string) {
  const r = first(await rpc<VoiceReservation[]>(session, "billing_reserve_voice_explicit", { p_chars: chars, p_idempotency_key: idempotencyKey, p_message: messageId }));
  if (!r) throw new StoreError("No se pudo reservar la nota de voz.", 503);
  return { ...r, auto_enabled: false };
}

/** Tarjeta pendiente (0030) sobre un mensaje de la pareja ya guardado. Devuelve su id. */
export async function offerCreate(session: Session, characterId: string, messageId: string, kind: ContentKind, request: string) {
  const id = await rpc<string>(session, "offer_create", { p_character: characterId, p_message: messageId, p_kind: kind, p_request: request });
  if (!id) throw new StoreError("No se pudo guardar la tarjeta.", 503);
  return id;
}

export type OfferStart = Omit<Reservation, "locked" | "outcome"> & {
  outcome: Reservation["outcome"] | "not_found";
  offer_id: string | null;
  message_id: string | null;
  character_id: string | null;
  kind: ContentKind | null;
  request: string | null;
  idempotency_key: string | null;
};
/**
 * Desbloqueo de una tarjeta con UNA reserva por intento (fila bloqueada en la base de datos): una doble pulsación o un
 * segundo dispositivo reciben `in_progress`; una entregada, `completed`. `confirm` es la pulsación ya comprobada.
 */
export async function offerBegin(session: Session, offerId: string, confirm: boolean) {
  const r = first(await rpc<OfferStart[]>(session, "offer_begin", { p_offer: offerId, p_confirm: confirm }));
  if (!r) throw new StoreError("No se pudo desbloquear.", 503);
  return r;
}

/** Cierra el intento: entregado (definitivo) o la tarjeta vuelve a estar disponible (la reserva se libera aparte). */
export const offerSettle = (session: Session, offerId: string, delivered: boolean) => rpc<string>(session, "offer_settle", { p_offer: offerId, p_delivered: delivered });

/** Confirma el cobro (una sola vez) y guarda el mensaje entregado, para recuperarlo si se repite la clave. */
export const capture = (session: Session, holdId: string, opts: { mediaId?: string; messageId?: string } = {}) =>
  rpc<string>(session, "billing_capture", { p_hold: holdId, p_media: opts.mediaId ?? null, p_message: opts.messageId ?? null });

/** Mensaje entregado con una reserva ya cobrada (solo del propio usuario). */
export async function deliveredMessageId(session: Session, holdId: string): Promise<string | null> {
  const { data } = await session.db.from("generation_holds").select("message_id").eq("id", holdId).eq("user_id", session.userId).maybeSingle();
  return (data?.message_id as string | null) ?? null;
}

/** Aviso cuando se repite una clave ya usada (nunca se genera otra vez con ella). */
export function reusedKeyMessage(outcome: "in_progress" | "completed" | "released" | "key_conflict", what: "la foto" | "el vídeo") {
  switch (outcome) {
    case "in_progress":
      return what === "la foto" ? "Esta foto ya se está generando. Aparecerá en la conversación en cuanto esté lista." : "Este vídeo ya se está generando. Aparecerá en la conversación en cuanto esté listo.";
    case "completed":
      return `${what === "la foto" ? "Esta foto ya se generó" : "Este vídeo ya se generó"} y está en la conversación. No se ha vuelto a cobrar.`;
    case "released":
      return `Esa petición terminó con un error y no se cobró. Vuelve a pedir ${what}.`;
    default:
      return "Esta petición no es válida. Vuelve a intentarlo.";
  }
}
export const release = (session: Session, holdId: string, reason: "failed" | "expired" = "failed") =>
  rpc<string>(session, "billing_release", { p_hold: holdId, p_reason: reason });

/**
 * Vídeo en proceso que se sigue consultando: su reserva no caduca (0017, tope 3 h). Devuelve el estado de la reserva.
 * Nunca bloquea la consulta: si falla, se intentará en la siguiente.
 */
export async function extendHold(session: Session, holdId: string) {
  try {
    return await rpc<string>(session, "billing_extend_hold", { p_hold: holdId });
  } catch {
    return "error";
  }
}

/**
 * Único paso que autoriza entregar un vídeo terminado (0017): cobra la reserva vigente, no vuelve a cobrar una ya
 * cobrada y, si caducó, intenta un nuevo cobro con la misma fuente (créditos confirmados o vídeo del plan).
 * Solo "captured" permite entregarlo.
 */
export const settleVideo = (session: Session, holdId: string, messageId: string) =>
  rpc<"captured" | "released" | "insufficient_credits" | "limit_reached">(session, "billing_settle_video", { p_hold: holdId, p_message: messageId });

/** Aviso cuando un vídeo terminado no se entrega porque no se ha podido cobrar. */
export function undeliveredVideoMessage(outcome: string) {
  switch (outcome) {
    case "insufficient_credits":
      return "Tu vídeo terminó cuando su reserva ya había caducado y ahora no tienes los créditos que cuesta. No se ha entregado ni se ha cobrado.";
    case "limit_reached":
      return "Tu vídeo terminó cuando su reserva ya había caducado y ya no te quedan vídeos incluidos este mes. No se ha entregado ni se ha cobrado.";
    default:
      return "Este vídeo no se pudo completar. No se han descontado créditos.";
  }
}

type ExpiredHold = { hold_id: string; user_id: string; outcome: string };
function logExpired(rows: ExpiredHold[] | null, scope: "user" | "all") {
  const released = (rows ?? []).filter((r) => r.outcome === "released").length;
  if (rows?.length) console.info(JSON.stringify({ event: "billing", fn: "billing_expire_holds", scope, checked: rows.length, released }));
  return released;
}

/**
 * Libera las reservas de vídeo caducadas del usuario de la sesión (migración 0016). Nunca bloquea la petición:
 * si falla, la reserva sigue retenida y se volverá a intentar en la siguiente operación.
 */
export async function expireHolds(session: Session) {
  try {
    const { data, error } = await session.db.rpc("billing_expire_holds", { p_user: session.userId, p_limit: 20 });
    if (error) throw error;
    return logExpired(data as ExpiredHold[], "user");
  } catch (e) {
    console.info(JSON.stringify({ event: "billing", fn: "billing_expire_holds", outcome: "error", code: (e as { code?: string })?.code ?? null }));
    return 0;
  }
}

/** Limpieza global (todas las cuentas), para la tarea programada protegida por CRON_SECRET. */
export async function expireAllHolds(db: SupabaseClient, limit = 200) {
  const { data, error } = await db.rpc("billing_expire_holds", { p_user: null, p_limit: limit });
  if (error) throw new StoreError("No se pudieron liberar las reservas caducadas.", 503);
  const rows = (data ?? []) as ExpiredHold[];
  return { checked: rows.length, released: logExpired(rows, "all") };
}

export async function unlock(session: Session, mediaId: string, confirmCredits: boolean) {
  return first(await rpc<{ outcome: string; credits: number }[]>(session, "billing_unlock", { p_media: mediaId, p_confirm_credits: confirmCredits })) ?? { outcome: "not_found", credits: 0 };
}

/**
 * Saldo disponible (comprado menos reservado) para mostrarlo junto al coste antes de confirmar (fase 4 UX).
 * Solo informativo: el cobro lo decide siempre la base de datos. Si no se puede leer, null (la interfaz lo omite).
 */
export async function availableCredits(session: Session): Promise<number | null> {
  const { data, error } = await session.db.from("wallets").select("balance,reserved").eq("user_id", session.userId).maybeSingle();
  if (error) return null;
  return Math.max(0, (data?.balance ?? 0) - (data?.reserved ?? 0));
}

/**
 * ¿Hay una confirmación válida para usar créditos? Además de `confirmCredits`, si el cliente indica el coste que
 * mostró (`expectedCredits`), debe coincidir con la tarifa vigente: si la tarifa cambió, no se cobra y el servidor
 * vuelve a pedir confirmación con el precio real. Sin `expectedCredits` (clientes anteriores) basta la confirmación.
 */
export async function creditsConfirmed(session: Session, kind: ContentKind, confirm: unknown, expected: unknown): Promise<boolean> {
  if (confirm !== true) return false;
  if (expected === undefined || expected === null) return true;
  if (typeof expected !== "number" || !Number.isInteger(expected)) return false;
  const { data, error } = await session.db.from("content_prices").select("credits").eq("kind", kind).maybeSingle();
  return !error && data?.credits === expected;
}

/** Mensajes para el usuario cuando no se puede generar (sin presión: información y opciones). */
export function paymentMessage(r: Pick<Reservation, "outcome" | "credits">, what = "esta foto") {
  switch (r.outcome) {
    case "confirmation_required":
      return costQuestion(what, r.credits);
    case "insufficient_credits":
      return `No tienes créditos suficientes: ${what} cuesta ${creditsText(r.credits)}. Puedes comprar créditos o ver los planes.`;
    case "limit_reached":
      return "Has usado las fotos de la prueba gratuita. Para seguir, puedes comprar créditos o ver los planes.";
    default:
      return "Esta función no está disponible ahora mismo.";
  }
}

/** Retratos al crear la pareja: máximo por cuenta (configurable). */
export async function portraitAttempt(session: Session) {
  return first(await rpc<{ outcome: "allowed" | "limit_reached" | "account_limit" | "plan_limit"; used: number; max_allowed: number | null }[]>(session, "billing_portrait_attempt", {}));
}
export const portraitRefund = (session: Session) => rpc<null>(session, "billing_portrait_refund", {});

/* ------------------------------------------------------------------ Notas de voz (bloque C, migración 0022) */

export type VoiceReservation = {
  outcome: Reservation["outcome"];
  hold_id: string | null;
  source: Reservation["source"];
  credits: number;
  kind: "audio";
  auto_enabled: boolean;
};

/** Anota en una reserva de foto el mensaje que va a entregar, antes de guardarlo (0022). */
export const bindMessage = (session: Session, holdId: string, messageId: string) =>
  rpc<string>(session, "billing_bind_message", { p_hold: holdId, p_message: messageId });

/**
 * Cobro de un contenido YA entregado (su mensaje está guardado). Nunca libera ni lanza: si el cobro falla se reintenta
 * una vez y, si sigue fallando, la reserva queda abierta con su mensaje anotado y la caducidad (0022) la cobra. Así un
 * fallo de la base de datos después de entregar no regala el contenido ni muestra un error por algo que sí llegó.
 */
export async function captureDelivered(session: Session, holdId: string, opts: { mediaId?: string; messageId?: string; ref?: string } = {}) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return await capture(session, holdId, opts);
    } catch {
      if (attempt === 2) console.warn(JSON.stringify({ event: "billing", fn: "billing_capture", outcome: "deferred", ref: opts.ref ?? null }));
    }
  }
  return "deferred";
}
