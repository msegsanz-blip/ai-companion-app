import "server-only";
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { planFromLookupKey, PROVIDER, stripe, userForCustomer } from "@/lib/payments/stripe";
import { scheduledChange, type ScheduledChange } from "@/lib/payments/downgrade";
import { cancelRetention, openRetention, settleRetention } from "@/lib/server/retention";
import { notifyEmail, notifySubscriptionChange, subscriptionBefore } from "@/lib/email/server";

/**
 * Procesa un evento de Stripe ya verificado (firma) y reclamado (idempotencia). Nunca se confía en importes ni en
 * usuarios enviados por el navegador:
 * - el usuario sale del cliente de Stripe que creó el servidor (payment_customers), no de los metadatos;
 * - los créditos y el importe se validan contra credit_packs en la base de datos (billing_grant_purchase);
 * - el estado de la suscripción se consulta a Stripe en el momento (los eventos pueden llegar desordenados).
 */
export type Outcome = { status: "processed" | "ignored"; detail: string; userId?: string | null };

const id = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : (v?.id ?? null));

async function rpc(db: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.code ?? ""} ${error.message}`);
  return data as string;
}

/** Estado de Kascai para un estado de Stripe. null: no cambia nada (p. ej. pago inicial aún incompleto o rechazado). */
export function mapSubscriptionStatus(status: Stripe.Subscription.Status): "active" | "past_due" | "canceled" | "expired" | null {
  switch (status) {
    case "active":
    case "trialing":
      return "active";
    case "past_due":
    case "unpaid":
      return "past_due";
    case "canceled":
      return "canceled";
    case "incomplete_expired":
    case "paused":
      return "expired";
    default:
      return null; // incomplete
  }
}

export async function syncSubscription(db: SupabaseClient, subscriptionId: string): Promise<Outcome> {
  const sub = await stripe().subscriptions.retrieve(subscriptionId);
  const userId = await userForCustomer(db, id(sub.customer));
  if (!userId) return { status: "ignored", detail: "unknown_customer" };
  const item = sub.items.data[0];
  const plan = planFromLookupKey(item?.price.lookup_key);
  if (!item || !plan) return { status: "ignored", detail: "unknown_price", userId };
  const status = mapSubscriptionStatus(sub.status);
  if (!status) return { status: "ignored", detail: `subscription_${sub.status}`, userId };
  const next = {
    plan_id: plan,
    status,
    current_period_start: new Date(item.current_period_start * 1000).toISOString(),
    current_period_end: new Date(item.current_period_end * 1000).toISOString(),
    cancel_at_period_end: sub.cancel_at_period_end || sub.cancel_at !== null,
  };
  // Correos (solo aviso; no cambia la sincronización): estado previo para detectar alta, mejora, bajada, cancelación…
  const before = await subscriptionBefore(db, userId);
  const result = await rpc(db, "billing_sync_subscription", {
    p_user: userId,
    p_provider: PROVIDER,
    p_ref: sub.id,
    p_plan: plan,
    p_status: status,
    p_start: next.current_period_start,
    p_end: next.current_period_end,
    p_cancel_at_period_end: next.cancel_at_period_end,
  });
  if (result === "synced") await notifySubscriptionChange(db, userId, before, { ...next, provider_ref: sub.id }, sub.id);
  // Bajada con retirada de parejas (F4): solo cuando ya es efectiva; cancelación o impago nunca retiran nada.
  const retention = await settleRetention(db, userId, status);
  return {
    status: "processed",
    detail: `${result}:${plan}:${status}${sub.cancel_at_period_end ? ":cancel_at_period_end" : ""}${retention !== "none" ? `;retention_${retention}` : ""}`,
    userId,
  };
}

export async function grantPack(db: SupabaseClient, s: Stripe.Checkout.Session): Promise<Outcome> {
  const userId = await userForCustomer(db, id(s.customer));
  if (!userId) return { status: "ignored", detail: "unknown_customer" };
  if (s.metadata?.user_id && s.metadata.user_id !== userId) return { status: "ignored", detail: "customer_user_mismatch", userId };
  if (s.payment_status !== "paid") return { status: "ignored", detail: `payment_${s.payment_status}`, userId };
  const pack = s.metadata?.pack_id;
  const ref = id(s.payment_intent);
  if (!pack || !ref || s.amount_total == null || !s.currency) return { status: "ignored", detail: "incomplete_session", userId };
  // billing_grant_purchase comprueba importe y moneda contra credit_packs y no abona dos veces el mismo pago.
  const result = await rpc(db, "billing_grant_purchase", {
    p_user: userId, p_provider: PROVIDER, p_ref: ref, p_pack: pack, p_amount_cents: s.amount_total, p_currency: s.currency,
  });
  // Correo solo cuando los créditos ya están abonados (y una sola vez por pago: clave credits:<pago>). También con
  // «duplicate» si el pago es reciente: el webhook y la confirmación al volver a /planes procesan el mismo pago, así que
  // si la primera vía no pudo encolar el correo, la segunda lo recupera (la clave evita un segundo envío). Nunca para
  // pagos antiguos (p. ej. volver a abrir una URL de confirmación de hace días).
  const recent = typeof s.created === "number" && Date.now() / 1000 - s.created < 24 * 3600;
  if (result === "granted" || (result === "duplicate" && recent)) {
    await notifyEmail(db, "credits_purchased", userId, `credits:${ref}`, { pack, amountCents: s.amount_total, currency: s.currency });
  }
  return { status: "processed", detail: `${result}:${pack}`, userId };
}

export async function handleEvent(db: SupabaseClient, event: Stripe.Event): Promise<Outcome> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const s = event.data.object;
      if (s.mode === "payment" && s.metadata?.kind === "credit_pack") return grantPack(db, s);
      if (s.mode === "subscription" && id(s.subscription)) return syncSubscription(db, id(s.subscription)!);
      return { status: "ignored", detail: `checkout_${s.mode}` };
    }
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired": {
      const s = event.data.object;
      return { status: "ignored", detail: event.type.split(".").pop()!, userId: await userForCustomer(db, id(s.customer)) };
    }
    case "payment_intent.payment_failed": {
      const pi = event.data.object;
      return { status: "ignored", detail: `payment_failed:${pi.last_payment_error?.decline_code ?? pi.last_payment_error?.code ?? "unknown"}`, userId: await userForCustomer(db, id(pi.customer)) };
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
    case "customer.subscription.paused":
    case "customer.subscription.resumed":
      return syncSubscription(db, event.data.object.id);
    case "subscription_schedule.released":
    case "subscription_schedule.canceled": {
      // La bajada programada ya no se hará (anulada en Kascai, en el portal o en Stripe): si la retirada de parejas
      // seguía pendiente y el plan no cambió, se anula. Si el cambio ya fue efectivo, la retirada ya se aplicó.
      const sched = event.data.object;
      const subId = id(sched.subscription) ?? sched.released_subscription ?? null;
      if (!subId) return { status: "ignored", detail: "schedule_without_subscription" };
      const synced = await syncSubscription(db, subId);
      if (synced.status !== "processed" || !synced.userId) return synced;
      const plan = synced.detail.split(":")[1];
      const open = await openRetention(db, synced.userId);
      if (open && open.targetPlan !== plan) await cancelRetention(db, synced.userId, open.id, "schedule_released");
      return { ...synced, detail: `${event.type.split(".").pop()};${synced.detail}${open && open.targetPlan !== plan ? ";retention_canceled" : ""}` };
    }
    case "invoice.paid": {
      const inv = event.data.object;
      const subId = id(inv.parent?.subscription_details?.subscription);
      if (!subId) return { status: "ignored", detail: "invoice_without_subscription" };
      const synced = await syncSubscription(db, subId); // renovación: nuevo periodo
      if (synced.status !== "processed" || !synced.userId || inv.amount_paid <= 0) return synced;
      const plan = synced.detail.split(":")[1]; // plan de la suscripción recién sincronizada («synced:<plan>:<estado>»)
      const result = await rpc(db, "billing_record_subscription_payment", {
        p_user: synced.userId, p_provider: PROVIDER, p_ref: inv.id, p_plan: plan, p_amount_cents: inv.amount_paid, p_currency: inv.currency,
      });
      return { status: "processed", detail: `payment_${result};${synced.detail}`, userId: synced.userId };
    }
    case "invoice.payment_failed": {
      const inv = event.data.object;
      const subId = id(inv.parent?.subscription_details?.subscription);
      if (!subId) return { status: "ignored", detail: "invoice_without_subscription" };
      const synced = await syncSubscription(db, subId);
      return { ...synced, detail: `invoice_payment_failed;${synced.detail}` };
    }
    case "charge.refunded": {
      const ref = id(event.data.object.payment_intent);
      return { status: "processed", detail: `refund:${ref ? await rpc(db, "billing_mark_payment", { p_provider: PROVIDER, p_ref: ref, p_status: "refunded" }) : "no_payment_intent"}` };
    }
    case "charge.dispute.created": {
      const ref = id(event.data.object.payment_intent);
      return { status: "processed", detail: `dispute:${ref ? await rpc(db, "billing_mark_payment", { p_provider: PROVIDER, p_ref: ref, p_status: "disputed" }) : "no_payment_intent"}` };
    }
    default:
      return { status: "ignored", detail: "unhandled_type" };
  }
}

/* ------------------------------------------------------ Confirmación sin webhook (consultando a Stripe) */

/** Pagos de suscripción ya cobrados (alta, renovaciones, prorrateos): se registran una sola vez. */
export async function recordPaidInvoices(db: SupabaseClient, subscriptionId: string, userId: string, plan: string) {
  const { data } = await stripe().invoices.list({ subscription: subscriptionId, status: "paid", limit: 24 });
  let recorded = 0;
  for (const inv of data) {
    if (inv.livemode || inv.amount_paid <= 0 || !inv.id) continue;
    const r = await rpc(db, "billing_record_subscription_payment", {
      p_user: userId, p_provider: PROVIDER, p_ref: inv.id, p_plan: plan, p_amount_cents: inv.amount_paid, p_currency: inv.currency,
    });
    if (r === "recorded") recorded++;
  }
  return recorded;
}

/**
 * Confirma una sesión de Checkout al volver de Stripe consultándola a Stripe (no se fía del navegador): solo sesiones
 * del cliente del propio usuario y en modo TEST. Misma lógica idempotente que el webhook: nunca abona dos veces.
 */
export async function confirmCheckout(db: SupabaseClient, userId: string, sessionId: string): Promise<Outcome & { found: boolean }> {
  const s = await stripe().checkout.sessions.retrieve(sessionId).catch(() => null);
  if (!s || s.livemode) return { status: "ignored", detail: "not_found", found: false };
  const owner = await userForCustomer(db, id(s.customer));
  if (owner !== userId) return { status: "ignored", detail: "not_found", found: false };
  if (s.mode === "payment" && s.metadata?.kind === "credit_pack") return { ...(await grantPack(db, s)), found: true };
  if (s.mode === "subscription" && id(s.subscription)) {
    const synced = await syncSubscription(db, id(s.subscription)!);
    if (synced.status === "processed") await recordPaidInvoices(db, id(s.subscription)!, userId, synced.detail.split(":")[1]);
    return { ...synced, found: true };
  }
  return { status: "ignored", detail: `checkout_${s.status}`, found: true };
}

/**
 * Sincroniza la suscripción del usuario con Stripe (al abrir «Planes y créditos» o volver del portal): recoge altas,
 * cambios de plan, cancelaciones e impagos aunque el webhook no haya llegado. Prioriza la suscripción vigente.
 */
export async function syncCustomer(db: SupabaseClient, userId: string, customerRef: string): Promise<Outcome & { scheduled?: ScheduledChange | null }> {
  const { data } = await stripe().subscriptions.list({ customer: customerRef, status: "all", limit: 20 });
  const rank = (st: string) => (["active", "trialing", "past_due", "unpaid"].includes(st) ? 0 : st === "canceled" ? 1 : 2);
  const sub = [...data].filter((x) => !x.livemode).sort((a, b) => rank(a.status) - rank(b.status) || b.created - a.created)[0];
  if (!sub) return { status: "ignored", detail: "no_subscription", userId };
  const synced = await syncSubscription(db, sub.id);
  if (synced.status === "processed") await recordPaidInvoices(db, sub.id, userId, synced.detail.split(":")[1]);
  // Cambio programado (bajada al final del periodo): solo informativo para la pantalla de planes.
  const scheduled = ["active", "trialing", "past_due"].includes(sub.status) ? await scheduledChange(sub).catch(() => null) : null;
  return { ...synced, scheduled };
}

/** Tipos de evento que el endpoint del webhook debe recibir (scripts/stripe-setup.mjs). */
export const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "payment_intent.payment_failed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "subscription_schedule.released",
  "subscription_schedule.canceled",
  "invoice.paid",
  "invoice.payment_failed",
  "charge.refunded",
  "charge.dispute.created",
] as const;
