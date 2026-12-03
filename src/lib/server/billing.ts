import "server-only";
import type { Session } from "@/lib/server/store";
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
  outcome: "reserved" | "existing" | "confirmation_required" | "insufficient_credits" | "limit_reached" | "unavailable";
  hold_id: string | null;
  source: "trial_visible" | "trial_blurred" | "plan" | "credits" | null;
  credits: number;
  locked: boolean;
};
export type ContentKind = "photo" | "audio" | "audio_long" | "video_5s";

export async function reserve(session: Session, kind: ContentKind, idempotencyKey: string, confirmCredits: boolean) {
  const r = first(await rpc<Reservation[]>(session, "billing_reserve", { p_kind: kind, p_idempotency_key: idempotencyKey, p_confirm_credits: confirmCredits }));
  if (!r) throw new StoreError("No se pudo reservar la generación.", 503);
  return r;
}
export const capture = (session: Session, holdId: string, mediaId?: string) =>
  rpc<string>(session, "billing_capture", { p_hold: holdId, p_media: mediaId ?? null });
export const release = (session: Session, holdId: string) => rpc<string>(session, "billing_release", { p_hold: holdId });

export async function unlock(session: Session, mediaId: string, confirmCredits: boolean) {
  return first(await rpc<{ outcome: string; credits: number }[]>(session, "billing_unlock", { p_media: mediaId, p_confirm_credits: confirmCredits })) ?? { outcome: "not_found", credits: 0 };
}

/** Mensajes para el usuario cuando no se puede generar (sin presión: información y opciones). */
export function paymentMessage(r: Pick<Reservation, "outcome" | "credits">, what = "esta foto") {
  switch (r.outcome) {
    case "confirmation_required":
      return `${what[0].toUpperCase()}${what.slice(1)} cuesta ${r.credits} ${r.credits === 1 ? "crédito" : "créditos"}. ¿Quieres usarlos?`;
    case "insufficient_credits":
      return `No tienes créditos suficientes: ${what} cuesta ${r.credits} ${r.credits === 1 ? "crédito" : "créditos"}. Puedes comprar créditos o ver los planes.`;
    case "limit_reached":
      return "Has usado las fotos de la prueba gratuita. Para seguir, puedes comprar créditos o ver los planes.";
    default:
      return "Esta función no está disponible ahora mismo.";
  }
}

/** Retratos al crear la pareja: máximo por cuenta (configurable). */
export async function portraitAttempt(session: Session) {
  return first(await rpc<{ outcome: "allowed" | "limit_reached"; used: number; max_allowed: number | null }[]>(session, "billing_portrait_attempt", {}));
}
export const portraitRefund = (session: Session) => rpc<null>(session, "billing_portrait_refund", {});

/** Mensaje de chat: prueba gratuita (sin plan) o uso razonable diario (con plan). */
export async function chatMessage(session: Session) {
  return first(await rpc<{ outcome: "allowed" | "trial_limit" | "fair_use_limit"; used_count: number; max_allowed: number | null }[]>(session, "billing_chat_message", {}));
}
export const chatRefund = (session: Session) => rpc<null>(session, "billing_chat_refund", {});
