import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { loadCatalog, paymentsConfig, stripe } from "@/lib/payments/stripe";
import { planFeatures, type OfferPlan } from "@/lib/kascai/offer";
import { emailConfig } from "./config";
import type { AnyEmailData, EmailKind } from "./kinds";
import { followUp, processBatch, type BatchResult, type OutboxRow, type OutboxStore, type Resolution } from "./outbox";
import { sendWithResend } from "./resend";
import { staleSubscriptionEmail, welcomeEligible, subscriptionEmails, type Seed, type SubRow } from "./transitions";

/**
 * Correos transaccionales en el servidor: encolar (idempotente), despachar justo después de responder (`after()`) y
 * resolver los datos de cada plantilla desde Supabase y Stripe. Ninguna operación de Kascai depende de esto: si la cola
 * falla, se registra y se sigue. Sin EMAIL_NOTIFICATIONS=on no se hace nada (ni siquiera se consulta la cola).
 */

const log = (entry: Record<string, unknown>) => console.info(JSON.stringify(entry));
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 160);

export const emailsEnabled = () => emailConfig().enabled;

/**
 * Encola un correo. Nunca lanza. `seed`: datos mínimos para resolver la plantilla (planes, fechas, ids), nunca
 * contenido íntimo. `recipient` solo para la confirmación de eliminación (la cuenta ya no existe).
 */
export async function notifyEmail(
  db: SupabaseClient,
  kind: EmailKind,
  userId: string | null,
  key: string,
  seed: Seed = {},
  opts: { recipient?: string | null; dispatch?: boolean } = {},
): Promise<"queued" | "duplicate" | "disabled" | "error"> {
  if (!emailsEnabled()) return "disabled";
  const payload = { seed: { at: new Date().toISOString(), ...seed } };
  // Un fallo puntual de la base de datos no debe perder el correo: hasta 3 intentos (encolar es idempotente por clave).
  for (let attempt = 1; ; attempt++) {
    try {
      const { data, error } = await db.rpc("email_enqueue", {
        p_kind: kind,
        p_user: userId,
        p_key: key,
        p_payload: payload,
        p_recipient: opts.recipient ?? null,
      });
      if (error) throw new Error(`${error.code ?? ""} ${error.message}`);
      const r = data as "queued" | "duplicate";
      log({ event: "email", op: "enqueue", kind, outcome: r, ...(attempt > 1 ? { attempt } : {}) });
      if (r === "queued" && opts.dispatch !== false) dispatchSoon();
      return r;
    } catch (e) {
      if (attempt < ENQUEUE_ATTEMPTS) {
        await new Promise((res) => setTimeout(res, ENQUEUE_BACKOFF_MS[attempt - 1]));
        continue;
      }
      log({ event: "email", op: "enqueue", kind, outcome: "error", attempts: attempt, error: errText(e) });
      return "error";
    }
  }
}

const ENQUEUE_ATTEMPTS = 3;
const ENQUEUE_BACKOFF_MS = [300, 1200];

/**
 * Procesa la cola después de responder (primer intento inmediato). Solo si Resend devolvió un error temporal, sigue viva
 * hasta EMAIL_FOLLOWUP_MS (20 s) para repetirlo a los 15 s. Los reintentos posteriores los hace el planificador de
 * Supabase (0027: pg_cron cada minuto → /api/email/dispatch), sin depender de la actividad de nadie.
 */
export function dispatchSoon(limit = 5) {
  if (!emailsEnabled()) return;
  try {
    after(() => dispatchNow(limit));
  } catch {
    /* sin contexto de petición */
  }
}

/** Despacho con seguimiento de reintentos próximos (dentro de la invocación actual). Nunca lanza. */
async function dispatchNow(limit = 5) {
  try {
    await followUp(() => dispatchEmails(limit), { budgetMs: emailConfig().followUpMs });
  } catch (e) {
    log({ event: "email", op: "dispatch", outcome: "error", error: errText(e) });
  }
}

function supabaseStore(db: SupabaseClient): OutboxStore {
  return {
    async claim(limit, lease) {
      const { data, error } = await db.rpc("email_claim", { p_limit: limit, p_lease_seconds: lease });
      if (error) throw new Error(`email_claim: ${error.code ?? ""} ${error.message}`);
      return (data ?? []) as OutboxRow[];
    },
    async complete(id, status, a = {}) {
      const { data, error } = await db.rpc("email_complete", {
        p_id: id,
        p_status: status,
        p_message_id: a.messageId ?? null,
        p_error: a.error ?? null,
        p_retry_at: a.retryAt ?? null,
        p_payload: a.payload ?? null,
      });
      if (error) throw new Error(`email_complete: ${error.code ?? ""} ${error.message}`);
      return data as string;
    },
  };
}

const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const iso = (unix: number | null | undefined) => (unix ? new Date(unix * 1000).toISOString() : null);

/** Datos de la plantilla a partir de la semilla guardada al encolar, y comprobaciones de vigencia (solo lectura). */
export function resolverFor(db: SupabaseClient) {
  let catalog: Awaited<ReturnType<typeof loadCatalog>> | null = null;
  const plans = async () => (catalog ??= await loadCatalog(db)).plans as unknown as (OfferPlan & { active: boolean })[];
  const plan = async (id: unknown) => {
    const p = (await plans()).find((x) => x.id === id);
    if (!p) throw new Error(`unknown_plan:${String(id)}`);
    return p;
  };
  const wallet = async (userId: string | null) => {
    if (!userId) return null;
    const { data, error } = await db.from("wallets").select("balance,reserved").eq("user_id", userId).maybeSingle();
    if (error) return null;
    const w = data as { balance: number; reserved: number } | null;
    return w ? Math.max(0, w.balance - (w.reserved ?? 0)) : 0;
  };
  const subRow = async (userId: string | null) => {
    if (!userId) return null;
    const { data, error } = await db.from("subscriptions").select("plan_id,status,current_period_end,cancel_at_period_end,provider_ref").eq("user_id", userId).maybeSingle();
    if (error) throw new Error(`subscriptions: ${error.message}`);
    return data as { plan_id: string; status: string; current_period_end: string; cancel_at_period_end: boolean; provider_ref: string | null } | null;
  };
  const deleting = async (userId: string | null) => {
    if (!userId) return false;
    const { data } = await db.from("account_deletions").select("status").eq("user_id", userId).eq("status", "in_progress").limit(1);
    return !!data?.length;
  };
  const withStripe = paymentsConfig().enabled;

  /** Condiciones que se revisan en cada intento (el estado puede cambiar entre un reintento y otro). */
  const guard = async (row: OutboxRow): Promise<string | null> => {
    if (row.kind === "trial_ended") {
      const sub = await subRow(row.user_id);
      if (sub && ["active", "past_due"].includes(sub.status) && new Date(sub.current_period_end) > new Date()) return "has_plan";
    }
    if (row.kind === "payment_failed" && (await subRow(row.user_id))?.status !== "past_due") return "recovered_or_ended";
    if (row.kind === "subscription_ended" && (await deleting(row.user_id))) return "account_deletion";
    if (["subscription_canceled", "subscription_reactivated", "plan_upgraded", "downgrade_effective", "subscription_ended"].includes(row.kind)) {
      const stale = staleSubscriptionEmail(row.kind, row.dedupe_key, row.payload?.seed ?? {}, await subRow(row.user_id));
      if (stale) return stale;
    }
    return null;
  };

  const resolve = async function resolve(row: OutboxRow): Promise<Resolution> {
    const s = row.payload?.seed ?? {};
    const at = str(s.at) ?? new Date().toISOString();
    const ok = (data: AnyEmailData): Resolution => ({ data });
    switch (row.kind) {
      case "welcome":
      case "account_deleted":
        return ok({});
      case "trial_ended": {
        const { data } = await db.from("app_settings").select("value").eq("key", "trial.chat_seconds").maybeSingle();
        const list = (await plans()).filter((p) => p.active);
        return ok({
          trialSeconds: num(Number((data as { value?: unknown } | null)?.value)),
          plans: list.map((p) => ({ name: p.name, price: { cents: p.price_cents, currency: p.currency } })),
        });
      }
      case "plan_activated": {
        const p = await plan(s.plan);
        return ok({ planName: p.name, price: { cents: p.price_cents, currency: p.currency }, interval: "month", renewsAt: str(s.renewsAt), features: planFeatures(p) });
      }
      case "plan_upgraded": {
        const p = await plan(s.plan);
        let amount: Extract<AnyEmailData, { amount: unknown }>["amount"] = null;
        let renewsAt = str(s.renewsAt);
        if (withStripe && str(s.subRef)) {
          try {
            // Portal de Stripe: mejoras con create_prorations → el ajuste va a la próxima factura (no se cobra ahora).
            const preview = await stripe().invoices.createPreview({ subscription: str(s.subRef)! });
            const due = iso(preview.next_payment_attempt) ?? iso(preview.period_end) ?? renewsAt;
            amount = { kind: "next_invoice", money: { cents: preview.amount_due, currency: preview.currency }, dueAt: due };
            renewsAt = due ?? renewsAt;
          } catch (e) {
            log({ event: "email", op: "resolve", kind: row.kind, detail: `preview_unavailable:${errText(e)}` });
          }
        }
        return ok({ planName: p.name, effectiveAt: at, renewsAt, amount });
      }
      case "downgrade_scheduled": {
        const [from, to] = await Promise.all([plan(s.from), plan(s.to)]);
        return ok({ fromName: from.name, toName: to.name, effectiveAt: str(s.effectiveAt) ?? at, keep: num(s.keep) });
      }
      case "downgrade_effective": {
        const p = await plan(s.plan);
        return ok({ planName: p.name, effectiveAt: str(s.effectiveAt) ?? at, renewsAt: str(s.renewsAt), features: planFeatures(p) });
      }
      case "downgrade_canceled": {
        const p = await plan(s.plan);
        return ok({ planName: p.name, renewsAt: str(s.renewsAt) });
      }
      case "subscription_canceled": {
        const p = await plan(s.plan);
        const endsAt = str(s.endsAt);
        if (!endsAt) return { skip: "no_end_date" };
        return ok({ planName: p.name, endsAt });
      }
      case "subscription_reactivated": {
        const p = await plan(s.plan);
        return ok({ planName: p.name, renewsAt: str(s.renewsAt) });
      }
      case "subscription_ended": {
        const p = await plan(s.plan);
        return ok({ planName: p.name, endedAt: at, creditBalance: await wallet(row.user_id) });
      }
      case "payment_failed": {
        const p = await plan(s.plan);
        let amount = null;
        let nextAttemptAt = null;
        if (withStripe && str(s.subRef)) {
          try {
            const st = await stripe().subscriptions.retrieve(str(s.subRef)!, { expand: ["latest_invoice"] });
            const inv = st.latest_invoice && typeof st.latest_invoice === "object" ? st.latest_invoice : null;
            if (inv && inv.status === "open") {
              amount = { cents: inv.amount_due, currency: inv.currency };
              nextAttemptAt = iso(inv.next_payment_attempt);
            }
          } catch (e) {
            log({ event: "email", op: "resolve", kind: row.kind, detail: `invoice_unavailable:${errText(e)}` });
          }
        }
        return ok({ planName: p.name, amount, nextAttemptAt });
      }
      case "credits_purchased": {
        // Créditos del paquete según credit_packs (lo mismo que abonó billing_grant_purchase).
        await plans();
        const credits = catalog!.packs.find((k) => k.id === s.pack)?.credits ?? null;
        const cents = num(s.amountCents);
        const currency = str(s.currency);
        if (credits === null || cents === null || !currency) return { skip: "incomplete_seed" };
        return ok({ credits, amount: { cents, currency }, balance: await wallet(row.user_id) });
      }
    }
  };
  return { resolve, guard };
}

/** Dirección del titular: siempre la de Supabase Auth (la que verificó al entrar), nunca la del cliente de Stripe. */
function recipientFor(db: SupabaseClient) {
  return async (row: OutboxRow) => {
    if (row.recipient) return row.recipient;
    if (!row.user_id) return null;
    const { data, error } = await db.auth.admin.getUserById(row.user_id);
    if (error) {
      if (error.status === 404 || /not.?found/i.test(error.message)) return null;
      throw new Error(`auth: ${error.status ?? ""}`);
    }
    return data.user?.email ?? null;
  };
}

/** Procesa un lote de la cola. Nunca lanza. */
export async function dispatchEmails(limit = 10): Promise<BatchResult | { disabled: true }> {
  const cfg = emailConfig();
  const db = getSupabaseAdminClient();
  if (!cfg.enabled || !db) return { disabled: true };
  const { resolve, guard } = resolverFor(db);
  return processBatch(
    {
      cfg,
      store: supabaseStore(db),
      resolve,
      guard,
      recipientOf: recipientFor(db),
      send: (input) => sendWithResend({ apiKey: cfg.apiKey!, apiBase: cfg.apiBase }, input),
      log,
    },
    limit,
  );
}

/** Evento firmado de Resend (entregado, rebotado, queja). */
export async function recordProviderEvent(messageId: string, ev: "delivered" | "bounced" | "complained") {
  const db = getSupabaseAdminClient();
  if (!db) return "unavailable";
  const { data, error } = await db.rpc("email_provider_event", { p_message_id: messageId, p_event: ev });
  if (error) throw new Error(`email_provider_event: ${error.code ?? ""} ${error.message}`);
  return data as string;
}

/** Fila de la suscripción antes de sincronizar (solo si los correos están activos). Nunca lanza: sin ella no hay correo. */
export async function subscriptionBefore(db: SupabaseClient, userId: string): Promise<SubRow | null | undefined> {
  if (!emailsEnabled()) return undefined;
  try {
    const { data, error } = await db
      .from("subscriptions")
      .select("plan_id,status,cancel_at_period_end,current_period_start,current_period_end,provider_ref,updated_at")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as SubRow | null) ?? null;
  } catch (e) {
    log({ event: "email", op: "subscription_before", outcome: "error", error: errText(e) });
    return undefined;
  }
}

/** Encola los correos del cambio confirmado por Stripe (ver transitions.ts). `prev` undefined: no se pudo leer → nada. */
export async function notifySubscriptionChange(db: SupabaseClient, userId: string, prev: SubRow | null | undefined, next: SubRow, subRef: string) {
  if (prev === undefined || !emailsEnabled()) return;
  try {
    const { plans } = await loadCatalog(db);
    const price = (id: string) => plans.find((p) => p.id === id)?.price_cents ?? null;
    for (const e of subscriptionEmails(prev, next, subRef, price)) await notifyEmail(db, e.kind, userId, e.key, e.seed);
  } catch (e) {
    log({ event: "email", op: "subscription_change", outcome: "error", error: errText(e) });
  }
}

/**
 * Bienvenida tras el PRIMER acceso verificado (código por correo o Google). La llaman la verificación del código y la
 * vuelta de Google justo después de crear la sesión (nunca al pedir un código). Corre después de responder: no añade
 * latencia ni puede romper el acceso. Encola welcome:<usuario> (única por cuenta: los accesos siguientes, en otro
 * dispositivo o simultáneos, dan «duplicate») y hace el primer intento de envío en ese mismo momento, sin esperar a la
 * tarea programada. Si Resend falla queda pendiente y se reintenta (ver sweepEmails). Solo lee la cuenta con la clave
 * de servicio: no toca Supabase Auth ni el OTP.
 */
export function scheduleWelcome(userId: string) {
  const cfg = emailConfig();
  if (!cfg.enabled) return;
  const run = async () => {
    const db = getSupabaseAdminClient();
    if (!db) return;
    try {
      if (!cfg.welcomeSince) {
        log({ event: "email", op: "welcome", outcome: "skipped", reason: "no_activation_date" });
        return;
      }
      const { data, error } = await db.auth.admin.getUserById(userId);
      if (error || !data.user?.email) return;
      if (!welcomeEligible(data.user, cfg.welcomeSince)) return;
      await notifyEmail(db, "welcome", userId, `welcome:${userId}`, {}, { dispatch: false });
      // Primer intento inmediato (también si ya estaba encolada y pendiente de un reintento cumplido), con seguimiento.
      await dispatchNow(5);
    } catch (e) {
      log({ event: "email", op: "welcome", outcome: "error", error: errText(e) });
    }
  };
  try {
    after(run);
  } catch {
    /* sin contexto de petición */
  }
}

let lastSweep = 0;

/**
 * Barrido de la cola con la actividad normal de los usuarios (conversación, latido del chat): como mucho uno cada
 * EMAIL_SWEEP_MS por instancia y después de responder. Así los reintentos pendientes (p. ej. una bienvenida que Resend
 * rechazó con un 5xx) salen en cuanto se cumple su hora sin depender de la tarea programada, que queda como red de
 * seguridad cuando no hay actividad. Coste: una consulta a la cola por minuto y por instancia como mucho.
 */
export function sweepEmails() {
  const cfg = emailConfig();
  if (!cfg.enabled) return;
  const now = Date.now();
  if (now - lastSweep < cfg.sweepMs) return;
  lastSweep = now;
  dispatchSoon();
}

const trialNotified = new Set<string>();

/**
 * Fin de la prueba gratuita: la primera vez que el servidor ve agotado el tiempo de la prueba (chat o latido), se
 * encola el aviso una sola vez por cuenta (trial_ended:<usuario>). Al enviarlo se descarta si ya tiene un plan.
 * Después de responder; nunca afecta a la conversación.
 */
export function noteTrialTime(db: SupabaseClient, userId: string, t: { state: string; includedTotal: number; includedRemaining: number }) {
  if (t.state !== "trial" || t.includedTotal <= 0 || t.includedRemaining > 0) return;
  if (!emailsEnabled() || trialNotified.has(userId)) return;
  trialNotified.add(userId);
  if (trialNotified.size > 5000) trialNotified.clear();
  try {
    after(() => notifyEmail(db, "trial_ended", userId, `trial_ended:${userId}`).then(() => undefined));
  } catch {
    trialNotified.delete(userId);
  }
}
