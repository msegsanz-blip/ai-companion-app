import { NextResponse } from "next/server";
import { getSession, isSupabaseConfigured } from "@/lib/server/store";
import { badRequest, errorResponse, readJson } from "@/lib/server/http";
import { portalConfiguration, PROVIDER, LIVEMODE, stripe } from "@/lib/payments/stripe";

/**
 * Portal de cliente de Stripe: cambiar de plan, cancelar, método de pago y facturas. Solo para quien ya es cliente.
 * Con `{ flow: "payment_method_update" }` (impago, UX-023) el portal se abre directamente en «Actualizar método de
 * pago»; la configuración del portal ya tiene esa función activada (scripts/stripe-setup.mjs).
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  try {
    const session = await getSession();
    const { data } = await session.db.from("payment_customers").select("customer_ref").eq("user_id", session.userId).eq("provider", PROVIDER).eq("livemode", LIVEMODE).maybeSingle();
    if (!data) return badRequest("Todavía no tienes ninguna suscripción ni compra.", 404);
    const body = await readJson<{ flow?: unknown }>(request);
    const updatePaymentMethod = body?.flow === "payment_method_update";
    const portal = await stripe().billingPortal.sessions.create({
      customer: data.customer_ref,
      configuration: await portalConfiguration(),
      return_url: `${new URL(request.url).origin}/planes`,
      locale: "es",
      ...(updatePaymentMethod ? { flow_data: { type: "payment_method_update" as const } } : {}),
    });
    return NextResponse.json({ url: portal.url });
  } catch (e) {
    return errorResponse(e);
  }
}
