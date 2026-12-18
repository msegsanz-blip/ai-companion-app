// E2E de monetización: app local + SUPABASE REAL + STRIPE REAL en modo TEST (sin cobros reales) + Venice SIMULADO.
//
// Qué es real: sesiones de Checkout creadas por la app, clientes, PaymentIntents con métodos de pago de prueba
// (pm_card_visa, pm_card_chargeDeclined), suscripciones, cambios de plan, cancelaciones y los EVENTOS que Stripe genera
// (leídos de /v1/events y entregados al webhook local firmados con su secreto local, igual que haría Stripe).
// Qué se reconstruye: el evento checkout.session.completed de un pack (completar la página alojada de Checkout exige
// un navegador con acceso a checkout.stripe.com); se construye con la sesión real y el pago real con tarjeta de prueba.
//
// Requiere: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY, STRIPE_WEBHOOK_SECRET (el mismo que usa la app)
// y acceso a api.stripe.com con una clave TEST (STRIPE_SECRET_KEY o inyectada por el proxy). Nunca se imprimen.
// Uso: node tests/e2e/stripe-e2e.js [http://localhost:3100]
const { request, chromium } = require("playwright");
const crypto = require("crypto");
const BASE = process.argv[2] ?? "http://localhost:3100";
const SB = process.env.SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON = process.env.SUPABASE_ANON_KEY;
const WHSEC = process.env.STRIPE_WEBHOOK_SECRET;
const SKEY = process.env.STRIPE_SECRET_KEY ?? "sk_test_proxy-injected";
if (!SB || !SERVICE || !ANON || !WHSEC) throw new Error("faltan variables");
if (!/^(sk|rk)_test_/.test(SKEY)) throw new Error("solo claves TEST");

const admin = (path, init = {}) => fetch(SB + path, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
const asUser = (token, path, init = {}) => fetch(SB + path, { ...init, headers: { apikey: ANON, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
let PID; // pareja con la que se habla (desde 0019 se indica siempre)
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };

function form(obj, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v == null) continue;
    if (Array.isArray(v)) v.forEach((x, i) => (typeof x === "object" ? form(x, `${key}[${i}]`, out) : out.append(`${key}[${i}]`, String(x))));
    else if (typeof v === "object") form(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}
async function stripe(method, path, params) {
  const res = await fetch(`https://api.stripe.com/v1/${path}${method === "GET" && params ? `?${form(params)}` : ""}`, {
    method, headers: { Authorization: `Bearer ${SKEY}`, "Content-Type": "application/x-www-form-urlencoded", "Stripe-Version": "2026-11-18.endive" },
    body: method === "GET" ? undefined : form(params),
  });
  const body = await res.json();
  if (body.livemode === true) throw new Error("respuesta LIVE: se detiene");
  return { status: res.status, body };
}
/** Espera el evento real que Stripe genera para un objeto. */
async function stripeEvent(type, match, since) {
  for (let i = 0; i < 40; i++) {
    const { body } = await stripe("GET", "events", { type, limit: 30, created: { gte: since } });
    const ev = (body.data ?? []).find((e) => match(e.data.object));
    if (ev) return ev;
    await sleep(1500);
  }
  throw new Error(`evento ${type} no recibido de Stripe`);
}
const signature = (payload, secret = WHSEC, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${crypto.createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex")}`;
const delivered = [];
async function deliver(event, { secret = WHSEC, raw } = {}) {
  const payload = raw ?? JSON.stringify(event);
  if (event?.id) delivered.push(event.id);
  const res = await fetch(`${BASE}/api/stripe/webhook`, { method: "POST", headers: { "Content-Type": "application/json", "Stripe-Signature": signature(payload, secret) }, body: payload });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const otpFor = async (email) => {
  const d = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  return { code: d.email_otp ?? d.properties?.email_otp, id: d.id ?? d.user?.id };
};
async function account(label) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin } });
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  const email = `kascai-e2e+pay-${label}-${crypto.randomBytes(4).toString("hex")}@example.com`;
  const { code, id } = await otpFor(email);
  await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  return { api, email, id };
}
const accessToken = async (api) => {
  const c = (await api.storageState()).cookies.filter((x) => /^sb-.*-auth-token(\.\d+)?$/.test(x.name)).sort((a, b) => a.name.localeCompare(b.name));
  let raw = c.map((x) => x.value).join("");
  if (raw.startsWith("base64-")) raw = Buffer.from(raw.slice(7), "base64").toString();
  return JSON.parse(raw).access_token;
};
async function mediaBytes(api, path) {
  const r = await api.get(path, { maxRedirects: 0 });
  if (r.status() !== 302) return Buffer.alloc(0);
  return Buffer.from(await (await fetch(r.headers().location)).arrayBuffer());
}
const summary = async (api) => (await api.get("/api/billing/summary")).json();
const sessionIdFrom = (url) => /cs_test_[A-Za-z0-9]+/.exec(url ?? "")?.[0];

const users = [];
const customers = [];
(async () => {
  const t0 = Math.floor(Date.now() / 1000) - 5;
  try {
    const A = await account("a");
    const B = await account("b");
    users.push(A.id, B.id);

    // 0. Catálogo y estado inicial (todo del servidor y de la base de datos)
    const s0 = await summary(A.api);
    check("catálogo de la base de datos: Basic 9,99 €, Premium 19,99 €, recarga mínima 10 € = 50 créditos",
      s0.paymentsEnabled === true && s0.plans.map((p) => `${p.id}:${p.price_cents}`).join() === "basic:999,premium:1999" && s0.packs[0]?.price_cents === 1000 && s0.packs[0]?.credits === 50 && !s0.packs.some((p) => p.price_cents < 1000),
      JSON.stringify({ plans: s0.plans?.map((p) => p.id), packs: s0.packs?.map((p) => p.id) }));
    check("usuario nuevo: sin plan y sin créditos", s0.wallet.balance === 0 && s0.subscription === null && s0.activePlan === null);

    // 1. Pareja y fotos bloqueadas de la prueba gratuita (Venice simulado)
    const pr = await (await A.api.post("/api/companion/portrait", { data: { name: "Nora", appearance: "Mujer pelirroja de ojos grises y pecas, sonrisa tranquila", age: 32, identity: "woman" } })).json();
    PID = await A.api.post("/api/companion", { data: { name: "Nora", appearance: "Mujer pelirroja de ojos grises y pecas, sonrisa tranquila", age: 32, identity: "woman", portrait: pr.image, token: pr.token, voiceId: pr.voice?.id } }).then((r) => r.json()).then((d) => d.partnerId);
    const photo = async () => (await (await A.api.post("/api/chat/photo", { data: { partnerId: PID, request: "una foto en el jardín", fromChat: false, idempotencyKey: crypto.randomUUID() } })).json()).messages?.at(-1);
    const visible = await photo();
    const locked1 = await photo();
    const locked2 = await photo();
    check("prueba gratuita: 1 foto visible y las siguientes bloqueadas", visible && !visible.locked && locked1?.locked && locked2?.locked);
    const noCredits = await A.api.post("/api/media/unlock", { data: { mediaItemId: locked1.mediaItemId, confirm: true } });
    check("sin créditos ni plan: desbloquear no es posible (402)", noCredits.status() === 402 && (await noCredits.json()).code === "insufficient_credits");

    // 2. Compra de créditos con Stripe Checkout (TEST)
    const bad = await A.api.post("/api/billing/checkout", { data: { type: "pack", id: "pack_1", accept: true } });
    check("pack inexistente o con importe inventado: rechazado por el servidor", bad.status() === 400);
    const co = await A.api.post("/api/billing/checkout", { data: { type: "pack", id: "pack_10", amount: 1, credits: 9999, accept: true } });
    const coj = await co.json();
    const csId = sessionIdFrom(coj.url);
    const cs = csId ? (await stripe("GET", `checkout/sessions/${csId}`)).body : {};
    const customerA = (await (await admin(`/rest/v1/payment_customers?user_id=eq.${A.id}&select=customer_ref,livemode`)).json())[0];
    if (customerA) customers.push(customerA.customer_ref);
    check("Checkout creado en Stripe TEST: 10,00 € del pack de 50 créditos, para el cliente del usuario (lo enviado por el navegador se ignora)",
      co.status() === 200 && /^https:\/\/checkout\.stripe\.com\//.test(coj.url) && cs.livemode === false && cs.mode === "payment" && cs.amount_total === 1000 && cs.currency === "eur" &&
      cs.customer === customerA?.customer_ref && cs.metadata?.pack_id === "pack_10" && cs.metadata?.user_id === A.id && customerA?.livemode === false,
      `${co.status()} ${cs.amount_total} ${cs.currency}`);
    const co2 = await A.api.post("/api/billing/checkout", { data: { type: "pack", id: "pack_20", accept: true } });
    const customersA = (await (await admin(`/rest/v1/payment_customers?user_id=eq.${A.id}&select=customer_ref`)).json());
    check("un solo cliente de Stripe por usuario (sin duplicados)", co2.status() === 200 && customersA.length === 1);

    // Pago con la tarjeta de prueba Visa (real en Stripe TEST)
    const pi = (await stripe("POST", "payment_intents", { amount: 1000, currency: "eur", customer: customerA.customer_ref, payment_method: "pm_card_visa", automatic_payment_methods: { enabled: true, allow_redirects: "never" }, confirm: true, metadata: { user_id: A.id, kind: "credit_pack", pack_id: "pack_10" } })).body;
    check("pago de prueba con tarjeta Visa 4242 aceptado por Stripe (TEST)", pi.status === "succeeded" && pi.livemode === false, pi.status);
    const completed = { id: `evt_e2e_${crypto.randomBytes(8).toString("hex")}`, object: "event", type: "checkout.session.completed", livemode: false, created: Math.floor(Date.now() / 1000), api_version: "2026-11-18.endive",
      data: { object: { ...cs, status: "complete", payment_status: "paid", payment_intent: pi.id } } };

    // Seguridad del webhook
    check("webhook sin firma: rechazado (400)", (await fetch(`${BASE}/api/stripe/webhook`, { method: "POST", body: JSON.stringify(completed) })).status === 400);
    check("webhook firmado con otro secreto: rechazado (400)", (await deliver(completed, { secret: "whsec_otro" })).status === 400);
    const signedBody = JSON.stringify(completed);
    const tampered = await fetch(`${BASE}/api/stripe/webhook`, { method: "POST", headers: { "Stripe-Signature": signature(signedBody) }, body: signedBody.replace('"amount_total":1000', '"amount_total":1') });
    check("webhook alterado tras firmarlo: rechazado (400)", tampered.status === 400);
    const live = await deliver({ ...completed, id: `evt_e2e_live_${crypto.randomBytes(4).toString("hex")}`, livemode: true });
    check("evento LIVE rechazado: solo modo TEST", live.status === 400 && live.body.error === "live_events_refused");
    check("ningún intento anterior ha abonado créditos", (await summary(A.api)).wallet.balance === 0);

    const g1 = await deliver(completed);
    const s1 = await summary(A.api);
    check("webhook de pago confirmado: +50 créditos", g1.status === 200 && g1.body.detail === "granted:pack_10" && s1.wallet.balance === 50, JSON.stringify(g1.body));
    const g2 = await deliver(completed);
    const g3 = await deliver({ ...completed, id: `evt_e2e_${crypto.randomBytes(8).toString("hex")}`, type: "checkout.session.async_payment_succeeded" });
    const s2 = await summary(A.api);
    check("webhook duplicado (mismo evento y otro evento del mismo pago): sin doble abono", g2.body.duplicate === true && g3.body.detail === "duplicate:pack_10" && s2.wallet.balance === 50, `${JSON.stringify(g2.body)} ${JSON.stringify(g3.body)}`);
    const pay = await (await admin(`/rest/v1/payments?user_id=eq.${A.id}&select=provider,provider_ref,kind,amount_cents,currency,credits,status`)).json();
    const led = await (await admin(`/rest/v1/wallet_ledger?user_id=eq.${A.id}&entry_type=eq.purchase&select=balance_delta`)).json();
    check("compra registrada: pago (10 € EUR, 50 créditos) y un único movimiento", pay.length === 1 && pay[0].provider_ref === pi.id && pay[0].amount_cents === 1000 && pay[0].credits === 50 && led.length === 1 && led[0].balance_delta === 50, JSON.stringify(pay));

    const mismatch = await deliver({ ...completed, id: `evt_e2e_${crypto.randomBytes(8).toString("hex")}`, data: { object: { ...completed.data.object, amount_total: 100, payment_intent: `pi_fake_${crypto.randomBytes(4).toString("hex")}` } } });
    check("importe que no coincide con el pack: no abona créditos", mismatch.status === 500 && (await summary(A.api)).wallet.balance === 50, String(mismatch.status));
    const foreign = await deliver({ ...completed, id: `evt_e2e_${crypto.randomBytes(8).toString("hex")}`, data: { object: { ...completed.data.object, customer: "cus_ajeno", payment_intent: `pi_x_${crypto.randomBytes(4).toString("hex")}` } } });
    const impersonate = await deliver({ ...completed, id: `evt_e2e_${crypto.randomBytes(8).toString("hex")}`, data: { object: { ...completed.data.object, metadata: { ...cs.metadata, user_id: B.id }, payment_intent: `pi_y_${crypto.randomBytes(4).toString("hex")}` } } });
    check("cliente desconocido o metadatos de otro usuario: ignorados", foreign.body.detail === "unknown_customer" && impersonate.body.detail === "customer_user_mismatch" && (await summary(B.api)).wallet.balance === 0);
    const unpaid = await deliver({ ...completed, id: `evt_e2e_${crypto.randomBytes(8).toString("hex")}`, data: { object: { ...cs, status: "complete", payment_status: "unpaid" } } });
    check("Checkout completado sin pago confirmado: no abona", unpaid.body.detail === "payment_unpaid" && (await summary(A.api)).wallet.balance === 50);

    // Confirmación al volver de Checkout (sin webhook): el servidor consulta la sesión a Stripe
    const cBad = await A.api.post("/api/billing/confirm", { data: { sessionId: "no-es-una-sesion" } });
    const cMissing = await A.api.post("/api/billing/confirm", { data: { sessionId: `cs_test_${crypto.randomBytes(16).toString("hex")}` } });
    const cOther = await B.api.post("/api/billing/confirm", { data: { sessionId: csId } });
    check("confirmar: identificador inválido (400), inexistente o de otro usuario (404)", cBad.status() === 400 && cMissing.status() === 404 && cOther.status() === 404 && (await summary(B.api)).wallet.balance === 0, `${cBad.status()}/${cMissing.status()}/${cOther.status()}`);
    const cOpen = await A.api.post("/api/billing/confirm", { data: { sessionId: csId } });
    const cOpenJ = await cOpen.json();
    check("confirmar una sesión real aún sin pagar: no abona (Stripe dice que no está pagada)", cOpen.status() === 200 && cOpenJ.outcome === "ignored" && cOpenJ.detail === "payment_unpaid" && (await summary(A.api)).wallet.balance === 50, JSON.stringify(cOpenJ));

    // Pago rechazado (tarjeta de prueba rechazada; evento real de Stripe)
    const declined = (await stripe("POST", "payment_intents", { amount: 1000, currency: "eur", customer: customerA.customer_ref, payment_method: "pm_card_chargeDeclined", automatic_payment_methods: { enabled: true, allow_redirects: "never" }, confirm: true, metadata: { user_id: A.id, kind: "credit_pack", pack_id: "pack_10" } })).body;
    check("tarjeta rechazada por Stripe (TEST)", declined.error?.code === "card_declined", declined.error?.code);
    const failedEv = await stripeEvent("payment_intent.payment_failed", (o) => o.customer === customerA.customer_ref, t0);
    const fr = await deliver(failedEv);
    check("evento real de pago rechazado: registrado sin créditos", fr.status === 200 && fr.body.outcome === "ignored" && /^payment_failed/.test(fr.body.detail) && (await summary(A.api)).wallet.balance === 50, fr.body.detail);

    // 3. Créditos: desbloqueo del original exacto y consumo
    const ask = await A.api.post("/api/media/unlock", { data: { mediaItemId: locked1.mediaItemId, confirm: false } });
    check("con créditos: desbloquear pide confirmar el coste (1 crédito)", ask.status() === 402 && (await ask.json()).credits === 1);
    const item = (await (await admin(`/rest/v1/media_items?id=eq.${locked1.mediaItemId}&select=original_bucket,original_path`)).json())[0];
    const original = Buffer.from(await (await admin(`/storage/v1/object/${item.original_bucket}/${item.original_path}`)).arrayBuffer());
    const holdsBefore = (await (await admin(`/rest/v1/generation_holds?user_id=eq.${A.id}&select=id`)).json()).length;
    const un = await A.api.post("/api/media/unlock", { data: { mediaItemId: locked1.mediaItemId, confirm: true } });
    const unj = await un.json();
    const shown = await mediaBytes(A.api, unj.url);
    const holdsAfter = (await (await admin(`/rest/v1/generation_holds?user_id=eq.${A.id}&select=id`)).json()).length;
    check("desbloqueo: se muestra la imagen ORIGINAL ya generada, sin generar otra", un.status() === 200 && sha(shown) === sha(original) && holdsAfter === holdsBefore);
    check("desbloqueo: cuesta 1 crédito (50 → 49)", unj.charged === 1 && (await summary(A.api)).wallet.balance === 49);
    const un2 = await A.api.post("/api/media/unlock", { data: { mediaItemId: locked1.mediaItemId, confirm: true } });
    check("desbloquear otra vez no vuelve a cobrar", un2.status() === 200 && (await un2.json()).charged === 0 && (await summary(A.api)).wallet.balance === 49);
    const askPhoto = await A.api.post("/api/chat/photo", { data: { partnerId: PID, request: "una foto en la playa", fromChat: false, idempotencyKey: crypto.randomUUID() } });
    check("nueva foto con créditos: pide confirmación antes de cobrar", askPhoto.status() === 402 && (await askPhoto.json()).code === "confirm_credits");
    const paidPhoto = await A.api.post("/api/chat/photo", { data: { partnerId: PID, request: "una foto en la playa", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: true } });
    const pp = (await paidPhoto.json()).messages?.at(-1);
    const s3 = await summary(A.api);
    check("foto pagada con créditos: visible y descuenta 1 crédito (49 → 48)", paidPhoto.status() === 200 && pp && !pp.locked && s3.wallet.balance === 48 && s3.wallet.reserved === 0, `${paidPhoto.status()} saldo=${s3.wallet.balance}`);

    // 4. Suscripción Basic (Checkout TEST + suscripción real con tarjeta de prueba + eventos reales)
    const cb = await A.api.post("/api/billing/checkout", { data: { type: "plan", id: "basic", accept: true } });
    const cbs = (await stripe("GET", `checkout/sessions/${sessionIdFrom((await cb.json()).url)}`)).body;
    check("Checkout de Basic: suscripción de 9,99 €/mes para el cliente del usuario", cbs.mode === "subscription" && cbs.amount_total === 999 && cbs.customer === customerA.customer_ref && cbs.metadata?.plan_id === "basic");
    const pm = (await stripe("POST", "payment_methods/pm_card_visa/attach", { customer: customerA.customer_ref })).body;
    const basicPrice = (await stripe("GET", "prices", { lookup_keys: ["kascai_plan_basic_monthly"], limit: 1 })).body.data[0];
    const premiumPrice = (await stripe("GET", "prices", { lookup_keys: ["kascai_plan_premium_monthly"], limit: 1 })).body.data[0];
    const sub = (await stripe("POST", "subscriptions", { customer: customerA.customer_ref, items: [{ price: basicPrice.id }], default_payment_method: pm.id, metadata: { user_id: A.id, plan_id: "basic" } })).body;
    check("suscripción Basic creada y cobrada en Stripe TEST", sub.status === "active" && sub.livemode === false, sub.status);
    const subCreated = await stripeEvent("customer.subscription.created", (o) => o.id === sub.id, t0);
    const invPaid = await stripeEvent("invoice.paid", (o) => o.parent?.subscription_details?.subscription === sub.id, t0);
    check("plan aún no activo antes del webhook", (await summary(A.api)).activePlan === null);
    const w1 = await deliver(subCreated);
    const w2 = await deliver(invPaid);
    const s4 = await summary(A.api);
    check("tras el webhook: Basic activo con 30 fotos al mes", w1.status === 200 && w2.status === 200 && s4.activePlan?.id === "basic" && s4.activePlan.photos === 30 && s4.subscription.status === "active", `${w1.body.detail} | ${w2.body.detail}`);
    // Varias parejas (0019) con el plan real de Stripe TEST: Basic permite 2 activas.
    const newPartner = async (name, appearance) => {
      const prr = await A.api.post("/api/companion/portrait", { data: { name, appearance, age: 29, identity: "woman" } });
      const pr = await prr.json();
      if (prr.status() !== 200) return { status: prr.status(), code: pr.code };
      const r = await A.api.post("/api/companion", { data: { name, appearance, age: 29, identity: "woman", portrait: pr.image, token: pr.token, voiceId: pr.voice?.id } });
      return { status: r.status(), id: (await r.json()).partnerId };
    };
    const partnersOf = async () => (await A.api.get("/api/partners")).json();
    const second = await newPartner("Vera", "Mujer de pelo negro corto y ojos marrones, sonrisa amplia");
    const third = await newPartner("Inés", "Mujer rubia de pelo largo y ojos azules, mirada tranquila");
    const pb = await partnersOf();
    check("con Basic (Stripe TEST): 2 parejas activas; la 3.ª se rechaza", second.status === 200 && third.status === 409 && third.code === "plan_limit" && pb.planLimit === 2 && pb.partners.length === 2, `${second.status}/${third.status}/${pb.planLimit}`);
    const subPay = await (await admin(`/rest/v1/payments?user_id=eq.${A.id}&kind=eq.subscription&select=amount_cents,plan_id,credits`)).json();
    check("pago de la suscripción registrado (9,99 €) sin abonar créditos", subPay.length === 1 && subPay[0].amount_cents === 999 && subPay[0].plan_id === "basic" && subPay[0].credits === 0 && s4.wallet.balance === 48, JSON.stringify(subPay));
    check("invoice.paid repetido: el pago no se duplica", (await deliver(invPaid)).body.duplicate === true);
    const un3 = await A.api.post("/api/media/unlock", { data: { mediaItemId: locked2.mediaItemId, confirm: true } });
    const s5 = await summary(A.api);
    check("con Basic, desbloquear usa la prestación del plan (sin créditos)", un3.status() === 200 && (await un3.json()).charged === 0 && s5.wallet.balance === 48 && s5.activePlan.usage.find((u) => u.kind === "photo")?.used === 1);
    const planPhoto = await A.api.post("/api/chat/photo", { data: { partnerId: PID, request: "una foto en el sofá", fromChat: false, idempotencyKey: crypto.randomUUID() } });
    const s6 = await summary(A.api);
    check("con Basic, nueva foto visible sin pedir créditos", planPhoto.status() === 200 && !(await planPhoto.json()).messages.at(-1).locked && s6.wallet.balance === 48 && s6.activePlan.usage.find((u) => u.kind === "photo")?.used === 2);
    const again = await A.api.post("/api/billing/checkout", { data: { type: "plan", id: "premium", accept: true } });
    const againj = await again.json();
    check("con plan vigente, «suscribirse» abre el portal (sin doble suscripción)", again.status() === 200 && againj.portal === true && /^https:\/\/billing\.stripe\.com\//.test(againj.url));
    const portal = await A.api.post("/api/billing/portal");
    check("portal de cliente de Stripe TEST disponible (cambiar plan, cancelar, facturas)", portal.status() === 200 && /^https:\/\/billing\.stripe\.com\//.test((await portal.json()).url));

    // 5. Cambio a Premium (real) → webhook
    const upd = (await stripe("POST", `subscriptions/${sub.id}`, { items: [{ id: sub.items.data[0].id, price: premiumPrice.id }], proration_behavior: "create_prorations" })).body;
    const updEv = await stripeEvent("customer.subscription.updated", (o) => o.id === sub.id && o.items.data[0].price.id === premiumPrice.id, t0);
    await deliver(updEv);
    const s7 = await summary(A.api);
    check("cambio a Premium: 60 fotos, 30 notas de voz, 5 vídeos; lo consumido del mes se conserva", upd.items?.data[0].price.id === premiumPrice.id && s7.activePlan?.id === "premium" && s7.activePlan.photos === 60 && s7.activePlan.audio === 30 && s7.activePlan.videos === 5 && s7.activePlan.usage.find((u) => u.kind === "photo")?.used === 2);
    const third2 = await newPartner("Inés", "Mujer rubia de pelo largo y ojos azules, mirada tranquila");
    const ppm = await partnersOf();
    check("con Premium (Stripe TEST): 3 parejas activas", third2.status === 200 && ppm.planLimit === 3 && ppm.partners.filter((x) => x.active).length === 3, `${third2.status}/${ppm.planLimit}`);

    // 6. Cancelación al final del periodo y cancelación efectiva (reales) → webhook
    await stripe("POST", `subscriptions/${sub.id}`, { cancel_at_period_end: true });
    const cancelEv = await stripeEvent("customer.subscription.updated", (o) => o.id === sub.id && (o.cancel_at_period_end || o.cancel_at), t0);
    await deliver(cancelEv);
    const s8 = await summary(A.api);
    check("cancelación al final del periodo: sigue activo hasta entonces", s8.activePlan?.id === "premium" && s8.subscription.cancel_at_period_end === true);
    await stripe("DELETE", `subscriptions/${sub.id}`);
    const delEv = await stripeEvent("customer.subscription.deleted", (o) => o.id === sub.id, t0);
    await deliver(delEv);
    const s9 = await summary(A.api);
    check("cancelación efectiva: sin plan; los créditos comprados se conservan", s9.activePlan === null && s9.subscription.status === "canceled" && s9.wallet.balance === 48);
    const pc = await partnersOf();
    const blockedId = pc.partners.find((x) => !x.active)?.id;
    const blockedChat = await A.api.post("/api/chat", { data: { partnerId: blockedId, message: { id: crypto.randomUUID(), content: "hola" } } });
    check("tras cancelar (Stripe TEST): se conservan las 3 parejas, 1 activa; las bloqueadas no tienen chat (403)",
      pc.planLimit === 1 && pc.partners.length === 3 && pc.partners.filter((x) => x.active).length === 1 && blockedChat.status() === 403 && (await blockedChat.json()).code === "partner_inactive",
      `${pc.planLimit}/${pc.partners.length}/${blockedChat.status()}`);
    const late = await deliver({ ...subCreated, id: `evt_e2e_${crypto.randomBytes(8).toString("hex")}` });
    check("evento antiguo que llega tarde (fuera de orden): no reactiva el plan", late.status === 200 && (await summary(A.api)).activePlan === null, late.body.detail);
    const events = await (await admin(`/rest/v1/payment_events?user_id=eq.${A.id}&select=event_type,status`)).json();
    check("eventos registrados (compras, suscripción, cambios, cancelación)", ["checkout.session.completed", "customer.subscription.created", "invoice.paid", "customer.subscription.updated", "customer.subscription.deleted", "payment_intent.payment_failed"].every((t) => events.some((e) => e.event_type === t)));

    // 7. Suscripción con tarjeta rechazada (real) → no activa el plan
    const pmBad = (await stripe("POST", "payment_methods/pm_card_chargeCustomerFail/attach", { customer: customerA.customer_ref })).body;
    const badSub = (await stripe("POST", "subscriptions", { customer: customerA.customer_ref, items: [{ price: basicPrice.id }], default_payment_method: pmBad.id, payment_behavior: "allow_incomplete", metadata: { user_id: A.id, plan_id: "basic" } })).body;
    const badCreated = await stripeEvent("customer.subscription.created", (o) => o.id === badSub.id, t0);
    const badInv = await stripeEvent("invoice.payment_failed", (o) => o.parent?.subscription_details?.subscription === badSub.id, t0);
    const b1 = await deliver(badCreated);
    const b2 = await deliver(badInv);
    check("suscripción con tarjeta rechazada: queda incompleta y NO activa el plan", badSub.status === "incomplete" && b1.body.detail === "subscription_incomplete" && /subscription_incomplete/.test(b2.body.detail) && (await summary(A.api)).activePlan === null, `${badSub.status} ${b1.body.detail} ${b2.body.detail}`);
    await stripe("DELETE", `subscriptions/${badSub.id}`);

    // 8. Validación en el servidor (no en el navegador)
    const tokenA = await accessToken(A.api);
    const selfCredit = await asUser(tokenA, `/rest/v1/wallets?user_id=eq.${A.id}`, { method: "PATCH", body: JSON.stringify({ balance: 99999 }), headers: { Prefer: "return=representation" } });
    const selfPlan = await asUser(tokenA, "/rest/v1/subscriptions", { method: "POST", body: JSON.stringify({ user_id: A.id, plan_id: "premium", status: "active", current_period_start: new Date().toISOString(), current_period_end: new Date(Date.now() + 864e5 * 30).toISOString() }) });
    const selfRpc = await asUser(tokenA, "/rest/v1/rpc/billing_sync_subscription", { method: "POST", body: JSON.stringify({ p_user: A.id, p_provider: "stripe", p_ref: "sub_hack", p_plan: "premium", p_status: "active", p_start: new Date().toISOString(), p_end: new Date(Date.now() + 864e5).toISOString(), p_cancel_at_period_end: false }) });
    const selfBody = await selfCredit.json().catch(() => null);
    check("el navegador no puede darse saldo, plan ni ejecutar funciones de cobro", (selfCredit.status >= 400 || (Array.isArray(selfBody) && selfBody.length === 0)) && selfPlan.status >= 400 && selfRpc.status >= 400 && (await summary(A.api)).wallet.balance === 48 && (await summary(A.api)).activePlan === null, `${selfCredit.status}/${selfPlan.status}/${selfRpc.status}`);

    // 9. Persistencia tras cerrar sesión y volver a entrar
    await A.api.post("/api/auth/logout");
    check("tras cerrar sesión: sin acceso a la cuenta (401)", (await A.api.get("/api/billing/summary")).status() === 401 && (await A.api.post("/api/billing/checkout", { data: { type: "pack", id: "pack_10", accept: true } })).status() === 401);
    await A.api.post("/api/auth/verify", { data: { email: A.email, code: (await otpFor(A.email)).code, acceptTerms: false } });
    const s10 = await summary(A.api);
    check("al volver a entrar: mismo saldo (48), historial y estado de la suscripción", s10.wallet.balance === 48 && s10.subscription?.status === "canceled" && s10.ledger.some((l) => l.entry_type === "purchase"));
    const stillUnlocked = await A.api.get(`/api/media/item/${locked1.mediaItemId}`, { maxRedirects: 0 });
    check("la foto desbloqueada sigue desbloqueada (original)", stillUnlocked.status() === 302);

    // 10. Aislamiento entre usuarios
    const sB = await summary(B.api);
    const tokenB = await accessToken(B.api);
    const leak = {};
    for (const t of ["payments", "wallet_ledger", "subscriptions", "wallets", "payment_customers", "payment_events"]) {
      const r = await asUser(tokenB, `/rest/v1/${t}?user_id=eq.${A.id}&select=user_id`);
      const body = await r.json().catch(() => []);
      leak[t] = Array.isArray(body) ? body.length : `HTTP ${r.status}`;
    }
    check("otro usuario: su propio saldo (0) y sin plan", sB.wallet.balance === 0 && sB.activePlan === null && sB.ledger.length === 0);
    check("otro usuario no ve pagos, movimientos, suscripciones ni clientes ajenos", Object.values(leak).every((v) => v === 0 || String(v).startsWith("HTTP 4")), JSON.stringify(leak));
    check("otro usuario no puede abrir el portal ajeno ni desbloquear fotos ajenas", (await B.api.post("/api/billing/portal")).status() === 404 && (await B.api.post("/api/media/unlock", { data: { mediaItemId: locked2.mediaItemId, confirm: true } })).status() === 404);

    // 10b. Suscripción SIN webhook (Preview protegida): /api/billing/sync consulta a Stripe (eventos reales no entregados)
    const C = await account("c");
    users.push(C.id);
    await C.api.post("/api/billing/checkout", { data: { type: "plan", id: "basic", accept: true } });
    const customerC = (await (await admin(`/rest/v1/payment_customers?user_id=eq.${C.id}&select=customer_ref`)).json())[0]?.customer_ref;
    if (customerC) customers.push(customerC);
    check("sin suscripción en Stripe: sincronizar no cambia nada", (await (await C.api.post("/api/billing/sync")).json()).outcome === "ignored" && (await summary(C.api)).activePlan === null);
    const pmC = (await stripe("POST", "payment_methods/pm_card_visa/attach", { customer: customerC })).body;
    const subC = (await stripe("POST", "subscriptions", { customer: customerC, items: [{ price: basicPrice.id }], default_payment_method: pmC.id, metadata: { user_id: C.id, plan_id: "basic" } })).body;
    const sy1 = await (await C.api.post("/api/billing/sync")).json();
    const sC1 = await summary(C.api);
    const payC = await (await admin(`/rest/v1/payments?user_id=eq.${C.id}&select=kind,amount_cents,plan_id`)).json();
    check("sin webhook: al abrir «Planes» se activa Basic y se registra su pago (consultado a Stripe)", subC.status === "active" && sy1.detail === "synced:basic:active" && sC1.activePlan?.id === "basic" && payC.length === 1 && payC[0].amount_cents === 999, `${sy1.detail} ${JSON.stringify(payC)}`);
    const sy1b = await (await C.api.post("/api/billing/sync")).json();
    check("sincronizar otra vez: sin pagos duplicados", sy1b.outcome === "processed" && (await (await admin(`/rest/v1/payments?user_id=eq.${C.id}&select=id`)).json()).length === 1);
    await stripe("POST", `subscriptions/${subC.id}`, { items: [{ id: subC.items.data[0].id, price: premiumPrice.id }], proration_behavior: "create_prorations" });
    await C.api.post("/api/billing/sync");
    check("sin webhook: cambio a Premium en el portal reflejado al volver", (await summary(C.api)).activePlan?.id === "premium");
    await stripe("POST", `subscriptions/${subC.id}`, { cancel_at_period_end: true });
    await C.api.post("/api/billing/sync");
    const sC3 = await summary(C.api);
    check("sin webhook: cancelación al final del periodo reflejada (sigue activo)", sC3.activePlan?.id === "premium" && sC3.subscription.cancel_at_period_end === true);
    await stripe("DELETE", `subscriptions/${subC.id}`);
    await C.api.post("/api/billing/sync");
    check("sin webhook: cancelación efectiva reflejada (sin plan)", (await summary(C.api)).activePlan === null && (await summary(C.api)).subscription.status === "canceled");
    const sA = await summary(A.api);
    check("la sincronización de un usuario no afecta a otro", sA.wallet.balance === 48 && sA.activePlan === null && (await summary(B.api)).activePlan === null);

    // 11. Interfaz (navegador): saldo y plan desde el servidor; los botones llevan a Stripe Checkout
    const browser = await chromium.launch();
    try {
      const ctx = await browser.newContext({ baseURL: BASE, storageState: await A.api.storageState(), viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      let checkoutUrl = null;
      await page.route("https://checkout.stripe.com/**", (route) => { checkoutUrl = route.request().url(); return route.abort(); });
      await page.goto("/planes");
      await page.getByTestId("balance").waitFor({ timeout: 15000 });
      check("/planes muestra el saldo real y el plan", (await page.getByTestId("balance").textContent()).includes("48 créditos") && (await page.getByTestId("current-plan").textContent()).includes("Prueba gratuita"));
      check("/planes ofrece Basic, Premium y los packs (10 €, 20 €, 50 €)", (await page.getByRole("button", { name: "Suscribirme a Basic" }).count()) === 1 && (await page.getByRole("button", { name: "Suscribirme a Premium" }).count()) === 1 && (await page.getByRole("button", { name: /Comprar 50 créditos por 10,00/ }).count()) === 1);
      if (process.env.E2E_SCREENSHOTS) await page.waitForTimeout(500).then(() => page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/planes.png`, fullPage: true }));
      await page.getByTestId("consent-pack").locator("input").check();
      await page.getByRole("button", { name: /Comprar 50 créditos por 10,00/ }).click();
      for (let i = 0; i < 30 && !checkoutUrl; i++) await sleep(300);
      check("el botón del pack abre Stripe Checkout (TEST)", /^https:\/\/checkout\.stripe\.com\/[a-z]+\/pay\/cs_test_/.test(checkoutUrl ?? ""), (checkoutUrl ?? "").slice(0, 40));
      await ctx.close();
    } finally {
      await browser.close();
    }
  } catch (e) {
    console.log("FAIL excepción:", String(e.message).split("\n")[0].slice(0, 200));
    fail++;
  } finally {
    // Limpieza: clientes de Stripe TEST (cancela sus suscripciones) y usuarios de prueba (en cascada).
    for (const c of customers) await stripe("DELETE", `customers/${c}`).catch(() => {});
    if (delivered.length) await admin(`/rest/v1/payment_events?event_ref=in.(${delivered.map(encodeURIComponent).join(",")})`, { method: "DELETE" }).catch(() => {});
    for (const id of users) {
      for (const bucket of ["media", "locked"]) {
        const list = await (await admin(`/storage/v1/object/list/${bucket}`, { method: "POST", body: JSON.stringify({ prefix: id, limit: 1000 }) })).json().catch(() => []);
        const paths = [];
        for (const entry of Array.isArray(list) ? list : []) {
          if (entry.id) paths.push(`${id}/${entry.name}`);
          else for (const s of await (await admin(`/storage/v1/object/list/${bucket}`, { method: "POST", body: JSON.stringify({ prefix: `${id}/${entry.name}`, limit: 1000 }) })).json().catch(() => [])) paths.push(`${id}/${entry.name}/${s.name}`);
        }
        if (paths.length) await admin(`/storage/v1/object/${bucket}`, { method: "DELETE", body: JSON.stringify({ prefixes: paths }) });
      }
      // Los pagos se conservan sin usuario al borrar una cuenta (migración 0018): los de prueba se borran después,
      // cuando el borrado en cascada ya ha eliminado los movimientos que los referencian.
      const payIds = (await (await admin(`/rest/v1/payments?user_id=eq.${id}&select=id`)).json().catch(() => [])).map((x) => x.id);
      await admin(`/auth/v1/admin/users/${id}`, { method: "DELETE" });
      if (payIds.length) await admin(`/rest/v1/payments?id=in.(${payIds.join(",")})`, { method: "DELETE" });
    }
    console.log(`limpieza: ${customers.length} clientes de Stripe TEST y ${users.length} usuarios de prueba eliminados`);
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
