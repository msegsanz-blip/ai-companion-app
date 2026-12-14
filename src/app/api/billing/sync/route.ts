import { NextResponse } from "next/server";
import { getSession, isSupabaseConfigured } from "@/lib/server/store";
import { badRequest, errorResponse } from "@/lib/server/http";
import { LIVEMODE, PROVIDER, paymentsConfig } from "@/lib/payments/stripe";
import { syncCustomer } from "@/lib/payments/webhook";

/** Sincroniza la suscripción del usuario con Stripe (consulta del servidor; nada lo decide el navegador). */
export async function POST() {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  try {
    const session = await getSession();
    if (!paymentsConfig().enabled) return NextResponse.json({ ok: true, outcome: "payments_disabled" });
    const { data } = await session.db.from("payment_customers").select("customer_ref").eq("user_id", session.userId).eq("provider", PROVIDER).eq("livemode", LIVEMODE).maybeSingle();
    if (!data) return NextResponse.json({ ok: true, outcome: "no_customer" });
    const r = await syncCustomer(session.db, session.userId, data.customer_ref);
    return NextResponse.json({ ok: true, outcome: r.status, detail: r.detail, scheduled: r.scheduled ?? null });
  } catch (e) {
    return errorResponse(e);
  }
}
