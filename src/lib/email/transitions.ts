/**
 * Qué correos produce un cambio de suscripción. Función pura: recibe la fila de `subscriptions` ANTES de sincronizar y
 * los valores que Stripe acaba de confirmar, y devuelve los correos con su clave única. Las claves son deterministas,
 * así que el webhook y la sincronización (confirmCheckout, syncCustomer) que procesan el mismo cambio coinciden y la cola
 * (email_enqueue) guarda uno solo.
 */
import type { EmailKind } from "./kinds.ts";

export type SubRow = {
  plan_id: string;
  status: "active" | "past_due" | "canceled" | "expired";
  cancel_at_period_end: boolean;
  current_period_start: string;
  current_period_end: string;
  provider_ref?: string | null;
  updated_at?: string | null;
};

export type Seed = Record<string, string | number | boolean | null>;
export type PlannedEmail = { kind: EmailKind; key: string; seed: Seed };

const live = (s: SubRow["status"] | undefined) => s === "active" || s === "past_due";

/**
 * @param prev   fila previa del usuario (null si no tenía)
 * @param next   lo que se acaba de guardar (resultado «synced»)
 * @param subRef id de la suscripción de Stripe
 * @param price  precio mensual de cada plan en céntimos (catálogo de la base de datos) para distinguir mejora de bajada
 */
export function subscriptionEmails(prev: SubRow | null, next: SubRow, subRef: string, price: (plan: string) => number | null): PlannedEmail[] {
  const out: PlannedEmail[] = [];
  const stamp = prev?.updated_at ?? prev?.current_period_start ?? "0";
  const samesub = prev?.provider_ref == null || prev.provider_ref === subRef;

  // Alta: no tenía una suscripción viva (o era otra ya terminada) y ahora sí.
  if (next.status === "active" && (!prev || !live(prev.status) || !samesub)) {
    out.push({ kind: "plan_activated", key: `plan_activated:${subRef}`, seed: { plan: next.plan_id, renewsAt: next.current_period_end, subRef } });
    return out;
  }
  if (!prev || !samesub) return out;

  // Fin efectivo.
  if (live(prev.status) && (next.status === "canceled" || next.status === "expired")) {
    out.push({ kind: "subscription_ended", key: `subscription_ended:${subRef}`, seed: { plan: prev.plan_id, subRef } });
    return out;
  }
  if (!live(next.status)) return out;

  // Cambio de plan dentro de la misma suscripción.
  if (prev.plan_id !== next.plan_id) {
    const a = price(prev.plan_id);
    const b = price(next.plan_id);
    if (a !== null && b !== null && b > a) {
      out.push({ kind: "plan_upgraded", key: `plan_upgraded:${subRef}:${next.plan_id}:${stamp}`, seed: { plan: next.plan_id, from: prev.plan_id, subRef, renewsAt: next.current_period_end } });
    } else if (a !== null && b !== null && b < a) {
      out.push({
        kind: "downgrade_effective",
        key: `downgrade_effective:${subRef}:${next.current_period_start}`,
        seed: { plan: next.plan_id, effectiveAt: next.current_period_start, renewsAt: next.cancel_at_period_end ? null : next.current_period_end },
      });
    }
  }

  // Cancelación al final del periodo y su anulación.
  if (!prev.cancel_at_period_end && next.cancel_at_period_end) {
    out.push({ kind: "subscription_canceled", key: `subscription_canceled:${subRef}:${stamp}`, seed: { plan: next.plan_id, endsAt: next.current_period_end } });
  } else if (prev.cancel_at_period_end && !next.cancel_at_period_end && next.status === "active") {
    out.push({ kind: "subscription_reactivated", key: `subscription_reactivated:${subRef}:${stamp}`, seed: { plan: next.plan_id, renewsAt: next.current_period_end } });
  }

  // Impago: uno por episodio (periodo).
  if (prev.status === "active" && next.status === "past_due") {
    out.push({ kind: "payment_failed", key: `payment_failed:${subRef}:${next.current_period_start}`, seed: { plan: next.plan_id, subRef } });
  }
  return out;
}

/**
 * ¿Corresponde la bienvenida a esta cuenta? (función pura para pruebas).
 * - Solo cuentas VERIFICADAS: la marca de verificación del correo (`email_confirmed_at`, que Supabase Auth pone en la
 *   primera verificación correcta del código o al entrar con Google). Pedir un código no la pone, así que no cuenta.
 * - Solo cuentas verificadas desde la activación de los correos (`since`, EMAIL_WELCOME_SINCE): quien ya estaba
 *   registrado antes no recibe una bienvenida nueva. Sin fecha de activación no se envía ninguna.
 * - Sin límite de tiempo: si la primera bienvenida no llegó a encolarse, el siguiente acceso la encola. Que sea única
 *   lo garantiza la clave welcome:<usuario> de la cola, no esta función.
 */
export function welcomeEligible(user: { email_confirmed_at?: string | null; confirmed_at?: string | null }, since: Date | null) {
  if (!since) return false;
  const t = user.email_confirmed_at ?? user.confirmed_at;
  if (!t) return false;
  const verified = new Date(t).getTime();
  return Number.isFinite(verified) && verified >= since.getTime();
}

/** Estado actual de la suscripción del usuario, tal como está en Supabase al enviar. */
export type CurrentSub = { plan_id: string; status: string; cancel_at_period_end: boolean; provider_ref: string | null } | null;

/**
 * ¿Ha quedado obsoleto un aviso de suscripción antes de enviarse? (función pura para pruebas). Se revisa en cada
 * intento de envío. Solo compara con la MISMA suscripción (provider_ref): si el estado actual ya contradice lo que el
 * correo anuncia (p. ej. una cancelación anulada segundos después, o una sincronización con datos antiguos que escribió
 * un cambio que Stripe ya había deshecho), devuelve el motivo para descartarlo en lugar de enviar un aviso falso.
 * Devuelve null si el correo sigue siendo cierto o si no se puede saber (otra suscripción o sin fila).
 */
export function staleSubscriptionEmail(kind: EmailKind, key: string, seed: Seed, current: CurrentSub): string | null {
  const subRef = typeof seed.subRef === "string" && seed.subRef ? seed.subRef : key.split(":")[1] ?? null;
  if (!current || !subRef || current.provider_ref !== subRef) return null;
  const isLive = live(current.status as SubRow["status"]);
  switch (kind) {
    case "subscription_canceled":
      return isLive && !current.cancel_at_period_end ? "stale:not_canceling" : null;
    case "subscription_reactivated":
      return !isLive || current.cancel_at_period_end ? "stale:not_active" : null;
    case "plan_upgraded":
    case "downgrade_effective":
      return typeof seed.plan === "string" && current.plan_id !== seed.plan ? "stale:plan_changed" : null;
    case "subscription_ended":
      return isLive ? "stale:still_active" : null;
    default:
      return null;
  }
}
