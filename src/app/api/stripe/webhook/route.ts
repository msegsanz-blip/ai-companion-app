import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { LIVEMODE, PROVIDER, paymentsConfig, stripe } from "@/lib/payments/stripe";
import { handleEvent } from "@/lib/payments/webhook";
import { dispatchSoon } from "@/lib/email/server";

/**
 * Webhook de Stripe. Seguridad:
 * - firma verificada con STRIPE_WEBHOOK_SECRET sobre el cuerpo exacto (sin ella: 400 y nada cambia);
 * - eventos LIVE rechazados en esta fase (solo TEST);
 * - cada evento se procesa una sola vez (billing_claim_event); los duplicados responden 200 sin efectos.
 * Un error inesperado responde 500 para que Stripe reintente; el reintento se procesa de nuevo de forma idempotente.
 */
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const db = getSupabaseAdminClient();
  if (!paymentsConfig().enabled || !secret || !db) return NextResponse.json({ error: "payments_disabled" }, { status: 503 });

  const body = await request.text();
  let event;
  try {
    event = await stripe().webhooks.constructEventAsync(body, request.headers.get("stripe-signature") ?? "", secret);
  } catch {
    console.info(JSON.stringify({ event: "payments", op: "webhook", outcome: "bad_signature" }));
    return NextResponse.json({ error: "invalid_signature" }, { status: 400 });
  }
  if (event.livemode !== LIVEMODE) {
    console.info(JSON.stringify({ event: "payments", op: "webhook", outcome: "live_event_refused", type: event.type }));
    return NextResponse.json({ error: "live_events_refused" }, { status: 400 });
  }

  const claim = await db.rpc("billing_claim_event", { p_provider: PROVIDER, p_ref: event.id, p_type: event.type, p_livemode: event.livemode });
  if (claim.error) return NextResponse.json({ error: "storage" }, { status: 503 });
  if (claim.data === "duplicate") return NextResponse.json({ received: true, duplicate: true });
  if (claim.data === "in_progress") return NextResponse.json({ error: "in_progress" }, { status: 409 });

  try {
    const outcome = await handleEvent(db, event);
    await db.rpc("billing_finish_event", { p_provider: PROVIDER, p_ref: event.id, p_status: outcome.status, p_detail: outcome.detail, p_user: outcome.userId ?? null });
    console.info(JSON.stringify({ event: "payments", op: "webhook", type: event.type, outcome: outcome.status, detail: outcome.detail }));
    dispatchSoon(); // correos pendientes o en reintento (después de responder a Stripe)
    return NextResponse.json({ received: true, outcome: outcome.status, detail: outcome.detail });
  } catch (e) {
    const detail = e instanceof Error ? e.message.slice(0, 300) : "error";
    await db.rpc("billing_finish_event", { p_provider: PROVIDER, p_ref: event.id, p_status: "failed", p_detail: detail, p_user: null });
    console.info(JSON.stringify({ event: "payments", op: "webhook", type: event.type, outcome: "failed", detail }));
    return NextResponse.json({ error: "processing_failed" }, { status: 500 });
  }
}
