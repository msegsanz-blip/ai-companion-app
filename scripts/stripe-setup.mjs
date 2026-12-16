#!/usr/bin/env node
/**
 * Prepara Stripe (SOLO modo TEST) a partir del catálogo de la base de datos de Kascai, sin duplicados:
 * - un producto por plan y por pack (metadata.kascai_item) y su precio con lookup_key estable
 *   (kascai_plan_<id>_monthly, kascai_<pack>). Si el importe de la base de datos cambia, se crea un precio nuevo,
 *   se le transfiere el lookup_key y el anterior se desactiva;
 * - la configuración del portal de cliente (metadata.kascai = v1): solo SUBIR al plan superior (con prorrateo y sin
 *   cambiar la cantidad), cancelación al final del periodo, método de pago y facturas. Las bajadas de plan NO se
 *   ofrecen en el portal: se hacen en /planes, programadas al final del periodo y con la elección de parejas (F4);
 *   como red de seguridad, cualquier reducción de importe que llegara a hacerse se programa al final del periodo;
 * - opcional (--webhook-url): el endpoint del webhook con los eventos necesarios. Su secreto se escribe en
 *   --secret-out (permisos 600) y nunca se imprime.
 *
 * Uso: NODE_USE_ENV_PROXY=1 node scripts/stripe-setup.mjs <supabase-ref> [--return-url URL] [--webhook-url URL --secret-out FICHERO] [--dry-run]
 * Claves: STRIPE_SECRET_KEY (sk_test_/rk_test_) o inyectada por el proxy; catálogo vía Supabase Management API
 * (SUPABASE_ACCESS_TOKEN o inyectado). Una clave LIVE se rechaza.
 */
import { writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const ref = args.find((a) => !a.startsWith("--") && !args[args.indexOf(a) - 1]?.startsWith("--"));
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const dry = args.includes("--dry-run");
if (!ref) throw new Error("Uso: node scripts/stripe-setup.mjs <supabase-ref> [opciones]");

const KEY = process.env.STRIPE_SECRET_KEY ?? "sk_test_proxy-injected";
if (!/^(sk|rk)_test_/.test(KEY)) throw new Error("Solo se admite una clave de Stripe en modo TEST.");
const WEBHOOK_EVENTS = [
  "checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed",
  "checkout.session.expired", "payment_intent.payment_failed", "customer.subscription.created", "customer.subscription.updated",
  "customer.subscription.deleted", "customer.subscription.paused", "customer.subscription.resumed", "invoice.paid",
  "invoice.payment_failed", "charge.refunded", "charge.dispute.created", "subscription_schedule.released",
  "subscription_schedule.canceled",
];

function form(obj, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) v.forEach((x, i) => (typeof x === "object" ? form(x, `${key}[${i}]`, out) : out.append(`${key}[${i}]`, String(x))));
    else if (typeof v === "object") form(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}
async function stripe(method, path, params) {
  const url = `https://api.stripe.com/v1/${path}${method === "GET" && params ? `?${form(params)}` : ""}`;
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/x-www-form-urlencoded", "Stripe-Version": "2026-11-18.endive" },
    body: method === "GET" ? undefined : form(params ?? {}),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Stripe ${method} ${path}: ${body.error?.code ?? res.status} ${body.error?.message ?? ""}`);
  if (body.livemode === true || body.data?.some?.((x) => x.livemode === true)) throw new Error("Respuesta en modo LIVE: se detiene.");
  return body;
}
const write = (method, path, params, label) => {
  console.log(`${dry ? "[simulación] " : ""}${label}`);
  return dry ? Promise.resolve({ id: `dry_${label}` }) : stripe(method, path, params);
};

async function catalog() {
  const q = `select json_build_object(
    'plans', (select json_agg(row_to_json(p) order by p.price_cents) from (select id, name, price_cents, currency, monthly_photos, monthly_audio, monthly_videos from public.plans) p),
    'packs', (select json_agg(row_to_json(c) order by c.sort) from (select id, price_cents, currency, credits, sort from public.credit_packs) c)) as catalog`;
  const headers = { "Content-Type": "application/json", ...(process.env.SUPABASE_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}` } : {}) };
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, { method: "POST", headers, body: JSON.stringify({ query: q }) });
  if (!res.ok) throw new Error(`Supabase: ${res.status}`);
  return (await res.json())[0].catalog;
}

const { plans, packs } = await catalog();
const products = (await stripe("GET", "products", { limit: 100, active: true })).data;
const items = [
  ...plans.map((p) => ({
    item: `plan_${p.id}`, lookup: `kascai_plan_${p.id}_monthly`, amount: p.price_cents, currency: p.currency.toLowerCase(), recurring: true,
    name: `Kascai ${p.name}`, description: `Suscripción mensual: ${p.monthly_photos} fotos${p.monthly_audio ? `, ${p.monthly_audio} notas de voz` : ""}${p.monthly_videos ? `, ${p.monthly_videos} vídeos` : ""} al mes.`,
  })),
  ...packs.map((p) => ({
    item: p.id, lookup: `kascai_${p.id}`, amount: p.price_cents, currency: p.currency.toLowerCase(), recurring: false,
    name: `Kascai Credits · ${p.credits} créditos`, description: `${p.credits} créditos de Kascai. Compra única.`,
  })),
];

const resolved = {};
for (const it of items) {
  let product = products.find((p) => p.metadata?.kascai_item === it.item);
  if (!product) product = await write("POST", "products", { name: it.name, description: it.description, metadata: { kascai_item: it.item, app: "kascai" } }, `producto creado: ${it.name}`);
  else console.log(`producto existente: ${it.name} (${product.id})`);
  const existing = dry && product.id.startsWith("dry_") ? [] : (await stripe("GET", "prices", { "lookup_keys[0]": it.lookup, active: true, limit: 1 })).data;
  const current = existing[0];
  const matches = current && current.unit_amount === it.amount && current.currency === it.currency && current.product === product.id &&
    (it.recurring ? current.recurring?.interval === "month" && current.recurring?.interval_count === 1 : !current.recurring);
  let price = current;
  if (!matches) {
    price = await write("POST", "prices", {
      product: product.id, unit_amount: it.amount, currency: it.currency, lookup_key: it.lookup, transfer_lookup_key: true,
      tax_behavior: "inclusive", ...(it.recurring ? { recurring: { interval: "month", interval_count: 1 } } : {}), metadata: { kascai_item: it.item },
    }, `precio ${current ? "actualizado" : "creado"}: ${it.lookup} = ${(it.amount / 100).toFixed(2)} ${it.currency.toUpperCase()}${it.recurring ? "/mes" : ""}`);
    if (current) await write("POST", `prices/${current.id}`, { active: false }, `precio anterior desactivado: ${current.id}`);
  } else console.log(`precio correcto: ${it.lookup} = ${(it.amount / 100).toFixed(2)} ${it.currency.toUpperCase()}${it.recurring ? "/mes" : ""} (${price.id})`);
  resolved[it.item] = { product: product.id, price: price.id };
}

// Portal de cliente.
const returnUrl = opt("--return-url");
const topPrice = Math.max(...plans.map((p) => p.price_cents));
const upgradeTargets = plans.filter((p) => p.price_cents === topPrice);
const portalParams = {
  business_profile: { headline: "Kascai: gestiona tu suscripción" },
  ...(returnUrl ? { default_return_url: returnUrl } : {}),
  features: {
    customer_update: { enabled: true, allowed_updates: ["email"] },
    invoice_history: { enabled: true },
    payment_method_update: { enabled: true },
    subscription_cancel: { enabled: true, mode: "at_period_end", cancellation_reason: { enabled: true, options: ["too_expensive", "unused", "other"] } },
    subscription_update: {
      enabled: true, default_allowed_updates: ["price"], proration_behavior: "create_prorations",
      // Solo el plan superior: desde Basic se puede subir; ninguna bajada se salta la elección de parejas.
      products: upgradeTargets.map((p) => ({ product: resolved[`plan_${p.id}`].product, prices: [resolved[`plan_${p.id}`].price], adjustable_quantity: { enabled: false } })),
      schedule_at_period_end: { conditions: [{ type: "decreasing_item_amount" }] },
    },
  },
  metadata: { kascai: "v1" },
};
if (dry) console.log(`[simulación] portal: subscription_update = ${JSON.stringify(portalParams.features.subscription_update)}`);
const configs = (await stripe("GET", "billing_portal/configurations", { limit: 100, active: true })).data;
const cfg = configs.find((c) => c.metadata?.kascai === "v1");
if (cfg) await write("POST", `billing_portal/configurations/${cfg.id}`, portalParams, `portal actualizado (${cfg.id})`);
else await write("POST", "billing_portal/configurations", portalParams, "portal de cliente creado");

// Webhook (opcional).
const webhookUrl = opt("--webhook-url");
if (webhookUrl) {
  const out = opt("--secret-out");
  const endpoints = (await stripe("GET", "webhook_endpoints", { limit: 100 })).data.filter((e) => e.metadata?.kascai === "v1");
  const same = endpoints.find((e) => e.url === webhookUrl);
  if (same) {
    await write("POST", `webhook_endpoints/${same.id}`, { enabled_events: WEBHOOK_EVENTS, disabled: false }, `webhook existente actualizado (${same.id}); su secreto no cambia`);
  } else {
    if (!out) throw new Error("Falta --secret-out para guardar el secreto del webhook nuevo.");
    const ep = await write("POST", "webhook_endpoints", { url: webhookUrl, enabled_events: WEBHOOK_EVENTS, api_version: "2026-11-18.endive", description: "Kascai (TEST)", metadata: { kascai: "v1" } }, "webhook creado");
    if (!dry) writeFileSync(out, ep.secret, { mode: 0o600 });
    console.log(`secreto del webhook guardado en ${out} (no se muestra)`);
  }
}
console.log("Stripe (TEST) preparado.");
