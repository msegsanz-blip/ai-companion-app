// E2E (SIMULADO) de los correos transaccionales: cola idempotente, despacho tras el evento, reintentos, concurrencia,
// webhook de Resend y los 13 tipos de correo desde sus eventos reales (acceso OTP y Google, prueba agotada, Stripe por
// webhook firmado y por sincronización, bajadas, créditos y eliminación de cuenta).
// Supabase, Stripe y Resend SIMULADOS (tests/fakes/): ningún correo, pago ni llamada real.
// App con: EMAIL_WELCOME_SINCE=<hace 10 días, ISO> EMAIL_SWEEP_MS=0 AUTH_OTP_RESEND_SECONDS=2 AUTH_GOOGLE_ENABLED=true EMAIL_NOTIFICATIONS=on RESEND_API_KEY=re_fake_local RESEND_API_BASE=http://127.0.0.1:3906
//   APP_BASE_URL=http://localhost:3100 RESEND_WEBHOOK_SECRET=<RESEND_WHSEC> CRON_SECRET=cron-fake-local
//   STRIPE_SECRET_KEY=sk_test_fake_local STRIPE_API_BASE=http://127.0.0.1:3905 STRIPE_WEBHOOK_SECRET=whsec_fake_local
// Uso: node tests/e2e/email-e2e.js [dirCapturas]
const { request, chromium, devices } = require("playwright");
const crypto = require("crypto");
const fs = require("fs");
const Stripe = require("stripe");
const OUT = process.argv[2];
const BASE = process.env.BASE ?? "http://localhost:3100";
const SB = "http://127.0.0.1:3904";
const ST = "http://127.0.0.1:3905";
const RS = "http://127.0.0.1:3906";
const WHSEC = "whsec_fake_local";
const CRON = "cron-fake-local";
const RESEND_WHSEC = process.env.RESEND_WHSEC ?? `whsec_${Buffer.from("resend-fake-local-secret").toString("base64")}`;
const ORIGIN = new URL(BASE).origin;
const stripeLib = new Stripe("sk_test_signing-only");
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${String(detail).slice(0, 300)}]` : ""}`); };
const getj = async (url, body) => (await fetch(url, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
const sb = (path, body) => getj(SB + path, body);
const st = (path, body) => getj(ST + path, body);
const rs = (path) => getj(RS + path);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const outbox = async (filter = () => true) => (await sb("/__outbox")).filter(filter);
const sends = async () => (await rs("/__state")).sends;
/** Espera a que un correo de la cola salga del estado pendiente/en proceso (lo despacha after() tras la respuesta). */
async function settled(pred, ms = 8000) {
  const t0 = Date.now();
  for (;;) {
    const rows = await outbox(pred);
    if (rows.length && rows.every((r) => !["pending", "processing"].includes(r.status))) return rows;
    if (Date.now() - t0 > ms) return rows;
    await sleep(150);
  }
}
let cronCalls = 0; // despachos programados (la «tarea cron») lanzados por esta prueba
const dispatch = (auth = `Bearer ${CRON}`) => (auth === `Bearer ${CRON}` && cronCalls++, fetch(`${BASE}/api/email/dispatch`, { headers: auth ? { Authorization: auth } : {} }));
const sentFor = async (key) => (await sends()).filter((s) => s.key === key);
/** Marca de un evento: hora y número de despachos programados en ese momento. */
const mark = () => ({ t: Date.now(), c: cronCalls });
const LAT = [];
/** Primer intento inmediato: Resend recibe el correo < 3 s después de lanzar el evento y sin ningún despacho programado. */
async function immediate(label, row, m) {
  const mail = row && (await sends()).find((x) => x.key === row.dedupe_key);
  const ms = mail ? mail.at - m.t : null;
  LAT.push([label, ms, cronCalls - m.c]);
  check(`inmediato: ${label} (${ms} ms, sin despacho programado)`, mail != null && ms < 3000 && cronCalls === m.c, JSON.stringify({ ms, cron: cronCalls - m.c, status: row?.status }));
  return mail;
}

let n = 0;
async function account(label, { partners = [] } = {}) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.86.0.${++n}` } });
  const email = `mail-${label}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  const v = await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  const at = Date.now();
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  for (const name of partners) await sb(`/__seed?user=${uid}`, { user: uid, name, portrait: "" });
  return { api, uid, email, verify: v.status(), at };
}
/** Acceso por código de una dirección (existente o nueva); devuelve el estado de la verificación. */
async function otpLogin(email, ip) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": ip } });
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const r = await api.post("/api/auth/verify", { data: { email, code: (await sb("/__state")).codes[email], acceptTerms: true } });
  return { api, status: r.status() };
}
async function subscribe(a, plan) {
  const customer = `cus_fake_${a.uid.slice(0, 8)}`;
  await sb(`/__customer?user=${a.uid}&ref=${customer}`);
  const sub = (await st("/__sub", { customer, plan, daysLeft: 20 })).id;
  const sync = await (await a.api.post("/api/billing/sync")).json();
  return { customer, sub, sync };
}
async function webhook(event) {
  const payload = JSON.stringify({ object: "event", livemode: false, created: Math.floor(Date.now() / 1000), api_version: "2025-01-01", ...event });
  const header = stripeLib.webhooks.generateTestHeaderString({ payload, secret: WHSEC });
  const r = await fetch(`${BASE}/api/stripe/webhook`, { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const evt = () => `evt_${crypto.randomUUID().slice(0, 12)}`;
const subUpdated = (sub) => webhook({ id: evt(), type: "customer.subscription.updated", data: { object: { id: sub, object: "subscription" } } });
const kindsOf = async (uid) => (await outbox((r) => r.user_id === uid)).map((r) => r.kind).sort();
const one = async (uid, kind) => (await settled((r) => r.user_id === uid && r.kind === kind))[0];
const mailOf = async (row) => row && (await sends()).find((s) => s.key === row.dedupe_key);

function svixHeaders(body, id = `msg_${crypto.randomUUID().slice(0, 8)}`, ts = Math.floor(Date.now() / 1000)) {
  const key = Buffer.from(RESEND_WHSEC.slice(6), "base64");
  const sig = crypto.createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64");
  return { "Content-Type": "application/json", "svix-id": id, "svix-timestamp": String(ts), "svix-signature": `v1,${sig}` };
}

(async () => {
  await fetch(`${RS}/__reset`);

  /* ---------------------------------------------------------------- Seguridad de los endpoints */
  check("despacho sin autorización → 401; con otra clave → 401", (await dispatch(null)).status === 401 && (await dispatch("Bearer otra")).status === 401);
  check("despacho no acepta POST con destinatario (no es un endpoint de envío)", [403, 404, 405].includes((await fetch(`${BASE}/api/email/dispatch`, { method: "POST", headers: { Authorization: `Bearer ${CRON}`, "Content-Type": "application/json" }, body: JSON.stringify({ to: "x@y.z", subject: "s" }) })).status));
  const rbody = JSON.stringify({ type: "email.delivered", data: { email_id: "nada" } });
  check("webhook de Resend sin firma → 400", (await fetch(`${BASE}/api/email/resend-webhook`, { method: "POST", headers: { "Content-Type": "application/json" }, body: rbody })).status === 400);
  const badSig = svixHeaders(rbody);
  check("webhook de Resend con cuerpo manipulado → 400", (await fetch(`${BASE}/api/email/resend-webhook`, { method: "POST", headers: badSig, body: rbody.replace("delivered", "bounced") })).status === 400);
  check("webhook de Resend con firma caducada → 400", (await fetch(`${BASE}/api/email/resend-webhook`, { method: "POST", headers: svixHeaders(rbody, "msg_old", Math.floor(Date.now() / 1000) - 3600), body: rbody })).status === 400);
  const logo = await fetch(`${BASE}/email/kascai-logo.png`);
  check("logotipo de correo público por HTTP(S) sin sesión (image/png)", logo.status === 200 && (logo.headers.get("content-type") ?? "").includes("image/png"));

  /* ---------------------------------------------------------------- Bienvenida (OTP) + integridad OTP */
  const before = (await rs("/__state")).requests;
  const otpApi = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": "10.86.1.1" } });
  await otpApi.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  const otpEmail = `mail-otp-only-${Date.now()}@test.local`;
  const otpRes = await otpApi.post("/api/auth/otp", { data: { email: otpEmail, acceptTerms: true } });
  await sleep(600);
  check("OTP intacto: pedir el código responde igual y no usa Resend ni la cola", otpRes.status() === 200 && (await sb("/__state")).codes[otpEmail] && (await rs("/__state")).requests === before && (await outbox()).length === 0);

  const cron0 = cronCalls;
  const A = await account("welcome");
  check("acceso por código (OTP) correcto", A.verify === 200);
  const w = await one(A.uid, "welcome");
  const wm = await mailOf(w);
  check("bienvenida inmediata: Resend la recibe en segundos tras el primer acceso verificado, sin ninguna ejecución del despacho programado",
    !!wm && wm.at - A.at < 3000 && cronCalls === cron0, wm && `${wm.at - A.at} ms tras la verificación; despachos programados: ${cronCalls - cron0}`);
  check("bienvenida OTP: encolada una vez y aceptada por Resend", w?.status === "accepted" && !!w.provider_message_id, JSON.stringify(w));
  check("bienvenida: asunto, remitente no-reply@, respuesta info@, destinatario de Supabase Auth, clave de idempotencia", wm?.subject === "Bienvenido a lofyou" && wm.from === "lofyou <no-reply@lofyou.com>" && wm.reply_to === "info@lofyou.com" && wm.to[0] === A.email && wm.key === `welcome:${A.uid}`, JSON.stringify(wm && { s: wm.subject, f: wm.from, r: wm.reply_to, k: wm.key }));
  check("bienvenida: botón «Crear mi pareja» a /crear, logotipo del dominio configurado, versión de texto", wm?.html.includes(`href="${BASE}/crear"`) && wm.html.includes(`src="${BASE}/email/kascai-logo.png"`) && wm.text.includes(`Crear mi pareja: ${BASE}/crear`));
  check("la cola no guarda la dirección ni el contenido del correo", !JSON.stringify(await outbox()).includes(A.email) && !JSON.stringify(await outbox()).includes("<html"));

  await sleep(2200); // espera de reenvío del código (simulador)
  await A.api.post("/api/auth/otp", { data: { email: A.email, acceptTerms: true } });
  const A2 = (await A.api.post("/api/auth/verify", { data: { email: A.email, code: (await sb("/__state")).codes[A.email], acceptTerms: true } })).status();
  await sleep(1200);
  check("segundo acceso del mismo usuario (correcto): sin segunda bienvenida", A2 === 200 && (await outbox((r) => r.kind === "welcome" && r.user_id === A.uid)).length === 1 && (await sentFor(`welcome:${A.uid}`)).length === 1);

  // Cuenta antigua: registrada y verificada antes de activar los correos (EMAIL_WELCOME_SINCE) → su primer acceso
  // posterior no envía bienvenida, ni por código ni con Google.
  const oldEmail = `mail-old-${Date.now()}@test.local`;
  await sb(`/__user?email=${encodeURIComponent(oldEmail)}&days=40`);
  const oldUid = (await sb("/__state")).users.find((u) => u.email === oldEmail).id;
  const OLDV = await otpLogin(oldEmail, "10.86.1.2");
  await sleep(1500);
  check("cuenta anterior a la activación: su acceso no genera bienvenida", OLDV.status === 200 && (await outbox((r) => r.user_id === oldUid)).length === 0);

  // Sin límite de 24 h: cuenta verificada hace 3 días (después de la activación) sin bienvenida todavía → la recibe al entrar.
  const lateEmail = `mail-late-${Date.now()}@test.local`;
  await sb(`/__user?email=${encodeURIComponent(lateEmail)}&days=3`);
  const lateUid = (await sb("/__state")).users.find((u) => u.email === lateEmail).id;
  await otpLogin(lateEmail, "10.86.1.3");
  const lw = await one(lateUid, "welcome");
  check("sin límite de 24 h: cuenta verificada hace 3 días tras la activación recibe su bienvenida", lw?.status === "accepted" && (await sentFor(`welcome:${lateUid}`)).length === 1, JSON.stringify(lw));

  // Si encolar falla en el primer acceso (base de datos caída), el acceso no se ve afectado y el siguiente la encola.
  await sb("/__fail?op=rpc:email_enqueue");
  const FQ = await account("enqueue-down");
  await sleep(1200);
  await sb("/__fail?op=rpc:email_enqueue&on=0");
  check("cola caída en el primer acceso: el acceso funciona igual y no hay bienvenida aún", FQ.verify === 200 && (await outbox((r) => r.user_id === FQ.uid)).length === 0);
  await sleep(2200);
  await FQ.api.post("/api/auth/otp", { data: { email: FQ.email, acceptTerms: true } });
  const FQ2 = { status: (await FQ.api.post("/api/auth/verify", { data: { email: FQ.email, code: (await sb("/__state")).codes[FQ.email], acceptTerms: true } })).status() };
  const fw = await one(FQ.uid, "welcome");
  check("cola caída: el siguiente acceso encola y envía la bienvenida (una sola)", FQ2.status === 200 && fw?.status === "accepted" && (await sentFor(`welcome:${FQ.uid}`)).length === 1, `verificación ${FQ2.status} ${JSON.stringify(fw)}`);

  /* ---------------------------------------------------------------- Bienvenida (Google) */
  const b = await chromium.launch();
  const gEmail = `mail-google-${Date.now()}@test.local`;
  await fetch(`${SB}/__google-email?email=${encodeURIComponent(gEmail)}`);
  const gLogin = async () => {
    const ctx = await b.newContext({ ...devices["Pixel 7"], extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": "10.86.2.1" } });
    const p = await ctx.newPage();
    // Verificación de edad por API con las cookies del contexto (como el resto de E2E).
    await ctx.request.post(BASE + "/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
    await p.goto(BASE + "/acceder");
    await p.check("input[type=checkbox]");
    await p.click("text=Continuar con Google");
    await p.waitForURL(/\/(parejas|crear)/, { timeout: 15000 });
    await ctx.close();
  };
  const gCron = cronCalls;
  await gLogin();
  const gAt = Date.now();
  const gUser = (await sb("/__state")).users.find((u) => u.email === gEmail);
  const gw = await one(gUser?.id, "welcome");
  const gm = await mailOf(gw);
  check("bienvenida Google: enviada una vez al correo verificado de Google", gw?.status === "accepted" && gm?.to[0] === gEmail, JSON.stringify(gw));
  check("bienvenida Google inmediata: sin esperar al despacho programado", !!gm && gm.at - gAt < 3000 && cronCalls === gCron, gm && `${gm.at - gAt} ms`);
  await gLogin();
  await sleep(1200);
  check("segundo acceso con Google: sin segunda bienvenida", (await outbox((r) => r.user_id === gUser.id && r.kind === "welcome")).length === 1 && (await sentFor(`welcome:${gUser.id}`)).length === 1);

  // Accesos simultáneos de una cuenta nueva: 4 con Google (dispositivos distintos) y 1 por código a la vez.
  const cEmail = `mail-simul-${Date.now()}@test.local`;
  await fetch(`${SB}/__google-email?email=${encodeURIComponent(cEmail)}`);
  const capi = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": "10.86.2.9" } });
  await capi.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await capi.post("/api/auth/otp", { data: { email: cEmail, acceptTerms: true } });
  const cCode = (await sb("/__state")).codes[cEmail];
  const sim = await Promise.allSettled([gLogin(), gLogin(), gLogin(), gLogin(), capi.post("/api/auth/verify", { data: { email: cEmail, code: cCode, acceptTerms: true } }).then((r) => r.status())]);
  const cUser = (await sb("/__state")).users.find((u) => u.email === cEmail);
  const cRows = await settled((r) => r.user_id === cUser?.id && r.kind === "welcome", 6000);
  await sleep(1000);
  check("5 accesos simultáneos (4 Google + 1 código) de una cuenta nueva: una sola bienvenida encolada y enviada",
    sim.every((x) => x.status === "fulfilled") && sim[4].value === 200 && cRows.length === 1 && cRows[0].status === "accepted" && (await sentFor(`welcome:${cUser.id}`)).length === 1,
    `${sim.map((x) => x.status)} filas=${cRows.length} envíos=${(await sentFor(`welcome:${cUser?.id}`)).length}`);

  /* ---------------------------------------------------------------- Fin de la prueba gratuita */
  const T = await account("trial");
  await settled((r) => r.user_id === T.uid);
  await sb(`/__time?user=${T.uid}&trial=1000`);
  await T.api.post("/api/chat/time", { data: { event: "heartbeat" } });
  await sleep(800);
  check("con tiempo de prueba restante: sin aviso de fin", !(await kindsOf(T.uid)).includes("trial_ended"));
  await sb(`/__time?user=${T.uid}&trial=1800`);
  const mT = mark();
  await T.api.post("/api/chat/time", { data: { event: "heartbeat" } });
  const te = await one(T.uid, "trial_ended");
  const tm = await immediate("fin de la prueba gratuita", te, mT);
  check("prueba agotada (30 min): aviso enviado con «Ver planes» y precios del catálogo", te?.status === "accepted" && tm?.subject === "Tu prueba gratuita de lofyou ha finalizado" && tm.html.includes(`href="${BASE}/planes"`) && /9,99\s€ al mes/.test(tm.text) && /30 minutos/.test(tm.text), JSON.stringify(te));
  await T.api.post("/api/chat/time", { data: { event: "heartbeat" } });
  await T.api.post("/api/chat/time", { data: { event: "heartbeat" } });
  await sleep(800);
  check("latidos posteriores: un solo aviso de fin de prueba", (await outbox((r) => r.user_id === T.uid && r.kind === "trial_ended")).length === 1 && (await sentFor(`trial_ended:${T.uid}`)).length === 1);
  // Si ya tiene plan cuando toca enviarlo, se descarta.
  const T2 = await account("trial-sub");
  await settled((r) => r.user_id === T2.uid);
  await fetch(`${RS}/__fail?status=500&times=1`);
  await sb(`/__time?user=${T2.uid}&trial=1800`);
  await T2.api.post("/api/chat/time", { data: { event: "heartbeat" } });
  await settled((r) => r.user_id === T2.uid && r.kind === "trial_ended");
  await subscribe(T2, "basic");
  await settled((r) => r.user_id === T2.uid && r.kind === "plan_activated");
  await sb("/__outbox-due");
  await (await dispatch()).json();
  const te2 = (await outbox((r) => r.user_id === T2.uid && r.kind === "trial_ended"))[0];
  check("fin de prueba pendiente de reintento y el usuario se suscribe: se descarta (skipped: has_plan)", te2?.status === "skipped" && te2.last_error === "has_plan", JSON.stringify(te2));

  /* ---------------------------------------------------------------- Basic y Premium */
  const P = await account("basic", { partners: ["Ana", "Bea"] });
  const mP = mark();
  const ps = await subscribe(P, "basic");
  const pa = await one(P.uid, "plan_activated");
  const pm = await immediate("Basic activado (vuelta de Checkout, confirmado con Stripe)", pa, mP);
  check("Basic (sincronización tras Stripe): «Tu plan Basic de lofyou ya está activo», 9,99 €/mes, renovación y prestaciones", pa?.status === "accepted" && pm?.subject === "Tu plan Basic de lofyou ya está activo" && /Precio: 9,99\s€ al mes/.test(pm.text) && pm.text.includes("Próxima renovación:") && pm.text.includes("- Hasta 2 parejas activas") && pm.html.includes(`href="${BASE}/cuenta"`), pm?.text);
  const n0 = (await sends()).length;
  const w1 = await subUpdated(ps.sub);
  const w2 = await subUpdated(ps.sub);
  await (await P.api.post("/api/billing/sync")).json();
  await sleep(1000);
  check("webhooks repetidos y sincronización del mismo estado: ningún correo nuevo", w1.status === 200 && w2.status === 200 && (await sends()).length === n0 && (await outbox((r) => r.user_id === P.uid && r.kind === "plan_activated")).length === 1);
  check("privacidad: ningún correo menciona parejas por su nombre", (await sends()).every((s) => !/\bAna\b|\bBea\b/.test(s.html + s.text)));

  const Q = await account("premium");
  await subscribe(Q, "premium");
  const qm = await mailOf(await one(Q.uid, "plan_activated"));
  check("Premium: «Tu plan Premium de lofyou ya está activo», 19,99 €/mes", qm?.subject === "Tu plan Premium de lofyou ya está activo" && /19,99\s€ al mes/.test(qm.text) && qm.text.includes("Hasta 3 parejas activas"));

  // Alta confirmada SOLO por webhook firmado (sin vuelta del navegador). Mientras Stripe la tiene «incomplete» (pago
  // pendiente) no se anticipa nada; al pasar a «active», el correo sale en segundos.
  for (const plan of ["basic", "premium"]) {
    const W = await account(`wh-${plan}`);
    const wc = `cus_fake_${W.uid.slice(0, 8)}`;
    await sb(`/__customer?user=${W.uid}&ref=${wc}`);
    const wsub = (await st("/__sub", { customer: wc, plan, daysLeft: 30, status: "incomplete" })).id;
    const wi = await webhook({ id: evt(), type: "customer.subscription.created", data: { object: { id: wsub, object: "subscription" } } });
    await sleep(1200);
    check(`${plan}: suscripción «incomplete» (pago pendiente) → ningún correo anticipado`, wi.status === 200 && !(await kindsOf(W.uid)).includes("plan_activated"));
    await st("/__status", { sub: wsub, status: "active" });
    const mW = mark();
    const wr = await webhook({ id: evt(), type: "customer.subscription.updated", data: { object: { id: wsub, object: "subscription" } } });
    const wm = await immediate(`${plan === "basic" ? "Basic" : "Premium"} activado por webhook de Stripe`, await one(W.uid, "plan_activated"), mW);
    check(`${plan}: activación por webhook con el asunto correcto`, wr.status === 200 && wm?.subject === `Tu plan ${plan === "basic" ? "Basic" : "Premium"} de lofyou ya está activo`);
  }

  /* ---------------------------------------------------------------- Mejora */
  await st("/__status", { sub: ps.sub, plan: "premium" });
  const mU = mark();
  await subUpdated(ps.sub);
  const up = await one(P.uid, "plan_upgraded");
  const um = await immediate("mejora Basic → Premium (webhook)", up, mU);
  check("mejora Basic → Premium (webhook): «Tu plan Premium ya está disponible» con el importe de Stripe (prorrateo en la próxima factura)", up?.status === "accepted" && um?.subject === "Tu plan Premium ya está disponible" && /Próximo cobro \(.+\): \d+,\d{2}\s€/.test(um.text) && um.text.includes("parte proporcional"), um?.text);
  await subUpdated(ps.sub);
  await sleep(800);
  check("mejora: webhook repetido sin segundo correo", (await outbox((r) => r.user_id === P.uid && r.kind === "plan_upgraded")).length === 1);

  /* ---------------------------------------------------------------- Bajada programada, anulación y bajada efectiva */
  const dgKey = () => `dg-${crypto.randomUUID().slice(0, 12)}`;
  const mDs = mark();
  let r = await P.api.post("/api/billing/downgrade", { data: { targetPlan: "basic", idempotencyKey: dgKey() } });
  const ds = await one(P.uid, "downgrade_scheduled");
  const dm = await immediate("bajada programada Premium → Basic", ds, mDs);
  check("bajada programada: «Hemos programado tu cambio de plan», fecha y Premium hasta entonces", r.status() === 200 && ds?.status === "accepted" && dm?.subject === "Hemos programado tu cambio de plan" && dm.text.includes("Hasta entonces sigues con Premium") && dm.text.includes("Fecha del cambio:"), dm?.text ?? (await r.text()));
  const mDc = mark();
  r = await P.api.post("/api/billing/downgrade/cancel", { data: {} });
  const dc = await one(P.uid, "downgrade_canceled");
  const dcm = await immediate("anulación del cambio programado", dc, mDc);
  check("anulación de la bajada: «Hemos cancelado tu cambio de plan», mantiene Premium y su renovación", r.status() === 200 && dcm?.subject === "Hemos cancelado tu cambio de plan" && dcm.text.includes("Mantienes tu plan Premium") && dcm.text.includes("Próxima renovación:"));
  await P.api.post("/api/billing/downgrade/cancel", { data: {} });
  await sleep(800);
  check("anular otra vez (sin cambio programado): sin segundo correo", (await outbox((r) => r.user_id === P.uid && r.kind === "downgrade_canceled")).length === 1);

  // Bajada con 3 parejas: conserva 2 elegidas.
  const D = await account("down3", { partners: ["Ana", "Bea", "Cris"] });
  const dsub = await subscribe(D, "premium");
  const ids = (await sb(`/__retention?user=${D.uid}`)).characters.map((c) => c.id);
  r = await D.api.post("/api/billing/downgrade", { data: { targetPlan: "basic", idempotencyKey: dgKey(), keepIds: ids.slice(0, 2), confirmRetire: true } });
  const d3 = await mailOf(await one(D.uid, "downgrade_scheduled"));
  check("bajada con selección: recuerda que conserva las 2 parejas elegidas, sin nombres", r.status() === 200 && d3?.text.includes("Conservarás las 2 parejas que elegiste") && !/Ana|Bea|Cris/.test(d3.text + d3.html));
  await st("/__advance", { sub: dsub.sub });
  const mDe = mark();
  await subUpdated(dsub.sub);
  const de = await one(D.uid, "downgrade_effective");
  const dem = await immediate("bajada efectiva (webhook)", de, mDe);
  check("bajada efectiva (fin de periodo): «Tu cambio al plan Basic se ha completado»", de?.status === "accepted" && dem?.subject === "Tu cambio al plan Basic se ha completado" && dem.text.includes("tu plan es Basic"));

  /* ---------------------------------------------------------------- Cancelación, reactivación y fin */
  const C = await account("cancel");
  const cs = await subscribe(C, "basic");
  await st("/__status", { sub: cs.sub, cancel_at_period_end: true });
  const mCc = mark();
  await subUpdated(cs.sub);
  const cc = await immediate("cancelación (webhook)", await one(C.uid, "subscription_canceled"), mCc);
  check("cancelación: «Hemos confirmado la cancelación…», ventajas hasta la fecha; nunca «ha finalizado»", cc?.subject === "Hemos confirmado la cancelación de tu suscripción" && /sigue activo hasta el \d+ de \w+ de \d{4}/.test(cc.text) && !/ha finalizado/.test(cc.text));
  await st("/__status", { sub: cs.sub, cancel_at_period_end: false });
  const mCr = mark();
  await subUpdated(cs.sub);
  const cr = await immediate("reactivación (webhook)", await one(C.uid, "subscription_reactivated"), mCr);
  check("reactivación: «Tu suscripción de lofyou continúa activa» con la renovación", cr?.subject === "Tu suscripción de lofyou continúa activa" && cr.text.includes("Próxima renovación:"));
  await sb(`/__credits?user=${C.uid}&n=37`);
  await st("/__status", { sub: cs.sub, status: "canceled" });
  const mCe = mark();
  await subUpdated(cs.sub);
  const ce = await immediate("finalización de la suscripción (webhook)", await one(C.uid, "subscription_ended"), mCe);
  check("fin efectivo: «Tu suscripción de lofyou ha finalizado»; conserva parejas y créditos (37); puede volver", ce?.subject === "Tu suscripción de lofyou ha finalizado" && ce.text.includes("conservas tus parejas") && ce.text.includes("37 créditos") && ce.text.includes("volver a suscribirte") && !/se elimin|borra/i.test(ce.text), ce?.text);
  await subUpdated(cs.sub);
  await sleep(800);
  check("fin: webhook repetido sin segundo correo", (await outbox((r) => r.user_id === C.uid && r.kind === "subscription_ended")).length === 1);

  /* ---------------------------------------------------------------- Pago fallido */
  const F = await account("pastdue");
  const fs2 = await subscribe(F, "premium");
  await st("/__status", { sub: fs2.sub, status: "past_due" });
  const mF = mark();
  await webhook({ id: evt(), type: "invoice.payment_failed", data: { object: { id: "in_x", object: "invoice", subscription: fs2.sub, customer: fs2.customer } } });
  await subUpdated(fs2.sub);
  const pf = await one(F.uid, "payment_failed");
  const pfm = await immediate("pago fallido (webhook)", pf, mF);
  check("pago fallido: «No hemos podido procesar tu pago», plan e importe reales, plan aún activo y fecha de reintento", pf?.status === "accepted" && pfm?.subject === "No hemos podido procesar tu pago" && /19,99\s€ de tu plan Premium/.test(pfm.text) && pfm.text.includes("sigue activo") && pfm.text.includes("Volveremos a intentar el cobro el") && pfm.html.includes(">Actualizar método de pago</a>"), pfm?.text);
  check("pago fallido: un solo correo aunque lleguen dos eventos", (await outbox((r) => r.user_id === F.uid && r.kind === "payment_failed")).length === 1);

  /* ---------------------------------------------------------------- Créditos */
  const K = await account("credits");
  const kc = `cus_fake_${K.uid.slice(0, 8)}`;
  await sb(`/__customer?user=${K.uid}&ref=${kc}`);
  const checkout = (pi, pack = "pack_20", amount = 2000, type = "checkout.session.completed", status = "paid") => webhook({ id: evt(), type, data: { object: { id: `cs_${pi}`, object: "checkout.session", mode: "payment", payment_status: status, customer: kc, payment_intent: pi, amount_total: amount, currency: "eur", metadata: { kind: "credit_pack", pack_id: pack, user_id: K.uid } } } });
  // Pago asíncrono todavía sin cobrar: ni créditos ni correo (no se anticipa).
  await checkout("pi_credits_1", "pack_20", 2000, "checkout.session.completed", "unpaid");
  await sleep(1200);
  check("créditos: sesión completada pero sin cobrar (pago asíncrono) → ningún correo", !(await kindsOf(K.uid)).includes("credits_purchased"));
  const mK = mark();
  await checkout("pi_credits_1", "pack_20", 2000, "checkout.session.async_payment_succeeded");
  const kp = await one(K.uid, "credits_purchased");
  const km = await immediate("compra de créditos (cobro confirmado por webhook)", kp, mK);
  check("créditos: tras abonarlos, «Tu compra de créditos está confirmada» con 110 créditos, 20 € y saldo", kp?.status === "accepted" && km?.subject === "Tu compra de créditos está confirmada" && km.text.includes("Paquete: 110 créditos") && /Importe: 20\s€/.test(km.text) && km.text.includes("Saldo disponible: 110 créditos"), km?.text);
  await checkout("pi_credits_1");
  await sleep(800);
  check("créditos: el mismo pago repetido (otro evento) no abona ni avisa dos veces", (await outbox((r) => r.user_id === K.uid && r.kind === "credits_purchased")).length === 1);
  await checkout("pi_credits_bad", "pack_20", 1);
  await sleep(800);
  check("créditos: importe que no coincide con el catálogo → ni abono ni correo", (await outbox((r) => r.user_id === K.uid && r.kind === "credits_purchased")).length === 1);

  /* ---------------------------------------------------------------- Errores de Resend, reintentos y concurrencia */
  await fetch(`${RS}/__fail?status=500&times=1`);
  const R1 = await account("retry");
  const rw = (await settled((r) => r.user_id === R1.uid && r.kind === "welcome", 4000))[0];
  check("Resend 500: el correo queda pendiente con reintento programado (no se pierde ni se repite)", rw?.status === "pending" && rw.attempts === 1 && /^500/.test(rw.last_error ?? "") && new Date(rw.next_attempt_at) > new Date(), JSON.stringify(rw));
  // Reintento automático sin la tarea programada: al cumplirse su hora, la actividad del usuario (latido del chat) barre la cola.
  await sb("/__outbox-due");
  const rCron = cronCalls;
  await R1.api.post("/api/chat/time", { data: { event: "heartbeat" } });
  const rw2 = (await settled((r) => r.id === rw.id && r.attempts >= 2, 5000))[0];
  check("reintento automático con la actividad (sin despacho programado): aceptado, un solo envío real", rw2?.status === "accepted" && rw2.attempts === 2 && (await sentFor(rw.dedupe_key)).length === 1 && cronCalls === rCron, JSON.stringify(rw2));

  await fetch(`${RS}/__fail?status=422&times=1&name=validation_error`);
  const R2 = await account("permanent");
  const pw = (await settled((r) => r.user_id === R2.uid && r.kind === "welcome", 4000))[0];
  await sb("/__outbox-due");
  await dispatch();
  check("Resend 422 (permanente): failed sin reintentos ni bucles", pw?.status === "failed" && (await outbox((r) => r.id === pw.id))[0].attempts === 1 && /^422/.test(pw.last_error ?? ""));

  await fetch(`${RS}/__fail?status=drop&times=1`);
  const R3 = await account("network");
  const nw = (await settled((r) => r.user_id === R3.uid && r.kind === "welcome", 6000))[0];
  check("fallo de red con Resend: reintento programado", nw?.status === "pending" && /network/.test(nw.last_error ?? ""), JSON.stringify(nw));

  // Respuesta perdida: Resend aceptó pero la app no lo supo → el reintento con la misma clave no duplica.
  await sb("/__outbox-due");
  await dispatch();
  const req0 = (await rs("/__state")).requests;
  const nwKey = nw.dedupe_key;
  check("tras el reintento: aceptado y un solo envío", (await outbox((r) => r.id === nw.id))[0].status === "accepted" && (await sentFor(nwKey)).length === 1 && req0 > 0);

  // Concurrencia: varios correos y 6 despachos simultáneos → cada uno se envía exactamente una vez.
  await fetch(`${RS}/__fail?status=500&times=8`);
  const many = [];
  for (let i = 0; i < 4; i++) many.push(await account(`conc${i}`));
  await sleep(2500);
  await fetch(`${RS}/__fail?status=0`);
  await sb("/__outbox-due?expire=1");
  await Promise.all(Array.from({ length: 6 }, () => dispatch()));
  await sleep(500);
  const keys = many.map((a) => `welcome:${a.uid}`);
  const counts = await Promise.all(keys.map(async (k) => (await sentFor(k)).length));
  const states = (await outbox((r) => keys.includes(r.dedupe_key))).map((r) => r.status);
  check("6 despachos simultáneos: cada correo enviado exactamente una vez", counts.every((c) => c === 1) && states.every((s) => s === "accepted"), `${counts} ${states}`);

  /* ---------------------------------------------------------------- Reintentos SIN ninguna actividad del usuario */
  await sleep(16000); // deja terminar los seguimientos de las pruebas anteriores
  const idle = async (uid, ms) => { // ninguna petición a la app: solo se observa la cola y Resend
    const t0 = Date.now(); let row;
    for (;;) { row = (await outbox((r) => r.user_id === uid && r.kind === "welcome"))[0]; if (row?.status === "accepted" || Date.now() - t0 > ms) return row; await sleep(500); }
  };
  await fetch(`${RS}/__fail?status=500&times=1`);
  let zc = cronCalls;
  const Z1 = await account("idle1");
  const z1 = await idle(Z1.uid, 20000);
  check("sin actividad: un 5xx de Resend se reintenta solo a los ~15 s (misma invocación), un solo envío", z1?.status === "accepted" && z1.attempts === 2 && cronCalls === zc && (await sentFor(z1.dedupe_key)).length === 1, JSON.stringify({ st: z1?.status, at: z1?.attempts, cron: cronCalls - zc }));
  // Dos errores seguidos (429 con Retry-After): la invocación reintenta una vez a los 15 s; el segundo reintento
  // (45 s después) le corresponde al planificador de Supabase (0027), que llama al despacho programado.
  await fetch(`${RS}/__fail?status=429&times=2`);
  zc = cronCalls;
  const Z2 = await account("idle2");
  const z2 = await idle(Z2.uid, 25000);
  check("sin actividad: dos 429 seguidos → la invocación reintenta una vez (15 s) y queda pendiente con su espera, sin perderse",
    z2?.status === "pending" && z2.attempts === 2 && new Date(z2.next_attempt_at) > new Date() && cronCalls === zc, JSON.stringify({ st: z2?.status, at: z2?.attempts, next: z2?.next_attempt_at }));
  await dispatch();
  check("despacho programado ANTES de su hora: no adelanta el reintento (respeta la espera)", (await outbox((r) => r.id === z2.id))[0].attempts === 2);
  await sb("/__outbox-due"); // pasan los 45 s
  await dispatch(); // el planificador (única actividad)
  const z2b = (await outbox((r) => r.id === z2.id))[0];
  check("sin actividad: el planificador recupera el pendiente al tercer intento, un solo envío", z2b?.status === "accepted" && z2b.attempts === 3 && (await sentFor(z2.dedupe_key)).length === 1, JSON.stringify(z2b));

  /* ---------------------------------------------------------------- Webhook de Resend: entregado y rebotado */
  const delivered = (await outbox((r) => r.id === pa.id))[0];
  const db1 = JSON.stringify({ type: "email.delivered", created_at: new Date().toISOString(), data: { email_id: delivered.provider_message_id } });
  const wr = await fetch(`${BASE}/api/email/resend-webhook`, { method: "POST", headers: svixHeaders(db1), body: db1 });
  check("webhook de Resend firmado: entregado → delivered", wr.status === 200 && (await outbox((r) => r.id === pa.id))[0].status === "delivered");
  const bounced = (await outbox((r) => r.user_id === Q.uid && r.kind === "plan_activated"))[0];
  const bb = JSON.stringify({ type: "email.bounced", data: { email_id: bounced.provider_message_id } });
  await fetch(`${BASE}/api/email/resend-webhook`, { method: "POST", headers: svixHeaders(bb), body: bb });
  const late = JSON.stringify({ type: "email.delivered", data: { email_id: bounced.provider_message_id } });
  await fetch(`${BASE}/api/email/resend-webhook`, { method: "POST", headers: svixHeaders(late), body: late });
  check("rebote registrado y un «entregado» tardío no lo deshace", (await outbox((r) => r.id === bounced.id))[0].status === "bounced");

  /* ---------------------------------------------------------------- Eliminación de cuenta */
  const X = await account("delete");
  const xs = await subscribe(X, "basic");
  await settled((r) => r.user_id === X.uid);
  const mX = mark();
  const del = await X.api.post("/api/account/delete", { data: { confirm: "ELIMINAR" } });
  // Stripe cancela la suscripción al borrar el cliente: su webhook llega cuando la cuenta ya no existe.
  await subUpdated(xs.sub);
  const xd = (await settled((r) => r.kind === "account_deleted", 6000)).at(-1);
  const xm = (await sends()).find((s) => s.to[0] === X.email && s.subject === "Confirmación de eliminación de tu cuenta de lofyou");
  const xms = xm ? xm.at - mX.t : null;
  LAT.push(["eliminación de cuenta", xms, cronCalls - mX.c]);
  check(`inmediato: eliminación de cuenta (${xms} ms, sin despacho programado)`, xm != null && xms < 3000 && cronCalls === mX.c);
  check("eliminación: confirmación enviada a la dirección de la cuenta ya eliminada", del.status() === 200 && !!xm && xd?.status === "accepted", JSON.stringify({ del: del.status(), xd }));
  check("eliminación: la cola no conserva la dirección ni filas del usuario borrado", !JSON.stringify(await outbox()).includes(X.email) && (await outbox((r) => r.user_id === X.uid)).length === 0);
  check("eliminación: sin aviso de «suscripción finalizada» por la cancelación técnica", !(await sends()).some((s) => s.to[0] === X.email && s.subject === "Tu suscripción de lofyou ha finalizado"));
  check("eliminación: el correo no lleva botones a la cuenta", xm && !xm.html.includes(`${BASE}/cuenta`) && !xm.html.includes(`${BASE}/planes`));

  /* ---------------------------------------------------------------- Enlaces y privacidad de todos los envíos */
  const all = await sends();
  const hrefs = all.flatMap((s) => [...s.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&")));
  check(`enlaces: los ${hrefs.length} enlaces de ${all.length} correos apuntan al dominio configurado`, hrefs.length > 0 && hrefs.every((h) => h.startsWith(BASE)));
  check("todos los correos con versión de texto, logotipo y pie con info@lofyou.com", all.every((s) => s.text && s.html.includes("/email/kascai-logo.png") && s.text.includes("info@lofyou.com")));
  const subjects = [...new Set(all.map((s) => s.subject))];
  check(`cubiertos los 13 tipos (${subjects.length} asuntos distintos; Basic y Premium por separado)`, ["Bienvenido a lofyou", "Tu prueba gratuita de lofyou ha finalizado", "Tu plan Basic de lofyou ya está activo", "Tu plan Premium de lofyou ya está activo", "Tu plan Premium ya está disponible", "Hemos programado tu cambio de plan", "Tu cambio al plan Basic se ha completado", "Hemos cancelado tu cambio de plan", "Hemos confirmado la cancelación de tu suscripción", "Tu suscripción de lofyou continúa activa", "Tu suscripción de lofyou ha finalizado", "No hemos podido procesar tu pago", "Tu compra de créditos está confirmada", "Confirmación de eliminación de tu cuenta de lofyou"].every((x) => subjects.includes(x)), subjects.join(" | "));

  /* ---------------------------------------------------------------- Vistas previas (capturas) */
  if (OUT) {
    fs.mkdirSync(OUT, { recursive: true });
    const byKind = new Map();
    for (const s of all) byKind.set((s.tags.find((t) => t.name === "kind") ?? {}).value, s);
    for (const [k, s] of byKind) fs.writeFileSync(`${OUT}/${k}.html`, s.html);
    const page = await (await b.newContext({ viewport: { width: 600, height: 900 }, deviceScaleFactor: 2 })).newPage();
    for (const [k, s] of byKind) {
      for (const [w, tag] of [[320, "320"], [600, "600"], [1024, "desktop"]]) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.setContent(s.html, { waitUntil: "load" });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
        const img = await page.evaluate(() => { const i = document.querySelector("img"); return i && i.complete && i.naturalWidth > 0 ? i.getBoundingClientRect().width : 0; });
        if (overflow || !img) check(`vista previa ${k} @${tag}: sin desbordamiento y logotipo cargado`, false, `overflow=${overflow} img=${img}`);
        await page.screenshot({ path: `${OUT}/${k}-${tag}.png`, fullPage: true });
      }
    }
    check(`vistas previas: ${byKind.size} tipos × 3 anchos sin desbordamiento y con logotipo`, true);
  }
  await b.close();
  console.log("\nLatencia del primer intento (ms desde el evento; despachos programados durante el evento):");
  for (const [l, ms, c] of LAT) console.log(`  ${String(ms).padStart(6)} ms  cron=${c}  ${l}`);
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
