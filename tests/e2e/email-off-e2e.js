// E2E (SIMULADO): con EMAIL_NOTIFICATIONS desactivado no se encola ni se envía ningún correo, y el acceso (código y
// Google), los pagos y la eliminación de cuenta funcionan igual. Supabase, Stripe y Resend SIMULADOS (tests/fakes/).
// App SIN EMAIL_NOTIFICATIONS, con: AUTH_GOOGLE_ENABLED=true AUTH_OTP_RESEND_SECONDS=2 RESEND_API_KEY=re_fake_local
//   RESEND_API_BASE=http://127.0.0.1:3906 APP_BASE_URL=http://localhost:3100 EMAIL_WELCOME_SINCE=<pasado> CRON_SECRET=cron-fake-local
//   STRIPE_SECRET_KEY=sk_test_fake_local STRIPE_API_BASE=http://127.0.0.1:3905 STRIPE_WEBHOOK_SECRET=whsec_fake_local
const { request, chromium, devices } = require("playwright");
const crypto = require("crypto");
const Stripe = require("stripe");
const BASE = process.env.BASE ?? "http://localhost:3100";
const ORIGIN = new URL(BASE).origin;
const SB = "http://127.0.0.1:3904", ST = "http://127.0.0.1:3905", RS = "http://127.0.0.1:3906";
const stripeLib = new Stripe("sk_test_signing-only");
let pass = 0, fail = 0;
const check = (l, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${l}${d ? `  [${String(d).slice(0, 200)}]` : ""}`); };
const getj = async (u, b) => (await fetch(u, { method: b ? "POST" : "GET", headers: { "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined })).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const resendRequests = async () => (await getj(RS + "/__state")).requests;
const outbox = async () => getj(SB + "/__outbox");
async function webhook(event) {
  const payload = JSON.stringify({ object: "event", livemode: false, created: Math.floor(Date.now() / 1000), api_version: "2025-01-01", ...event });
  const header = stripeLib.webhooks.generateTestHeaderString({ payload, secret: "whsec_fake_local" });
  return (await fetch(`${BASE}/api/stripe/webhook`, { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload })).status;
}

(async () => {
  await fetch(`${RS}/__reset`);
  const r0 = await resendRequests();
  // Acceso por código (dos veces) y comprobación de que el OTP sigue igual.
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": "10.87.0.1" } });
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  const email = `off-${Date.now()}@test.local`;
  const o1 = await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const v1 = await api.post("/api/auth/verify", { data: { email, code: (await getj(SB + "/__state")).codes[email], acceptTerms: true } });
  const bad = await api.post("/api/auth/verify", { data: { email, code: "000000", acceptTerms: true } });
  check("OTP: pedir código 200, verificar 200 → /crear, código incorrecto rechazado", o1.status() === 200 && v1.status() === 200 && (await v1.json()).next === "/crear" && bad.status() >= 400);
  const uid = (await getj(SB + "/__state")).users.find((u) => u.email === email).id;
  // Google
  const b = await chromium.launch();
  const gEmail = `off-google-${Date.now()}@test.local`;
  await fetch(`${SB}/__google-email?email=${encodeURIComponent(gEmail)}`);
  const ctx = await b.newContext({ ...devices["Pixel 7"], extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": "10.87.0.2" } });
  await ctx.request.post(BASE + "/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  const p = await ctx.newPage();
  await p.goto(BASE + "/acceder");
  await p.check("input[type=checkbox]");
  await p.click("text=Continuar con Google");
  await p.waitForURL(/\/(parejas|crear)/, { timeout: 15000 });
  check("Google: acceso correcto y redirección a la app", /\/(parejas|crear)/.test(p.url()));
  await b.close();
  // Pagos: alta por webhook, créditos, latido del chat.
  const customer = `cus_fake_${uid.slice(0, 8)}`;
  await getj(`${SB}/__customer?user=${uid}&ref=${customer}`);
  const sub = (await getj(ST + "/__sub", { customer, plan: "basic", daysLeft: 20 })).id;
  const w1 = await webhook({ id: `evt_${crypto.randomUUID().slice(0, 10)}`, type: "customer.subscription.updated", data: { object: { id: sub, object: "subscription" } } });
  const w2 = await webhook({ id: `evt_${crypto.randomUUID().slice(0, 10)}`, type: "checkout.session.completed", data: { object: { id: "cs_off", object: "checkout.session", mode: "payment", payment_status: "paid", customer, payment_intent: "pi_off", amount_total: 2000, currency: "eur", metadata: { kind: "credit_pack", pack_id: "pack_20", user_id: uid } } } });
  await api.post("/api/chat/time", { data: { event: "heartbeat" } });
  const summary = await (await api.get("/api/billing/summary")).json().catch(() => ({}));
  check("pagos: webhooks de alta y de créditos procesados (200)", w1 === 200 && w2 === 200, JSON.stringify(summary).slice(0, 120));
  // Despacho programado: responde «desactivado».
  const d = await (await fetch(`${BASE}/api/email/dispatch`, { headers: { Authorization: "Bearer cron-fake-local" } })).json();
  check("despacho programado con los correos desactivados: {disabled:true}", d.disabled === true, JSON.stringify(d));
  // Eliminación de cuenta.
  const del = await api.post("/api/account/delete", { data: { confirm: "ELIMINAR" } });
  await sleep(2500);
  check("eliminación de cuenta correcta", del.status() === 200);
  check("EMAIL_NOTIFICATIONS desactivado: ninguna llamada a Resend y cola vacía", (await resendRequests()) === r0 && (await outbox()).length === 0, `resend=${(await resendRequests()) - r0} cola=${(await outbox()).length}`);
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
