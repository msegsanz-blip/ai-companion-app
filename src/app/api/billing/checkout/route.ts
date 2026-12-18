import { NextResponse } from "next/server";
import { getSession, isSupabaseConfigured } from "@/lib/server/store";
import { badRequest, errorResponse, readJson } from "@/lib/server/http";
import { LEGAL_VERSION } from "@/lib/auth/config";
import { PURCHASE_DOCUMENT } from "@/lib/legal/consent";
import { customerFor, loadCatalog, packLookupKey, planLookupKey, portalConfiguration, stripe, stripePriceFor } from "@/lib/payments/stripe";

/**
 * Crea una sesión de Stripe Checkout (modo TEST) para un pack de créditos o un plan. El navegador solo elige el
 * artículo; el precio, los créditos y el usuario los decide el servidor. Nada se abona aquí: lo hace el webhook
 * cuando Stripe confirma el pago.
 *
 * Antes de crear la sesión exige la aceptación expresa de las condiciones de contratación (inicio inmediato y, en los
 * créditos, pérdida del desistimiento; ver src/lib/legal/consent.ts). La registra en legal_acceptances con la versión
 * de los textos y la deja también en los metadatos del pago en Stripe (versión y fecha), como prueba por compra.
 */
const NO_CONSENT = "Para continuar, acepta las condiciones de contratación.";

/** Con la sesión del propio usuario (RLS «insert own acceptances»), igual que la aceptación al registrarse. */
async function recordConsent(db: Awaited<ReturnType<typeof getSession>>["supabase"], userId: string, kind: keyof typeof PURCHASE_DOCUMENT) {
  const { error } = await db
    .from("legal_acceptances")
    .upsert({ user_id: userId, document: PURCHASE_DOCUMENT[kind], version: LEGAL_VERSION }, { onConflict: "user_id,document,version", ignoreDuplicates: true });
  if (error) console.warn(JSON.stringify({ event: "payments", op: "consent_record_failed", kind }));
}

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  const body = await readJson<{ type?: string; id?: string; accept?: unknown }>(request);
  const accepted = body?.accept === true;
  try {
    const session = await getSession();
    const { plans, packs } = await loadCatalog(session.db);
    const origin = new URL(request.url).origin;
    // El cliente de Stripe se crea solo cuando la petición es válida (artículo disponible y condiciones aceptadas).
    const getCustomer = async () => {
      const { data: profile } = await session.db.from("profiles").select("email").eq("id", session.userId).single();
      return customerFor(session.db, session.userId, profile?.email ?? null);
    };

    if (body?.type === "pack") {
      const pack = packs.find((p) => p.id === body.id && p.active);
      if (!pack) return badRequest("Ese pack de créditos no está disponible.");
      if (!accepted) return badRequest(NO_CONSENT);
      await recordConsent(session.supabase, session.userId, "pack");
      const customer = await getCustomer();
      const price = await stripePriceFor({ lookupKey: packLookupKey(pack.id), amount: pack.price_cents, currency: pack.currency, recurring: false });
      const metadata = { user_id: session.userId, kind: "credit_pack", pack_id: pack.id, legal_version: LEGAL_VERSION, consent_at: new Date().toISOString() };
      const checkout = await stripe().checkout.sessions.create({
        mode: "payment",
        customer,
        client_reference_id: session.userId,
        line_items: [{ price: price.id, quantity: 1 }],
        metadata,
        payment_intent_data: { metadata, description: `Kascai: ${pack.credits} créditos` },
        locale: "es",
        success_url: `${origin}/planes?pago=ok&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/planes?pago=cancelado`,
      });
      console.info(JSON.stringify({ event: "payments", op: "checkout", kind: "credit_pack", item: pack.id }));
      return NextResponse.json({ url: checkout.url });
    }

    if (body?.type === "plan") {
      const plan = plans.find((p) => p.id === body.id && p.active);
      if (!plan) return badRequest("Ese plan no está disponible.");
      // Con una suscripción vigente, el cambio de plan y la cancelación se hacen en el portal (sin doble suscripción).
      const { data: sub } = await session.db.from("subscriptions").select("status,current_period_end").eq("user_id", session.userId).maybeSingle();
      if (sub && ["active", "past_due"].includes(sub.status) && new Date(sub.current_period_end) > new Date()) {
        const portal = await stripe().billingPortal.sessions.create({ customer: await getCustomer(), configuration: await portalConfiguration(), return_url: `${origin}/planes`, locale: "es" });
        return NextResponse.json({ url: portal.url, portal: true });
      }
      if (!accepted) return badRequest(NO_CONSENT);
      await recordConsent(session.supabase, session.userId, "plan");
      const customer = await getCustomer();
      const price = await stripePriceFor({ lookupKey: planLookupKey(plan.id), amount: plan.price_cents, currency: plan.currency, recurring: true });
      const metadata = { user_id: session.userId, kind: "subscription", plan_id: plan.id, legal_version: LEGAL_VERSION, consent_at: new Date().toISOString() };
      const checkout = await stripe().checkout.sessions.create({
        mode: "subscription",
        customer,
        client_reference_id: session.userId,
        line_items: [{ price: price.id, quantity: 1 }],
        metadata,
        subscription_data: { metadata },
        locale: "es",
        success_url: `${origin}/planes?pago=ok&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/planes?pago=cancelado`,
      });
      console.info(JSON.stringify({ event: "payments", op: "checkout", kind: "subscription", item: plan.id }));
      return NextResponse.json({ url: checkout.url });
    }
    return badRequest("Petición no válida.");
  } catch (e) {
    return errorResponse(e);
  }
}
