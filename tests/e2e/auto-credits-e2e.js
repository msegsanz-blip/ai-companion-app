// E2E (SIMULADO) de «Usar mis créditos automáticamente» (0029): fotos, vídeos y notas de voz. App real (next build +
// next start) con Supabase, Venice y Stripe simulados (tests/fakes): sin pagos ni llamadas de pago. La lógica real de
// cobro está probada en PostgreSQL (tests/db/auto-credits.test.sql); aquí se comprueban la ruta, el servidor y la UI.
// Escenarios: usuario nuevo, usuario con el permiso anterior solo de voz, activar/desactivar, cuota del plan agotada,
// créditos insuficientes, fallo de generación, clave repetida, navegador que no confirma y horas de conversación.
// Uso: node tests/e2e/auto-credits-e2e.js <retrato.webp> [app] [supabase-simulado] [capturas]
const fs = require("fs");
const crypto = require("crypto");
const { chromium, devices } = require("playwright");
const PORTRAIT = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const SHOTS = process.argv[5] ?? null;
const ORIGIN = { Origin: new URL(BASE).origin };
const LABEL = "Usar mis créditos automáticamente";
const HELP = "Cuando agotes las prestaciones incluidas en tu plan, podrás seguir utilizando fotos, vídeos y notas de voz con tus créditos, sin confirmar cada uso";
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined)).json();
const portrait = fs.readFileSync(PORTRAIT).toString("base64");
const tz = "Europe/Madrid";

async function signup(ctx, email) {
  const api = ctx.request;
  await api.post(`${BASE}/api/verificar-edad`, { headers: ORIGIN, data: { birthdate: "1990-05-01", declareAdult: true, acceptRules: true } });
  await api.post(`${BASE}/api/auth/otp`, { headers: ORIGIN, data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post(`${BASE}/api/auth/verify`, { headers: ORIGIN, data: { email, code, acceptTerms: true } });
  return (await sb("/__state")).users.find((u) => u.email === email).id;
}
const call = async (ctx, path, data) => { const r = await ctx.request.post(BASE + path, { headers: ORIGIN, data, timeout: 60000 }); return { status: r.status(), body: await r.json().catch(() => ({})) }; };
const summary = async (ctx) => (await ctx.request.get(`${BASE}/api/billing/summary`)).json();
const wallet = async (u) => { const b = await sb(`/__billing?user=${u}`); return `${b.balance}/${b.reserved}`; };
const flags = async (u) => { const b = await sb(`/__billing?user=${u}`); return `${b.mediaAuto === true}/${b.voiceAuto === true}`; };
const photo = (ctx, partnerId, extra = {}) => call(ctx, "/api/chat/photo", { partnerId, timeZone: tz, request: "una foto en la cocina", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: false, ...extra });
const video = (ctx, partnerId, extra = {}) => call(ctx, "/api/chat/video", { partnerId, timeZone: tz, request: "un vídeo saludando", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: false, ...extra });
const idle = (p) => p.waitForFunction(() => document.querySelector("header")?.dataset.state === "idle", null, { timeout: 60000, polling: 200 });
const chip = (p, name) => p.locator("[data-chips]").getByRole("button", { name });
const typeThenBlur = async (p, text) => { await p.locator("textarea").fill(text); await p.locator("textarea").blur(); await p.waitForTimeout(350); };
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const newUser = async (label) => {
    const ctx = await b.newContext({ ...devices["iPhone 13"], extraHTTPHeaders: { ...ORIGIN, "x-forwarded-for": `10.92.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
    const uid = await signup(ctx, `auto-${label}-${Date.now()}@test.local`);
    const pid = (await sb("/__seed", { user: uid, portrait, name: "Lucía" })).character;
    return { ctx, uid, pid };
  };

  // ================= N: usuario nuevo (sin plan): desactivada por defecto; primero la prueba, después confirmar
  const N = await newUser("new");
  await sb(`/__credits?user=${N.uid}&n=10`);
  let s = await summary(N.ctx);
  check("nuevo: autorización general y de voz desactivadas por defecto (servidor y resumen)", s.autoCredits === false && s.voiceAutoCredits === false && (await flags(N.uid)) === "false/false");
  let r = await photo(N.ctx, N.pid);
  check("nuevo: la primera foto es la de la prueba gratuita (sin créditos)", r.status === 200 && (await wallet(N.uid)) === "10/0", `${r.status} ${await wallet(N.uid)}`);
  r = await photo(N.ctx, N.pid);
  check("nuevo, desactivada: la foto pide confirmación con el coste exacto (1 crédito) y no cobra", r.status === 402 && r.body.code === "confirm_credits" && r.body.credits === 1 && (await wallet(N.uid)) === "10/0", JSON.stringify(r.body).slice(0, 160));
  r = await video(N.ctx, N.pid);
  check("nuevo, desactivada: el vídeo pide confirmación con su coste (5 créditos)", r.status === 402 && r.body.code === "confirm_credits" && r.body.credits === 5 && (await wallet(N.uid)) === "10/0");

  // Consentimiento expreso.
  const bad = await call(N.ctx, "/api/account/auto-credits", { enabled: "sí" });
  const anon = await (await b.newContext()).request.post(`${BASE}/api/account/auto-credits`, { headers: ORIGIN, data: { enabled: true } });
  const noOrigin = await fetch(`${BASE}/api/account/auto-credits`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: (await N.ctx.cookies()).map((c) => `${c.name}=${c.value}`).join("; ") }, body: JSON.stringify({ enabled: true }) });
  check("activar: valor no válido 400, sin sesión 401/403, sin Origin 403; nada cambia", bad.status === 400 && [401, 403].includes(anon.status()) && noOrigin.status === 403 && (await flags(N.uid)) === "false/false", `${bad.status} ${anon.status()} ${noOrigin.status}`);
  const legacy = await call(N.ctx, "/api/account/voice-credits", { enabled: true });
  check("la ruta anterior solo de voz ya no concede permisos", legacy.status === 400 && (await flags(N.uid)) === "false/false");
  r = await call(N.ctx, "/api/account/auto-credits", { enabled: true });
  s = await summary(N.ctx);
  check("activada: fotos, vídeos y voz autorizados y guardados en el servidor", r.status === 200 && r.body.enabled === true && r.body.voice === true && s.autoCredits === true && s.voiceAutoCredits === true);

  // Activada: sin confirmación; el navegador no la envía y el servidor decide.
  const key = crypto.randomUUID();
  r = await photo(N.ctx, N.pid, { idempotencyKey: key });
  check("activada: foto con créditos SIN confirmación (el navegador no confirma; lo decide el servidor)", r.status === 200 && (await wallet(N.uid)) === "9/0", `${r.status} ${await wallet(N.uid)}`);
  const again = await photo(N.ctx, N.pid, { idempotencyKey: key });
  check("activada: repetir la misma petición no genera ni cobra dos veces", [200, 409].includes(again.status) && (await wallet(N.uid)) === "9/0" && (await sb(`/__billing?user=${N.uid}`)).holds.filter((h) => h.key === key).length === 1, `${again.status} ${await wallet(N.uid)}`);
  r = await photo(N.ctx, N.pid, { request: "una foto en la cocina [[venice_402]]" });
  const ph = (await sb(`/__billing?user=${N.uid}`)).holds.filter((h) => h.kind === "photo" && h.source === "credits");
  check("fallo de generación de la foto (activada): reserva liberada, saldo intacto", r.status >= 400 && r.status !== 402 && (await wallet(N.uid)) === "9/0" && ph.at(-1)?.status === "released", `${r.status} ${await wallet(N.uid)} ${JSON.stringify(ph.map((h) => h.status))}`);
  r = await video(N.ctx, N.pid, { request: "un vídeo saludando [[queue_fail]]" });
  const relHolds = (await sb(`/__billing?user=${N.uid}`)).holds.filter((h) => h.kind === "video_5s");
  check("fallo de generación del vídeo (activada): se libera la reserva y no se descuenta nada", r.status >= 400 && r.status !== 402 && (await wallet(N.uid)) === "9/0" && relHolds.length === 1 && relHolds[0].status === "released", `${r.status} ${await wallet(N.uid)} ${JSON.stringify(relHolds.map((h) => h.status))}`);
  r = await video(N.ctx, N.pid);
  check("activada: vídeo de 5 créditos reservado sin confirmación", r.status === 200 && (await wallet(N.uid)) === "9/5", `${r.status} ${await wallet(N.uid)}`);
  r = await video(N.ctx, N.pid);
  check("créditos insuficientes (4 disponibles, vídeo de 5): ventana de «Vídeos», sin reserva ni saldo negativo", r.status === 402 && r.body.code === "payment_required" && r.body.reason === "insufficient_credits" && r.body.credits === 5 && (await wallet(N.uid)) === "9/5", JSON.stringify(r.body).slice(0, 160));
  const hour = await call(N.ctx, "/api/chat/hour", { idempotencyKey: crypto.randomUUID() });
  check("horas de conversación: la autorización NO se aplica (sigue pidiendo confirmación, sin cobro)", hour.status === 402 && hour.body.code === "confirm_credits" && (await wallet(N.uid)) === "9/5", JSON.stringify(hour.body).slice(0, 120));
  r = await call(N.ctx, "/api/account/auto-credits", { enabled: false });
  const off = await photo(N.ctx, N.pid);
  check("desactivada en cualquier momento: vuelve a pedir confirmación en fotos (coste exacto)", r.status === 200 && r.body.enabled === false && (await flags(N.uid)) === "false/false" && off.status === 402 && off.body.code === "confirm_credits" && off.body.credits === 1);

  // ================= L: usuario existente con el permiso anterior solo de voz (0022)
  const L = await newUser("legacy");
  await sb(`/__credits?user=${L.uid}&n=10`);
  await sb(`/__voice?user=${L.uid}&auto=1`);
  await photo(L.ctx, L.pid); // prueba gratuita
  s = await summary(L.ctx);
  r = await photo(L.ctx, L.pid);
  check("existente solo voz: se conserva para voz y NO se amplía a fotos (pide confirmación)", s.voiceAutoCredits === true && s.autoCredits === false && r.status === 402 && r.body.code === "confirm_credits" && (await flags(L.uid)) === "false/true");
  r = await video(L.ctx, L.pid);
  check("existente solo voz: el vídeo también pide confirmación", r.status === 402 && r.body.code === "confirm_credits" && (await wallet(L.uid)) === "10/0");
  const pL = await L.ctx.newPage();
  pL.on("pageerror", (e) => errs.push(e.message));
  await pL.goto(`${BASE}/planes`);
  const box = pL.getByTestId("auto-credits");
  await box.waitFor();
  const bt = await box.innerText();
  check("Planes: título y descripción exactos, desactivada, con aviso del permiso solo de voz", bt.includes(LABEL) && bt.includes(HELP) && (await box.getAttribute("data-enabled")) === "0" && (await pL.getByTestId("auto-credits-voice-only").isVisible()), bt.replace(/\n/g, " | "));
  await box.scrollIntoViewIfNeeded();
  await shot(pL, "auto-planes-solo-voz-390");
  await pL.getByTestId("auto-credits-voice-only").getByRole("button", { name: "Retirar" }).click();
  await pL.getByTestId("auto-credits-voice-only").waitFor({ state: "detached" });
  check("Planes: «Retirar» quita el permiso anterior de voz en el servidor", (await flags(L.uid)) === "false/false");
  await pL.getByTestId("auto-credits-toggle").click();
  await pL.waitForFunction(() => document.querySelector("[data-testid=auto-credits]")?.getAttribute("data-enabled") === "1");
  check("Planes: activarla expresamente autoriza los tres", (await flags(L.uid)) === "true/true");
  await shot(pL, "auto-planes-activada-390");
  await pL.reload();
  await box.waitFor();
  check("preferencia guardada entre sesiones (tras recargar sigue activada)", (await box.getAttribute("data-enabled")) === "1");
  check("Cuenta no muestra la opción (solo en Planes y créditos)", await (async () => { await pL.goto(`${BASE}/cuenta`); await pL.getByText("Información legal").first().waitFor(); return (await pL.getByTestId("auto-credits").count()) === 0; })());

  // ================= P: Basic con cuota: primero lo incluido; agotada, créditos sin confirmación (UI)
  const P = await newUser("plan");
  await sb(`/__plan?user=${P.uid}&id=basic`);
  await sb(`/__credits?user=${P.uid}&n=10`);
  await call(P.ctx, "/api/account/auto-credits", { enabled: true });
  r = await photo(P.ctx, P.pid);
  check("con cuota disponible: la foto usa el plan, ningún crédito aunque esté activada", r.status === 200 && (await wallet(P.uid)) === "10/0", `${r.status} ${await wallet(P.uid)}`);
  r = await video(P.ctx, P.pid);
  check("con cuota disponible: el vídeo usa el incluido en Basic", r.status === 200 && (await wallet(P.uid)) === "10/0", `${r.status} ${await wallet(P.uid)}`);
  await sb(`/__usage?user=${P.uid}&photo=30&video=1`);
  const pP = await P.ctx.newPage();
  pP.on("pageerror", (e) => errs.push(e.message));
  await pP.goto(`${BASE}/chat?p=${P.pid}`);
  await pP.locator("textarea").waitFor();
  await idle(pP);
  await typeThenBlur(pP, "saludándome desde la playa");
  await chip(pP, /Pedir vídeo/).click();
  const vs = pP.getByTestId("video-sheet");
  await vs.waitFor();
  await pP.waitForTimeout(400);
  const vt = await vs.innerText();
  check("vídeo con cuota agotada y activada: muestra el coste y «uso automático», botón «Pedir vídeo» (sin «Usar 5 créditos»)", /5 créditos/.test(vt) && /Uso automático de créditos activado/.test(vt) && (await vs.getByRole("button", { name: "Pedir vídeo" }).count()) === 1 && (await vs.getByRole("button", { name: /Usar 5 créditos/ }).count()) === 0, vt.replace(/\n/g, " | "));
  await shot(pP, "auto-video-390");
  await vs.getByRole("button", { name: "Pedir vídeo" }).click();
  await pP.waitForTimeout(1500);
  check("vídeo pedido sin ningún diálogo de confirmación: 5 créditos reservados o ya cobrados al entregarse", (await pP.getByTestId("credit-sheet").count()) === 0 && ["10/5", "5/0"].includes(await wallet(P.uid)), await wallet(P.uid));
  await pP.waitForFunction(() => document.querySelector("main video") !== null, null, { timeout: 30000 }).catch(() => {});
  const beforePhoto = await wallet(P.uid);
  await idle(pP).catch(() => {});
  await typeThenBlur(pP, "en la cocina con una taza de café");
  await chip(pP, /Pedir foto/).click();
  await pP.waitForTimeout(800);
  const photoSheet = await pP.getByTestId("credit-sheet").count();
  await idle(pP).catch(() => {});
  await pP.waitForTimeout(800);
  check("foto con cuota agotada y activada: sin diálogo de gasto, 1 crédito descontado", photoSheet === 0 && (await pP.getByTestId("credit-sheet").count()) === 0 && Number((await wallet(P.uid)).split("/")[0]) === Number(beforePhoto.split("/")[0]) - 1, `${beforePhoto} → ${await wallet(P.uid)}`);

  // Sin créditos suficientes (activada): ventana de «Fotos» con comprar créditos o cambiar de plan.
  await sb(`/__credits?user=${P.uid}&n=${-Number((await wallet(P.uid)).split("/")[0]) + Number((await wallet(P.uid)).split("/")[1])}`);
  await pP.reload();
  await pP.locator("textarea").waitFor();
  await idle(pP);
  await typeThenBlur(pP, "en el sofá leyendo");
  await chip(pP, /Pedir foto/).click();
  const fs1 = pP.getByTestId("feature-sheet");
  await fs1.waitFor({ timeout: 15000 }).catch(() => {});
  const ft = await fs1.innerText().catch(() => "");
  check("activada sin créditos suficientes: ventana «Fotos» con «Comprar créditos» y «Ver planes», sin cargo", /^Fotos/.test(ft) && (await fs1.getByRole("link", { name: "Comprar créditos" }).count()) === 1 && (await fs1.getByRole("link", { name: "Ver planes" }).count()) === 1 && /No se ha realizado ningún cargo/.test(ft), ft.replace(/\n/g, " | "));
  await shot(pP, "auto-sin-creditos-390");

  check("ningún saldo negativo en ningún usuario", (await Promise.all([N, L, P].map((x) => sb(`/__billing?user=${x.uid}`)))).every((x) => x.balance >= 0 && x.reserved >= 0 && x.reserved <= x.balance));
  check("sin errores de JavaScript", errs.length === 0, errs.join(" | "));
  console.log(`\n${pass} passed, ${fail} failed`);
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
