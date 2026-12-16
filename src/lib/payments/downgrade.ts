import "server-only";
import type Stripe from "stripe";
import { planFromLookupKey, planLookupKey, stripe, stripePriceFor } from "@/lib/payments/stripe";

/**
 * Bajada de plan (Premium → Basic) AL FINAL DEL PERIODO PAGADO, con un Subscription Schedule de Stripe: la fase actual
 * sigue con el precio vigente hasta current_period_end y la siguiente usa el precio del plan nuevo, sin prorrateos ni
 * reembolsos. Al terminar, el schedule se libera y la suscripción continúa con el plan nuevo. El usuario no pierde
 * nada de lo pagado; la retirada de parejas (si hace falta) la aplica el webhook cuando el cambio es efectivo.
 */
export type ScheduledChange = { plan: string; at: string; scheduleId: string };

const idOf = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : (v?.id ?? null));

export async function scheduleDowngrade(
  subscriptionId: string,
  target: { id: string; price_cents: number; currency: string },
  key: string,
): Promise<ScheduledChange> {
  const sub = await stripe().subscriptions.retrieve(subscriptionId);
  const item = sub.items.data[0];
  if (!item) throw new Error("subscription_without_items");
  const targetPrice = await stripePriceFor({ lookupKey: planLookupKey(target.id), amount: target.price_cents, currency: target.currency, recurring: true });
  let scheduleId = idOf(sub.schedule as string | { id: string } | null);
  if (!scheduleId) {
    const created = await stripe().subscriptionSchedules.create({ from_subscription: sub.id }, { idempotencyKey: `kascai-downgrade-${key}` });
    scheduleId = created.id;
  }
  await stripe().subscriptionSchedules.update(
    scheduleId,
    {
      end_behavior: "release",
      proration_behavior: "none",
      metadata: { kascai_downgrade: target.id },
      phases: [
        { items: [{ price: item.price.id, quantity: 1 }], start_date: item.current_period_start, end_date: item.current_period_end },
        { items: [{ price: targetPrice.id, quantity: 1 }], duration: { interval: "month", interval_count: 1 } },
      ],
    },
    { idempotencyKey: `kascai-downgrade-phases-${key}` },
  );
  return { plan: target.id, at: new Date(item.current_period_end * 1000).toISOString(), scheduleId };
}

/** Cambio programado de la suscripción (si lo hay): plan y fecha en que empieza. */
export async function scheduledChange(sub: Stripe.Subscription): Promise<ScheduledChange | null> {
  const scheduleId = idOf(sub.schedule as string | { id: string } | null);
  if (!scheduleId) return null;
  const sched = await stripe().subscriptionSchedules.retrieve(scheduleId);
  if (!["active", "not_started"].includes(sched.status)) return null;
  const plan = sched.metadata?.kascai_downgrade ?? null;
  const next = sched.phases.find((p) => p.start_date > Math.floor(Date.now() / 1000));
  if (!plan || !next) return null;
  const current = planFromLookupKey(sub.items.data[0]?.price.lookup_key);
  if (current === plan) return null;
  return { plan, at: new Date(next.start_date * 1000).toISOString(), scheduleId };
}

/**
 * Anula una bajada programada: libera el schedule y la suscripción sigue igual (mismo plan, mismo precio).
 * Devuelve el schedule liberado solo si todavía había una bajada pendiente (null si no había ninguna o si ya se había
 * aplicado: el schedule sigue unido a la suscripción durante su última fase), para avisar una sola vez y nunca de un
 * cambio que ya ocurrió.
 */
export async function cancelScheduledDowngrade(subscriptionId: string): Promise<string | null> {
  const sub = await stripe().subscriptions.retrieve(subscriptionId);
  const scheduleId = idOf(sub.schedule as string | { id: string } | null);
  if (!scheduleId) return null;
  const pending = await scheduledChange(sub);
  await stripe().subscriptionSchedules.release(scheduleId);
  return pending ? scheduleId : null;
}
