// E2E (SIMULADO) de las ventanas comunes «Fotos», «Vídeos» y «Notas de voz» cuando no hay prestaciones incluidas ni
// créditos suficientes. App real (next build + next start) con Supabase, Venice y Stripe simulados (tests/fakes): sin
// pagos ni llamadas de pago. La compra y el cambio de plan se simulan en el Supabase falso (abono de créditos y plan),
// como harían el webhook o la sincronización de Stripe; la confirmación del pago al volver se responde en el navegador.
// Uso: node tests/e2e/feature-sheet-e2e.js <retrato.webp> [app] [supabase-simulado] [capturas]
const fs = require("fs");
const crypto = require("crypto");
const { chromium, devices } = require("playwright");
const PORTRAIT = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const SHOTS = process.argv[5] ?? null;
const ORIGIN = { Origin: new URL(BASE).origin };
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined)).json();
const portrait = fs.readFileSync(PORTRAIT).toString("base64");
const tz = "Europe/Madrid";
const INTERNAL = /última foto|anima|modelo|referencia|fotograma|generaci[oó]n/i;

async function signup(ctx, email) {
  const api = ctx.request;
  await api.post(`${BASE}/api/verificar-edad`, { headers: ORIGIN, data: { birthdate: "1990-05-01", declareAdult: true, acceptRules: true } });
  await api.post(`${BASE}/api/auth/otp`, { headers: ORIGIN, data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post(`${BASE}/api/auth/verify`, { headers: ORIGIN, data: { email, code, acceptTerms: true } });
  return (await sb("/__state")).users.find((u) => u.email === email).id;
}
const post = (ctx, path, data) => ctx.request.post(BASE + path, { headers: ORIGIN, data, timeout: 60000 }).then((r) => r.json().catch(() => ({})));
const idle = (p) => p.waitForFunction(() => document.querySelector("header")?.dataset.state === "idle", null, { timeout: 60000, polling: 200 });
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
const sheetText = (p) => p.getByTestId("feature-sheet").innerText();
/** Ventana dentro de la pantalla, acciones visibles y de al menos 44 px. */
const geometry = (p) => p.evaluate(() => {
  const s = document.querySelector("[data-sheet]");
  if (!s) return null;
  const r = s.getBoundingClientRect();
  const vh = window.visualViewport?.height ?? innerHeight;
  const acts = [...s.querySelectorAll("button, a")].filter((b) => b.getBoundingClientRect().height > 0).map((b) => b.getBoundingClientRect());
  return { inView: r.top >= -1 && r.bottom <= vh + 1, actions: acts.every((a) => a.bottom <= vh + 1 && a.top >= 0), tap: Math.round(Math.min(...acts.map((a) => a.height))), height: Math.round(r.height), vh };
});
async function sizes(p, views) {
  const bad = [];
  for (const [w, h] of views) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(300);
    const g = await geometry(p);
    if (!g || !g.inView || !g.actions || g.tap < 44) bad.push(`${w}x${h}:${JSON.stringify(g)}`);
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await p.waitForTimeout(200);
  return bad;
}
const typeThenBlur = async (p, text) => {
  await p.locator("textarea").fill(text);
  await p.locator("textarea").blur();
  await p.waitForTimeout(350);
};
const chip = (p, name) => p.locator("[data-chips]").getByRole("button", { name });

(async () => {
  const b = await chromium.launch({ args: ["--deny-permission-prompts"] });
  const errs = [];
  const native = [];
  const reqs = [];
  const watch = (p) => {
    p.on("pageerror", (e) => errs.push(e.message));
    p.on("dialog", (d) => { native.push(d.message()); d.dismiss(); });
    p.on("request", (r) => { if (r.method() === "POST" && /\/api\/chat\/(photo|video)$/.test(r.url())) reqs.push(new URL(r.url()).pathname); });
  };
  const iphone = { ...devices["iPhone 13"], extraHTTPHeaders: ORIGIN };

  // ================= 1. Sin plan de pago, sin créditos, prueba de fotos usada (iPhone 13)
  const ctx = await b.newContext(iphone);
  const uid = await signup(ctx, `fs-free-${Date.now()}@test.local`);
  const lucia = (await sb("/__seed", { user: uid, portrait, name: "Lucía" })).character;
  // 1 visible + 3 difuminadas: la prueba gratuita de fotos queda usada.
  for (let i = 0; i < 4; i++) await post(ctx, "/api/chat/photo", { partnerId: lucia, timeZone: tz, request: "una foto", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: false });
  const p = await ctx.newPage();
  watch(p);
  await p.goto(`${BASE}/chat?p=${lucia}`);
  await p.locator("textarea").waitFor();
  await p.waitForTimeout(800);
  check("conversación normal: ninguna ventana abierta ni aviso de pago al entrar", (await p.locator("[data-sheet]").count()) === 0 && (await p.locator("[data-notice]").count()) === 0);

  await typeThenBlur(p, "en la playa con un vestido rojo");
  await chip(p, /Pedir foto/).click();
  const feat = p.getByTestId("feature-sheet");
  await feat.waitFor({ timeout: 15000 });
  await p.waitForTimeout(400);
  let t = await sheetText(p);
  check("Fotos: título exacto y descripción del beneficio", /^Fotos\b/.test(t) && /Tu pareja puede enviarte fotos personalizadas con la escena que tú elijas/.test(t), t.replace(/\n/g, " / "));
  check("Fotos: coste real (1 crédito por foto), saldo 0 y faltan 1", /Coste\s*1 crédito por foto/.test(t) && /Tu saldo\s*0 créditos/.test(t) && /Te faltan\s*1 crédito/.test(t));
  check("Fotos: dice que la prueba ya se usó y que no se ha cobrado nada", /Has usado las fotos de la prueba gratuita/.test(t) && /No se ha realizado ningún cargo/.test(t));
  check("Fotos: «Comprar créditos» principal → /planes#creditos-h", (await feat.getByRole("link", { name: "Comprar créditos" }).getAttribute("href")) === "/planes#creditos-h");
  check("Fotos: «¿Prefieres tener fotos incluidas…?» + «Ver planes» (Basic y Premium las incluyen)", /¿Prefieres tener fotos incluidas en tu suscripción\?/.test(t) && (await feat.getByRole("link", { name: "Ver planes" }).getAttribute("href")) === "/planes");
  check("Fotos: sin explicaciones técnicas", !INTERNAL.test(t), t.match(INTERNAL)?.[0]);
  check("Fotos: la petición escrita se conserva en el cuadro", (await p.locator("textarea").inputValue()) === "en la playa con un vestido rojo");
  await shot(p, "fotos-iphone13");
  let bad = await sizes(p, [[320, 568], [375, 667], [390, 844], [430, 932], [568, 320]]);
  check("Fotos: completa y pulsable (≥ 44 px) en 320, 375, 390, 430 y horizontal", bad.length === 0, bad.join(" "));
  await p.setViewportSize({ width: 320, height: 568 });
  await p.waitForTimeout(300);
  await shot(p, "fotos-320x568");
  await p.setViewportSize({ width: 390, height: 664 });
  await feat.getByRole("button", { name: "Cerrar" }).click();
  check("Fotos: «Cerrar» la cierra", (await feat.count()) === 0);

  const videosBefore = reqs.filter((r) => r.endsWith("video")).length;
  await chip(p, /Pedir vídeo/).click();
  await feat.waitFor();
  await p.waitForTimeout(400);
  t = await sheetText(p);
  check("Vídeos: título y descripción exactos", /^Vídeos\b/.test(t) && /Tu pareja puede enviarte vídeos personalizados de unos 5 segundos, con la escena que tú elijas/.test(t), t.replace(/\n/g, " / "));
  check("Vídeos: 5 créditos por vídeo, saldo 0 y faltan 5", /Coste\s*5 créditos por vídeo/.test(t) && /Tu saldo\s*0 créditos/.test(t) && /Te faltan\s*5 créditos/.test(t));
  check("Vídeos: sin «solo se anima la última foto» ni detalles internos", !INTERNAL.test(t));
  check("Vídeos: «Ver planes» (Basic 1 y Premium 5 al mes)", /¿Prefieres tener vídeos incluidos en tu suscripción\?/.test(t) && (await feat.getByRole("link", { name: "Ver planes" }).count()) === 1);
  check("Vídeos: no se pide nada al servidor sin saldo", reqs.filter((r) => r.endsWith("video")).length === videosBefore);
  await shot(p, "videos-iphone13");
  bad = await sizes(p, [[320, 568], [390, 844], [844, 390]]);
  check("Vídeos: completa y pulsable en 320, 390 y horizontal", bad.length === 0, bad.join(" "));
  await p.setViewportSize({ width: 390, height: 664 });
  await p.keyboard.press("Escape");
  await p.waitForTimeout(250);
  check("Vídeos: Escape la cierra", (await feat.count()) === 0);

  // --- Notas de voz: aviso breve, cerrable, que no bloquea el chat
  const box = p.locator("textarea");
  const say = async (text) => { await box.fill(text); await p.click("[aria-label=Enviar]"); await idle(p); await p.waitForTimeout(500); };
  await say("Mándame una nota de voz, porfa");
  const hint = p.getByTestId("voice-offer");
  const hb = await hint.boundingBox().catch(() => null);
  check("voz: aviso breve de una línea (≤ 44 px) encima del cuadro", Boolean(hb && hb.height <= 44), JSON.stringify(hb));
  check("voz: el chat sigue utilizable (cuadro editable, la respuesta escrita se ve)", (await box.isEditable()) && (await p.locator("main").innerText()).length > 0);
  await shot(p, "aviso-voz-iphone13");
  await hint.getByRole("button", { name: /Notas de voz/ }).click();
  await feat.waitFor();
  await p.waitForTimeout(300);
  t = await sheetText(p);
  check("Notas de voz: título y descripción exactos", /^Notas de voz\b/.test(t) && /Escucha a tu pareja con notas de voz personalizadas/.test(t), t.replace(/\n/g, " / "));
  check("Notas de voz: 1 crédito por nota, saldo 0, faltan 1 y «Puedes seguir conversando por escrito»", /Coste\s*1 crédito por nota/.test(t) && /Te faltan\s*1 crédito/.test(t) && /Puedes seguir conversando por escrito/.test(t));
  check("Notas de voz: «Comprar créditos» y «Ver planes» (Basic 10 y Premium 30 al mes)", (await feat.getByRole("link", { name: "Comprar créditos" }).count()) === 1 && /¿Prefieres tener notas de voz incluidas en tu suscripción\?/.test(t) && (await feat.getByRole("link", { name: "Ver planes" }).count()) === 1);
  check("Notas de voz: sin aviso de cargo (no se ha intentado cobrar nada)", !/No se ha realizado ningún cargo/.test(t));
  await shot(p, "notas-de-voz-iphone13");
  await p.setViewportSize({ width: 320, height: 568 });
  await p.waitForTimeout(300);
  await shot(p, "notas-de-voz-320x568");
  bad = await sizes(p, [[320, 568], [375, 667], [568, 320]]);
  check("Notas de voz: completa y pulsable en 320, 375 y horizontal", bad.length === 0, bad.join(" "));
  await p.setViewportSize({ width: 390, height: 664 });
  await feat.getByRole("button", { name: "Cerrar" }).click();
  check("cerrar la ventana deja el aviso breve", (await hint.isVisible()) && (await feat.count()) === 0);
  await hint.getByRole("button", { name: "Cerrar el aviso" }).click();
  check("el aviso se cierra con su ✕", (await hint.count()) === 0);
  await say("Mándame otra nota de voz");
  check("cerrado: no reaparece con la siguiente respuesta escrita", (await hint.count()) === 0);
  await p.reload();
  await box.waitFor();
  await say("Y otra nota de voz, porfa");
  check("cerrado: tampoco reaparece al recargar", (await hint.count()) === 0);
  await p.evaluate(() => { const k = "kascai.voiceHint"; const v = JSON.parse(localStorage.getItem(k)); v.at -= 25 * 3600 * 1000; localStorage.setItem(k, JSON.stringify(v)); });
  await say("¿Me mandas una nota de voz?");
  check("pasadas 24 h vuelve a aparecer (una sola vez)", (await hint.count()) === 1);
  await hint.getByRole("button", { name: "Cerrar el aviso" }).click();

  // --- Compra de créditos: la petición se conserva y el saldo se actualiza sin recargar a mano
  await typeThenBlur(p, "en la playa al atardecer");
  await chip(p, /Pedir foto/).click();
  await feat.waitFor();
  await feat.getByRole("link", { name: "Comprar créditos" }).click();
  await p.waitForURL(/\/planes/);
  check("«Comprar créditos» abre la sección de créditos de Planes", /\/planes#creditos-h$/.test(p.url()), p.url());
  const draft = await p.evaluate(() => sessionStorage.getItem("kascai.mediaDraft"));
  check("la petición se guarda mientras se compra (misma pestaña)", /en la playa al atardecer/.test(draft ?? ""));
  // Pago simulado: abono como el webhook de Stripe (TEST) y confirmación al volver (respondida aquí).
  await sb(`/__credits?user=${uid}&n=10`);
  await p.route("**/api/billing/confirm", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ state: "confirmed" }) }));
  await p.goto(`${BASE}/planes?pago=ok&session_id=cs_test_fake_simulado`);
  const backLink = p.getByRole("link", { name: "Volver al chat" });
  await backLink.waitFor({ timeout: 15000 }).catch(() => {});
  check("tras pagar: «Volver al chat» a la misma pareja", (await backLink.getAttribute("href").catch(() => null)) === `/chat?p=${lucia}`);
  await shot(p, "planes-pago-confirmado-volver");
  await backLink.click();
  await box.waitFor();
  await p.waitForTimeout(800);
  check("al volver: la petición está en el cuadro y se borra la copia guardada", (await box.inputValue()) === "en la playa al atardecer" && (await p.evaluate(() => sessionStorage.getItem("kascai.mediaDraft"))) === null);
  await box.blur();
  await p.waitForTimeout(350);
  await chip(p, /Pedir foto/).click();
  const credit = p.getByTestId("credit-sheet");
  await credit.waitFor({ timeout: 15000 });
  t = await credit.innerText();
  check("con créditos comprados: confirmación normal 10 → 9 (no la ventana sin saldo)", /10 → 9 créditos/.test(t) && (await feat.count()) === 0, t.replace(/\n/g, " / "));
  await credit.getByRole("button", { name: "Usar 1 crédito" }).click();
  await idle(p);
  check("foto entregada con el crédito comprado (10 → 9)", (await sb(`/__billing?user=${uid}`)).balance === 9);
  await p.unroute("**/api/billing/confirm");
  await ctx.close();

  // ================= 2. Compra en otra pestaña con la ventana abierta: se actualiza al volver y ofrece «Continuar»
  const ctxC = await b.newContext(iphone);
  const uC = await signup(ctxC, `fs-cont-${Date.now()}@test.local`);
  await sb(`/__plan?user=${uC}&id=basic`);
  await sb(`/__usage?user=${uC}&photo=30`);
  const eva = (await sb("/__seed", { user: uC, portrait, name: "Eva" })).character;
  const pC = await ctxC.newPage();
  watch(pC);
  await pC.goto(`${BASE}/chat?p=${eva}`);
  await pC.locator("textarea").waitFor();
  await pC.waitForTimeout(600);
  await chip(pC, /Pedir foto/).click();
  const fC = pC.getByTestId("feature-sheet");
  await fC.waitFor();
  await pC.waitForTimeout(300);
  t = await fC.innerText();
  check("plan activo sin fotos: dice lo usado (30) y solo ofrece Premium", /Has usado las 30 fotos incluidas en tu plan este mes/.test(t) && (await fC.getByRole("link", { name: "Ver planes" }).count()) === 1);
  await sb(`/__credits?user=${uC}&n=5`);
  await pC.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await pC.waitForFunction(() => /Tu saldo\s*5 créditos/.test(document.querySelector("[data-testid=feature-sheet]")?.textContent ?? ""), null, { timeout: 10000 }).catch(() => {});
  t = await fC.innerText();
  check("al volver a la pestaña: saldo actualizado (5) sin recargar y sin «Te faltan»", /Tu saldo\s*5 créditos/.test(t) && !/Te faltan/.test(t), t.replace(/\n/g, " / "));
  check("con saldo suficiente ofrece «Continuar»", (await fC.getByRole("button", { name: "Continuar" }).count()) === 1);
  await fC.getByRole("button", { name: "Continuar" }).click();
  const cC = pC.getByTestId("credit-sheet");
  await cC.waitFor({ timeout: 15000 });
  check("«Continuar» repite la petición y llega a la confirmación (5 → 4)", /5 → 4 créditos/.test(await cC.innerText()));
  await cC.getByRole("button", { name: "Cancelar" }).click();
  await ctxC.close();

  // ================= 3. Plan con el máximo de prestaciones agotado: sin cambio de plan engañoso
  const ctxP = await b.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, extraHTTPHeaders: ORIGIN });
  const uP = await signup(ctxP, `fs-prem-${Date.now()}@test.local`);
  await sb(`/__plan?user=${uP}&id=premium`);
  await sb(`/__usage?user=${uP}&photo=60&video=5`);
  const sara = (await sb("/__seed", { user: uP, portrait, name: "Sara" })).character;
  const pP = await ctxP.newPage();
  watch(pP);
  await pP.goto(`${BASE}/chat?p=${sara}`);
  await pP.locator("textarea").waitFor();
  await pP.waitForTimeout(600);
  await chip(pP, /Pedir vídeo/).click();
  const fP = pP.getByTestId("feature-sheet");
  await fP.waitFor();
  await pP.waitForTimeout(300);
  t = await fP.innerText();
  check("Premium sin vídeos: lo usado (5) y SIN «Ver planes» (no hay plan con más vídeos)", /Has usado los 5 vídeos incluidos en tu plan este mes/.test(t) && (await fP.getByRole("link", { name: "Ver planes" }).count()) === 0 && !/Prefieres/.test(t), t.replace(/\n/g, " / "));
  check("Premium sin vídeos: «Comprar créditos» sigue disponible", (await fP.getByRole("link", { name: "Comprar créditos" }).count()) === 1);
  await shot(pP, "videos-premium-agotado-375x667");
  await fP.getByRole("button", { name: "Cerrar" }).click();
  await chip(pP, /Pedir foto/).click();
  await fP.waitFor();
  await pP.waitForTimeout(300);
  t = await fP.innerText();
  check("Premium sin fotos: SIN «Ver planes» y con «No se ha realizado ningún cargo»", (await fP.getByRole("link", { name: "Ver planes" }).count()) === 0 && /No se ha realizado ningún cargo/.test(t));
  await ctxP.close();

  // ================= 4. Cambio de plan: Basic sin vídeos → Premium; al volver, el vídeo usa la cuota nueva
  const ctxB = await b.newContext(iphone);
  const uB = await signup(ctxB, `fs-basic-${Date.now()}@test.local`);
  await sb(`/__plan?user=${uB}&id=basic`);
  await sb(`/__usage?user=${uB}&video=1`);
  const ana = (await sb("/__seed", { user: uB, portrait, name: "Ana" })).character;
  const pB = await ctxB.newPage();
  watch(pB);
  await pB.goto(`${BASE}/chat?p=${ana}`);
  await pB.locator("textarea").waitFor();
  await pB.waitForTimeout(600);
  await typeThenBlur(pB, "bailando en la cocina");
  await chip(pB, /Pedir vídeo/).click();
  const fB = pB.getByTestId("feature-sheet");
  await fB.waitFor();
  await pB.waitForTimeout(300);
  t = await fB.innerText();
  check("Basic sin vídeos: «Has usado el vídeo incluido» y «Ver planes»", /Has usado el vídeo incluido en tu plan este mes/.test(t) && (await fB.getByRole("link", { name: "Ver planes" }).count()) === 1, t.replace(/\n/g, " / "));
  await fB.getByRole("link", { name: "Ver planes" }).click();
  await pB.waitForURL(/\/planes$/);
  check("«Ver planes» abre Planes (flujo actual de cambio de plan)", /\/planes$/.test(pB.url()));
  await sb(`/__plan?user=${uB}&id=premium`); // cambio de plan simulado (como la sincronización con Stripe)
  await pB.goBack();
  await pB.locator("textarea").waitFor();
  await pB.waitForTimeout(800);
  check("al volver de Planes: la petición sigue en el cuadro", (await pB.locator("textarea").inputValue()) === "bailando en la cocina");
  const vB = pB.getByTestId("video-sheet");
  // «Atrás» puede restaurar la página tal cual (caché del navegador): la ventana abierta pasa sola a «Pedir vídeo».
  const restored = (await pB.locator("[data-sheet]").count()) > 0;
  console.log(`INFO volver con «Atrás»: ${restored ? "página restaurada con la ventana abierta" : "página recargada"}`);
  if (!restored) {
    await pB.locator("textarea").blur();
    await pB.waitForTimeout(350);
    await chip(pB, /Pedir vídeo/).click();
  }
  await vB.waitFor({ timeout: 10000 });
  await pB.waitForFunction(() => /Incluido en tu plan/.test(document.querySelector("[data-sheet]")?.textContent ?? ""), null, { timeout: 10000 }).catch(() => {});
  t = await vB.innerText();
  check("tras cambiar a Premium: el vídeo usa la cuota del plan sin recargar a mano", /Incluido en tu plan/.test(t) && (await fB.count()) === 0, t.replace(/\n/g, " / "));
  check("diálogo de vídeo: sin textos antiguos de «última foto»", !/última foto que te ha enviado|Solo se animan/.test(t));
  await vB.getByRole("button", { name: "Cancelar" }).click();
  await ctxB.close();

  check("ningún diálogo nativo del navegador", native.length === 0, native.join(" | "));
  check("sin errores de JavaScript", errs.length === 0, errs.join(" | "));
  console.log(`\n${pass} passed, ${fail} failed`);
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
