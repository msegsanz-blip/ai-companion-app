// E2E (SIMULADO): con EMAIL_ALLOWLIST solo se envía a las direcciones y dominios autorizados. El resto de correos se
// encola y queda «skipped: not_allowlisted» sin ninguna llamada a Resend, tampoco al reintentar. Supabase, Stripe y
// Resend SIMULADOS (tests/fakes/). App con EMAIL_NOTIFICATIONS=on y, además de lo de email-e2e:
//   EMAIL_ALLOWLIST=permitido@test.local,@kascai-pruebas.test
// MODE=preview-sin-lista: app con VERCEL_ENV=preview y SIN EMAIL_ALLOWLIST → no se envía a nadie.
const { request } = require("playwright");
const crypto = require("crypto");
const Stripe = require("stripe");
const BASE = process.env.BASE ?? "http://localhost:3100";
const ORIGIN = new URL(BASE).origin;
const SB = "http://127.0.0.1:3904", ST = "http://127.0.0.1:3905", RS = "http://127.0.0.1:3906";
const NOLIST = process.env.MODE === "preview-sin-lista";
const ALLOW = NOLIST ? [] : ["permitido@test.local"], ALLOW_DOMAIN = NOLIST ? "@\u0000" : "@kascai-pruebas.test";
const stripeLib = new Stripe("sk_test_signing-only");
let pass = 0, fail = 0;
const check = (l, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${l}${d ? `  [${String(d).slice(0, 240)}]` : ""}`); };
const getj = async (u, b) => (await fetch(u, { method: b ? "POST" : "GET", headers: { "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined })).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sends = async () => (await getj(RS + "/__state")).sends;
const outbox = async (uid) => getj(`${SB}/__outbox${uid ? `?user=${uid}` : ""}`);
const allowed = (to) => { const e = String(to).trim().toLowerCase(); return ALLOW.includes(e) || e.endsWith(ALLOW_DOMAIN); };
const settle = async (uid, n = 1) => { for (let i = 0; i < 40; i++) { const rows = await outbox(uid); if (rows.length >= n && rows.every((r) => !["pending", "processing"].includes(r.status))) return rows; await sleep(150); } return outbox(uid); };
async function webhook(event) {
  const payload = JSON.stringify({ object: "event", livemode: false, created: Math.floor(Date.now() / 1000), api_version: "2025-01-01", ...event });
  const header = stripeLib.webhooks.generateTestHeaderString({ payload, secret: "whsec_fake_local" });
  return (await fetch(`${BASE}/api/stripe/webhook`, { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload })).status;
}
let ip = 10;
async function signup(email) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.88.0.${ip++}` } });
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  const o = await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await getj(SB + "/__state")).codes[email.toLowerCase()] ?? (await getj(SB + "/__state")).codes[email];
  const v = await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  const uid = (await getj(SB + "/__state")).users.find((u) => u.email === email.toLowerCase())?.id;
  return { api, uid, ok: o.status() === 200 && v.status() === 200 };
}

(async () => {
  await fetch(`${RS}/__reset`);
  const t = Date.now();
  // 1) Bienvenida: autorizada (exacta, con mayúsculas y por dominio) frente a no autorizadas y parecidas.
  const cases = [
    { email: "permitido@test.local", expect: NOLIST ? "skipped" : "sent" },
    { email: `usuario-${t}@kascai-pruebas.test`, expect: NOLIST ? "skipped" : "sent" },
    { email: `ajeno-${t}@test.local`, expect: "skipped" },
    { email: "xpermitido@test.local", expect: "skipped" }, // xpermitido@test.local
    { email: `a-${t}@sub.kascai-pruebas.test`, expect: "skipped" }, // subdominio: no es el dominio autorizado
    { email: `a-${t}@evilkascai-pruebas.test`, expect: "skipped" }, // sufijo engañoso
    { email: `a-${t}@kascai-pruebas.test.evil.com`, expect: "skipped" },
  ];
  const users = [];
  for (const c of cases) {
    const u = await signup(c.email);
    const rows = await settle(u.uid);
    const w = rows.find((r) => r.kind === "welcome");
    const got = w?.status === "accepted" || w?.status === "delivered" ? "sent" : w?.status === "skipped" && w?.last_error === "not_allowlisted" ? "skipped" : w?.status ?? "none";
    check(`bienvenida ${c.email}: ${c.expect}`, u.ok && got === c.expect, `estado=${w?.status} error=${w?.last_error}`);
    users.push({ ...c, ...u });
  }
  const s1 = await sends();
  check(`Resend solo recibió las ${NOLIST ? 0 : 2} bienvenidas autorizadas`, s1.length === (NOLIST ? 0 : 2) && s1.every((s) => [s.to].flat().every(allowed)), JSON.stringify(s1.map((s) => s.to)));

  // 2) Otro tipo de correo (compra de créditos por webhook de Stripe TEST simulado) a un usuario no autorizado.
  const outsider = users.find((u) => u.email.startsWith("ajeno-"));
  const insider = users.find((u) => u.email === "permitido@test.local");
  for (const [u, label] of [[outsider, "no autorizado"], [insider, "autorizado"]]) {
    const customer = `cus_fake_${u.uid.slice(0, 8)}`;
    await getj(`${SB}/__customer?user=${u.uid}&ref=${customer}`);
    const st = await webhook({ id: `evt_${crypto.randomUUID().slice(0, 10)}`, type: "checkout.session.completed", data: { object: { id: `cs_${crypto.randomUUID().slice(0, 8)}`, object: "checkout.session", mode: "payment", payment_status: "paid", customer, payment_intent: `pi_${crypto.randomUUID().slice(0, 8)}`, amount_total: 2000, currency: "eur", metadata: { kind: "credit_pack", pack_id: "pack_20", user_id: u.uid } } } });
    const rows = await settle(u.uid, 2);
    const c = rows.find((r) => r.kind === "credits_purchased");
    const want = label === "autorizado" && !NOLIST ? ["accepted", "delivered"].includes(c?.status) : c?.status === "skipped" && c?.last_error === "not_allowlisted";
    check(`créditos (${label}): webhook 200 y correo ${label === "autorizado" && !NOLIST ? "enviado" : "omitido"}`, st === 200 && want, `estado=${c?.status} error=${c?.last_error}`);
  }

  // 3) Reintentos: el planificador y el barrido no vuelven a intentar los omitidos.
  await fetch(`${SB}/__outbox-due`);
  const d1 = await (await fetch(`${BASE}/api/email/dispatch`, { headers: { Authorization: "Bearer cron-fake-local" } })).json();
  await outsider.api.post("/api/chat/time", { data: { event: "heartbeat" } });
  await sleep(800);
  const all = await outbox();
  const mine = all.filter((r) => users.some((u) => u.uid === r.user_id));
  check("despacho programado y barrido: los omitidos siguen omitidos y sin reclamar", mine.filter((r) => r.status === "skipped").every((r) => r.last_error === "not_allowlisted" && r.attempts <= 1), JSON.stringify(d1));

  // 4) Invariante final: ninguna llamada a Resend fuera de la lista.
  const s2 = await sends();
  const outside = s2.filter((s) => ![s.to].flat().every(allowed));
  check("ningún correo enviado a direcciones fuera de EMAIL_ALLOWLIST", outside.length === 0 && s2.length === (NOLIST ? 0 : 3), `envíos=${s2.length} fuera=${JSON.stringify(outside.map((s) => s.to))}`);
  check("remitente y respuesta en todos los envíos", s2.every((s) => s.from === "lofyou <no-reply@lofyou.com>" && [s.reply_to].flat()[0] === "info@lofyou.com"), JSON.stringify(s2.map((s) => [s.from, s.reply_to])));
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
