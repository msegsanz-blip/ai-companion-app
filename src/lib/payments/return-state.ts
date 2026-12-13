/**
 * Estado del pago al volver de Stripe Checkout (UX-022). Módulo puro: lo usan la ruta /api/billing/confirm (que lo
 * calcula con lo que el servidor ha comprobado en Stripe y registrado en la base de datos) y la página de planes.
 *
 * - confirmed: el servidor ha verificado el pago en Stripe Y ha registrado el beneficio (créditos abonados — o ya
 *   abonados por el webhook — o suscripción activa sincronizada). Solo entonces se muestra «Pago confirmado».
 * - pending: Stripe aún no da el pago por cobrado (pago asíncrono, sesión sin completar) o no se ha podido consultar:
 *   se sigue comprobando.
 * - unconfirmed: la sesión no existe, no es de esta cuenta, ha caducado o el pago ha fallado. Nunca se da por pagado.
 *
 * Los parámetros de la URL (pago=ok, session_id) solo dicen qué sesión consultar; nunca bastan para confirmar nada.
 */
export type PaymentReturnState = "confirmed" | "pending" | "unconfirmed";

export function paymentReturnState(outcome: { status: "processed" | "ignored"; detail: string; found: boolean }): PaymentReturnState {
  if (!outcome.found) return "unconfirmed";
  const d = outcome.detail;
  if (outcome.status === "processed") {
    // Paquete de créditos: billing_grant_purchase devuelve «granted» o «duplicate» (ya abonado por el webhook).
    if (/^(granted|duplicate):/.test(d)) return "confirmed";
    // Suscripción: «synced:<plan>:<estado>[:cancel_at_period_end]»; solo «active» significa cobrada y vigente.
    if (/^synced:[a-z]+:active(:|$)/.test(d)) return "confirmed";
    // past_due u otro estado: el cobro no se ha completado.
    return "unconfirmed";
  }
  // Stripe todavía procesando (pago asíncrono, autenticación pendiente) o la sesión no se ha completado aún.
  if (d === "payment_unpaid" || d === "checkout_open" || d === "subscription_incomplete") return "pending";
  return "unconfirmed";
}

/** Textos para el usuario de cada estado (sin datos técnicos). */
export const PAYMENT_RETURN_TEXT = {
  checking: "Lo estamos confirmando…",
  confirmed: "Pago confirmado. Tu compra ya está disponible.",
  pending: "Tu pago se está procesando. Lo verás reflejado en cuanto se confirme; puedes comprobarlo de nuevo en unos minutos.",
  unconfirmed: "No hemos podido confirmar el pago. Si se ha cobrado, se reflejará en unos minutos.",
  cancelled: "Pago cancelado. No se ha realizado ningún cargo.",
} as const;
