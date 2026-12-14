import "server-only";
import Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StoreError } from "@/lib/server/store";
import { localStripeHost } from "@/lib/payments/stripe-local";

/**
 * Stripe (solo servidor). En esta fase solo se admite el modo TEST: una clave LIVE (`sk_live_`/`rk_live_`) desactiva
 * los pagos y los eventos LIVE se rechazan en el webhook. Los precios y créditos se leen SIEMPRE de la base de datos
 * (plans, credit_packs); Stripe solo cobra el precio que coincide con ellos (lookup_key + importe comprobado).
 */
export const PROVIDER = "stripe";
export const LIVEMODE = false;

export type PaymentsConfig = { enabled: true } | { enabled: false; reason: "missing_key" | "live_key_refused" | "missing_webhook_secret" };

export function paymentsConfig(): PaymentsConfig {
  const key = process.env.STRIPE_SECRET_KEY ?? "";
  if (!key) return { enabled: false, reason: "missing_key" };
  if (!/^(sk|rk)_test_/.test(key)) return { enabled: false, reason: "live_key_refused" };
  return { enabled: true };
}

let client: Stripe | null = null;
export function stripe(): Stripe {
  const cfg = paymentsConfig();
  if (!cfg.enabled) throw new StoreError("Los pagos no están disponibles en este momento.", 503);
  client ??= new Stripe(process.env.STRIPE_SECRET_KEY!, {
    httpClient: Stripe.createFetchHttpClient(),
    maxNetworkRetries: 2,
    appInfo: { name: "Kascai" },
    ...(localStripeHost() ?? {}),
  });
  return client;
}

/* ------------------------------------------------------------------------------------------- Catálogo */

export const planLookupKey = (planId: string) => `kascai_plan_${planId}_monthly`;
export const packLookupKey = (packId: string) => `kascai_${packId}`;
export const planFromLookupKey = (key: string | null | undefined) => /^kascai_plan_(basic|premium)_monthly$/.exec(key ?? "")?.[1] ?? null;

export type Plan = { id: "basic" | "premium"; name: string; price_cents: number; currency: string; monthly_photos: number; monthly_audio: number; monthly_videos: number; active: boolean };
export type Pack = { id: string; price_cents: number; currency: string; credits: number; active: boolean; sort: number };

export async function loadCatalog(db: SupabaseClient) {
  const [plans, packs, prices] = await Promise.all([
    db.from("plans").select("id,name,price_cents,currency,monthly_photos,monthly_audio,monthly_videos,monthly_chat_seconds,max_partners,active").order("price_cents"),
    db.from("credit_packs").select("id,price_cents,currency,credits,active,sort").order("sort"),
    db.from("content_prices").select("kind,credits,active"),
  ]);
  if (plans.error || packs.error || prices.error) throw new StoreError("No se pudo cargar el catálogo.", 503);
  return { plans: plans.data as Plan[], packs: packs.data as Pack[], contentPrices: prices.data as { kind: string; credits: number; active: boolean }[] };
}

/**
 * Precio de Stripe para un artículo del catálogo. Si el importe, la moneda o la periodicidad de Stripe no coinciden
 * con la base de datos, no se vende (evita cobrar un precio distinto del publicado).
 */
export async function stripePriceFor(item: { lookupKey: string; amount: number; currency: string; recurring: boolean }) {
  const { data } = await stripe().prices.list({ lookup_keys: [item.lookupKey], active: true, limit: 1 });
  const price = data[0];
  const ok =
    price && !price.livemode && price.unit_amount === item.amount && price.currency === item.currency.toLowerCase() &&
    (item.recurring ? price.recurring?.interval === "month" && price.recurring.interval_count === 1 : !price.recurring);
  if (!ok) {
    console.info(JSON.stringify({ event: "payments", op: "price_lookup", outcome: "mismatch", lookupKey: item.lookupKey }));
    throw new StoreError("Este producto no está disponible ahora mismo.", 503);
  }
  return price;
}

/* -------------------------------------------------------------------------------------------- Clientes */

/** Cliente de Stripe del usuario (uno por usuario y modo). Idempotente también ante peticiones simultáneas. */
export async function customerFor(db: SupabaseClient, userId: string, email: string | null) {
  // Con una eliminación de cuenta en marcha no se abre ningún pago nuevo (se cancelaría a medias).
  const deleting = await db.from("account_deletions").select("id").eq("user_id", userId).eq("status", "in_progress").gt("lease_until", new Date().toISOString()).limit(1);
  if (deleting.error || deleting.data?.length) throw new StoreError("Tu cuenta se está eliminando.", 409);
  const existing = await db.from("payment_customers").select("customer_ref").eq("user_id", userId).eq("provider", PROVIDER).eq("livemode", LIVEMODE).maybeSingle();
  if (existing.data) return existing.data.customer_ref as string;
  const customer = await stripe().customers.create(
    { email: email ?? undefined, metadata: { user_id: userId, app: "kascai" } },
    { idempotencyKey: `kascai-customer-${userId}` },
  );
  const ins = await db.from("payment_customers").upsert(
    { user_id: userId, provider: PROVIDER, livemode: LIVEMODE, customer_ref: customer.id },
    { onConflict: "user_id,provider,livemode", ignoreDuplicates: true },
  );
  if (ins.error) throw new StoreError("No se pudo preparar el pago.", 503);
  const saved = await db.from("payment_customers").select("customer_ref").eq("user_id", userId).eq("provider", PROVIDER).eq("livemode", LIVEMODE).single();
  return saved.data!.customer_ref as string;
}

export async function userForCustomer(db: SupabaseClient, customerRef: string | null | undefined) {
  if (!customerRef) return null;
  const { data } = await db.from("payment_customers").select("user_id").eq("customer_ref", customerRef).eq("provider", PROVIDER).maybeSingle();
  return (data?.user_id as string | undefined) ?? null;
}

/** Configuración del portal de cliente de Kascai (creada por scripts/stripe-setup.mjs, marcada con metadata). */
let portalConfig: string | null = null;
export async function portalConfiguration() {
  if (portalConfig) return portalConfig;
  const { data } = await stripe().billingPortal.configurations.list({ active: true, limit: 100 });
  portalConfig = data.find((c) => c.metadata?.kascai === "v1")?.id ?? null;
  if (!portalConfig) throw new StoreError("La gestión de la suscripción no está disponible ahora mismo.", 503);
  return portalConfig;
}
