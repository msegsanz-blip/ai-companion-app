// E2E de la fase 4 UX (SIMULADO): créditos, fotos bloqueadas, vídeos y notas de voz con el diálogo propio de Kascai.
// App real (next build + next start) con Supabase y Venice simulados (tests/fakes): sin pagos ni llamadas de pago.
// La lógica real de cobro está probada en PostgreSQL (tests/db); aquí se prueba la interfaz y su contrato con el servidor:
// saldo 0 / 1 / 10, cancelar, doble pulsación, respuesta tardía, error de servidor y de red, cuota del plan y capturas.
// Uso: node tests/e2e/credits-e2e.js <retrato.webp> <nota.mp3> [app] [supabase-simulado] [capturas]
const fs = require("fs");
const crypto = require("crypto");
const { chromium } = require("playwright");
const [PORTRAIT] = [process.argv[2]];
const BASE = process.argv[4] ?? "http://localhost:3100";
const SB = process.argv[5] ?? "http://127.0.0.1:3904";
const SHOTS = process.argv[6] ?? null;
const ORIGIN = { Origin: new URL(BASE).origin };
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined)).json();
const portrait = fs.readFileSync(PORTRAIT).toString("base64");
const tz = "Europe/Madrid";
const VIEWS = { "320x568": [320, 568], "375x667": [375, 667], "390x844": [390, 844], "430x932": [430, 932], "768x1024": [768, 1024], "1440x900": [1440, 900], "568x320": [568, 320], "844x390": [844, 390] };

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
const wallet = async (uid) => { const b = await sb(`/__billing?user=${uid}`); return { balance: b.balance, reserved: b.reserved, unlocks: b.unlocks ?? 0 }; };
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/despues-${name}.png` }); };

/** Geometría del diálogo abierto: dentro de la pantalla, acciones visibles y pulsables. */
const sheetBox = (p) => p.evaluate(() => {
  const s = document.querySelector("[data-sheet]");
  if (!s) return null;
  const r = s.getBoundingClientRect();
  const vh = window.visualViewport?.height ?? innerHeight;
  const acts = [...s.querySelectorAll("button, a")].filter((b) => b.getBoundingClientRect().height > 0 && !/Cerrar/.test(b.getAttribute("aria-label") ?? "")).map((b) => b.getBoundingClientRect());
  const body = s.querySelector(".overflow-y-auto");
  return {
    inView: r.top >= -1 && r.bottom <= vh + 1 && r.left >= -1 && r.right <= innerWidth + 1,
    actionsInView: acts.every((a) => a.bottom <= vh + 1 && a.top >= 0),
    minTap: Math.round(Math.min(...acts.map((a) => a.height))),
    scrollable: body ? body.scrollHeight <= body.clientHeight + 1 || getComputedStyle(body).overflowY === "auto" : true,
    focusInside: s.contains(document.activeElement),
    text: s.innerText,
  };
});

/** Recorre resoluciones con el diálogo abierto, mide y captura. */
async function sweep(p, name, views) {
  const bad = [];
  for (const v of views) {
    const [w, h] = VIEWS[v];
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(350);
    const g = await sheetBox(p);
    if (!g || !g.inView || !g.actionsInView || g.minTap < 44) bad.push(`${v}:${JSON.stringify(g && { inView: g.inView, actions: g.actionsInView, tap: g.minTap })}`);
    await shot(p, `${name}-${v}`);
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await p.waitForTimeout(250);
  return bad;
}

(async () => {
  const b = await chromium.launch({ args: ["--deny-permission-prompts"] });
  const errs = [];
  const native = [];
  const reqs = [];
  const watch = (p) => {
    p.on("pageerror", (e) => errs.push(e.message));
    p.on("dialog", (d) => { native.push(d.message()); d.dismiss(); });
    p.on("request", (r) => {
      if (r.method() !== "POST") return;
      const u = new URL(r.url()).pathname;
      if (/^\/api\/(media\/unlock|chat\/photo|chat\/video)$/.test(u)) reqs.push({ u, body: JSON.parse(r.postData() ?? "{}") });
    });
  };
  const count = (path, pred = () => true) => reqs.filter((r) => r.u === path && pred(r.body)).length;

  // ================= Usuario T: prueba gratuita (sin plan), fotos bloqueadas y vídeo
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, extraHTTPHeaders: ORIGIN });
  const uid = await signup(ctx, `f4t-${Date.now()}@test.local`);
  const lucia = (await sb("/__seed", { user: uid, portrait, name: "Lucía" })).character;
  for (let i = 0; i < 2; i++) await post(ctx, "/api/chat/photo", { partnerId: lucia, timeZone: tz, request: "una foto", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: false });
  const p = await ctx.newPage();
  watch(p);
  await p.goto(`${BASE}/chat?p=${lucia}`);
  await p.locator("textarea").waitFor();
  const unlockBtn = p.locator("main button", { hasText: /^Desbloquear/ });
  await p.waitForFunction(() => [...document.querySelectorAll("main button")].some((x) => /Desbloquear · 1 crédito/.test(x.textContent)), null, { timeout: 15000 }).catch(() => {});
  check("foto bloqueada: el precio se ve ANTES de pulsar (UX-012)", (await unlockBtn.first().innerText()) === "Desbloquear · 1 crédito", await unlockBtn.first().innerText());
  const tapLocked = await unlockBtn.first().evaluate((x) => Math.round(x.getBoundingClientRect().height));
  check("foto bloqueada: botón cómodo (≥ 44 px)", tapLocked >= 44, `${tapLocked}px`);
  for (const v of ["320x568", "390x844", "568x320"]) {
    const [w, h] = VIEWS[v];
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(250);
    await unlockBtn.first().scrollIntoViewIfNeeded();
    await shot(p, `foto-bloqueada-${v}`);
  }
  await p.setViewportSize({ width: 390, height: 844 });

  // --- Saldo 0: desbloquear → ventana común «Fotos» con coste, saldo, lo que falta y «Comprar créditos»; nada se cobra
  await unlockBtn.first().click();
  const credit = p.getByTestId("credit-sheet");
  const feat = p.getByTestId("feature-sheet");
  await feat.waitFor({ timeout: 10000 });
  let g = await sheetBox(p);
  check("saldo 0: ventana «Fotos» con coste, saldo y créditos que faltan (sin window.confirm)", /^Fotos/.test(g.text) && /Coste\s*1 crédito por foto/.test(g.text) && /Tu saldo\s*0 créditos/.test(g.text) && /Te faltan\s*1 crédito/.test(g.text) && /No se ha realizado ningún cargo/.test(g.text), g.text.replace(/\n/g, " / "));
  check("saldo 0: «Comprar créditos» principal y «Ver planes» (hay planes con fotos)", (await feat.getByRole("link", { name: "Comprar créditos" }).getAttribute("href")) === "/planes#creditos-h" && (await feat.getByRole("link", { name: "Ver planes" }).getAttribute("href")) === "/planes" && /¿Prefieres tener fotos incluidas en tu suscripción\?/.test(g.text));
  check("saldo 0: el foco entra en el diálogo", g.focusInside);
  let bad = await sweep(p, "desbloquear-sin-saldo", ["320x568", "390x844", "568x320"]);
  check("saldo 0: diálogo completo y pulsable en 320, 390 y horizontal", bad.length === 0, bad.join(" "));
  await p.keyboard.press("Escape");
  await p.waitForTimeout(300);
  check("Escape cierra el diálogo y el foco vuelve al botón", (await feat.count()) === 0 && (await p.evaluate(() => /Desbloquear/.test(document.activeElement?.textContent ?? ""))));
  check("saldo 0: no se cobra nada y la foto sigue protegida", (await wallet(uid)).balance === 0 && (await p.locator("img[alt='Foto bloqueada']").count()) === 1);

  // --- Teclado abierto (simulado, iOS): escribiendo, se toca «Desbloquear» en la burbuja → el diálogo cabe en lo visible
  const ctxK = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, extraHTTPHeaders: ORIGIN, storageState: await ctx.storageState() });
  await ctxK.addInitScript(() => {
    const vv = new EventTarget();
    Object.assign(vv, { height: innerHeight, width: innerWidth, offsetTop: 0, offsetLeft: 0, pageTop: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { get: () => vv });
    window.__kb = (h, top = 0) => { vv.height = h; vv.offsetTop = top; vv.dispatchEvent(new Event("resize")); vv.dispatchEvent(new Event("scroll")); };
  });
  const pK = await ctxK.newPage();
  watch(pK);
  await pK.goto(`${BASE}/chat?p=${lucia}`);
  await pK.locator("textarea").waitFor();
  await pK.waitForTimeout(800);
  await pK.locator("textarea").fill("una en la playa");
  await pK.evaluate(() => window.__kb(480));
  await pK.waitForTimeout(500);
  await pK.locator("main button", { hasText: /^Desbloquear/ }).first().click();
  const ck = pK.getByTestId("feature-sheet");
  await ck.waitFor({ timeout: 5000 }).catch(() => {});
  await pK.waitForTimeout(400);
  const gk = await sheetBox(pK);
  check("teclado abierto: el diálogo cabe en los 480 px visibles y el foco sale del cuadro", Boolean(gk?.inView && gk.actionsInView && gk.focusInside), JSON.stringify(gk && { inView: gk.inView, actions: gk.actionsInView, focus: gk.focusInside }));
  await shot(pK, "desbloquear-teclado-simulado-390x844");
  await ck.getByRole("button", { name: "Cerrar" }).click().catch(() => {});
  check("teclado: cerrar el diálogo conserva el texto escrito", (await pK.locator("textarea").inputValue()) === "una en la playa");
  await ctxK.close();

  // --- Vídeo sin plan ni créditos: ventana común «Vídeos» (5 créditos), sin pedir nada al servidor
  const chipVideo = () => p.locator("[data-chips]").getByRole("button", { name: /Pedir vídeo/ });
  const videoSheet = p.getByTestId("video-sheet");
  const videosBefore = count("/api/chat/video");
  await chipVideo().click();
  await feat.waitFor();
  await p.waitForTimeout(300);
  g = await sheetBox(p);
  check("vídeo sin saldo: «Vídeos» con beneficio, 5 créditos por vídeo, saldo y faltan", /^Vídeos/.test(g.text) && /vídeos personalizados de unos 5 segundos, con la escena que tú elijas/.test(g.text) && /Coste\s*5 créditos por vídeo/.test(g.text) && /Tu saldo\s*0 créditos/.test(g.text) && /Te faltan\s*5 créditos/.test(g.text), g.text.replace(/\n/g, " / "));
  check("vídeo sin saldo: sin textos de «solo la última foto» ni detalles internos", !/última foto|anima|modelo|referencia/i.test(g.text));
  check("vídeo sin saldo: «Ver planes» (Basic y Premium incluyen vídeos)", (await feat.getByRole("link", { name: "Ver planes" }).count()) === 1 && /¿Prefieres tener vídeos incluidos en tu suscripción\?/.test(g.text));
  bad = await sweep(p, "video-sin-saldo", ["320x568", "390x844", "844x390"]);
  check("vídeo sin saldo: diálogo completo y pulsable en 320, 390 y horizontal", bad.length === 0, bad.join(" "));
  await feat.getByRole("button", { name: "Cerrar" }).click();
  check("vídeo sin saldo: ninguna petición al servidor ni cobro", count("/api/chat/video") === videosBefore && (await wallet(uid)).balance === 0);

  // --- Saldo 10: desde el vídeo → desbloquear la foto → confirmar con saldo 10 → 9
  await sb(`/__credits?user=${uid}&n=10`);
  await chipVideo().click();
  await videoSheet.waitFor();
  check("vídeo sin escena con la última foto bloqueada: lo avisa antes y ofrece desbloquearla", (await p.locator("[data-video-blocked]").count()) === 1);
  await videoSheet.getByRole("button", { name: "Desbloquear foto" }).click();
  await credit.waitFor();
  g = await sheetBox(p);
  check("saldo 10: muestra contenido, coste, saldo y saldo resultante", /Desbloquear esta foto/.test(g.text) && /foto original/.test(g.text) && /Coste\s*1 crédito/.test(g.text) && /10 → 9 créditos/.test(g.text), g.text.replace(/\n/g, " / "));
  check("saldo 10: vista previa difuminada en el diálogo", (await credit.locator("img[alt='Vista previa difuminada']").count()) === 1);
  bad = await sweep(p, "desbloquear-confirmar", ["320x568", "375x667", "390x844", "430x932", "768x1024", "1440x900", "568x320", "844x390"]);
  check("confirmación: completa, sin recortes y botones ≥ 44 px en las 8 resoluciones", bad.length === 0, bad.join(" "));
  await credit.getByRole("button", { name: "Cancelar" }).click();
  await p.waitForTimeout(300);
  check("cancelar: no cobra ni desbloquea", (await wallet(uid)).balance === 10 && count("/api/media/unlock", (x) => x.confirm === true) === 0 && (await p.locator("img[alt='Foto bloqueada']").count()) === 1);
  // Tocar fuera también cierra sin cobrar
  await unlockBtn.first().click();
  await credit.waitFor();
  await p.mouse.click(195, 40);
  await p.waitForTimeout(300);
  check("tocar fuera cierra el diálogo sin cobrar", (await credit.count()) === 0 && (await wallet(uid)).balance === 10);

  // --- Respuesta tardía + error de servidor + error de red + doble pulsación (desbloqueo)
  let mode = "abort";
  await p.route("**/api/media/unlock", async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}");
    if (!body.confirm) return route.continue();
    if (mode === "abort") return route.abort("internetdisconnected");
    if (mode === "500") return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Error interno" }) });
    await new Promise((r) => setTimeout(r, 2000)); // respuesta tardía
    return route.continue();
  });
  await unlockBtn.first().click();
  await credit.waitFor();
  const confirmBtn = credit.getByRole("button", { name: /Usar 1 crédito|Reintentar|Procesando/ });
  await confirmBtn.click();
  await credit.getByRole("alert").waitFor();
  check("error de red: se dice en el diálogo, sin desbloqueo ficticio", /No hay conexión/.test(await credit.getByRole("alert").innerText()) && (await p.locator("img[alt='Foto bloqueada']").count()) === 1 && (await wallet(uid)).balance === 10);
  mode = "500";
  await confirmBtn.click();
  await p.waitForFunction(() => /No se ha cobrado nada/.test(document.querySelector("[data-sheet] [role=alert]")?.textContent ?? ""), null, { timeout: 5000 }).catch(() => {});
  check("error del servidor: «no se ha cobrado nada» y la foto sigue protegida", /No se ha cobrado nada/.test(await credit.getByRole("alert").innerText()) && (await wallet(uid)).balance === 10 && (await p.locator("img[alt='Foto bloqueada']").count()) === 1);
  check("tras un error se ofrece «Reintentar»", (await credit.getByRole("button", { name: "Reintentar" }).count()) === 1);
  await shot(p, "desbloquear-error-390x844");
  mode = "slow";
  const confirmsBefore = count("/api/media/unlock", (x) => x.confirm === true);
  await confirmBtn.dblclick();
  await p.waitForTimeout(400);
  const during = { text: await credit.innerText().catch(() => ""), disabled: await credit.getByRole("button", { name: /Procesando/ }).isDisabled().catch(() => false), bubble: await p.locator("main").innerText() };
  await p.keyboard.press("Escape");
  await p.waitForTimeout(100);
  check("respuesta tardía: «Procesando…» deshabilitado y Escape no lo cierra", during.disabled && /Procesando/.test(during.text) && (await credit.count()) === 1);
  check("respuesta tardía: la burbuja indica «Desbloqueando…»", /Desbloqueando…/.test(during.bubble));
  await shot(p, "desbloquear-procesando-390x844");
  await credit.waitFor({ state: "detached", timeout: 10000 });
  await p.waitForTimeout(400);
  const w1 = await wallet(uid);
  check("doble pulsación: UNA sola petición de cobro y 1 crédito cobrado", count("/api/media/unlock", (x) => x.confirm === true) - confirmsBefore === 1 && w1.balance === 9 && w1.unlocks === 1, JSON.stringify(w1));
  check("el cobro envía el precio mostrado (expectedCredits = 1)", reqs.filter((r) => r.u === "/api/media/unlock" && r.body.confirm).every((r) => r.body.expectedCredits === 1));
  check("tras desbloquear: se ve la foto y no queda ninguna bloqueada", (await p.locator("img[alt='Foto bloqueada']").count()) === 0);
  await p.unroute("**/api/media/unlock");

  // --- Vídeo con saldo 9: coste 5, saldo 9 → 4; doble pulsación = una petición; cobro al entregarse
  await chipVideo().click();
  await videoSheet.waitFor();
  await p.waitForFunction(() => /9 → 4 créditos/.test(document.querySelector("[data-sheet]")?.textContent ?? ""), null, { timeout: 10000 }).catch(() => {});
  g = await sheetBox(p);
  check("vídeo con créditos: coste 5 y saldo 9 → 4 antes de pedir", /Coste\s*5 créditos/.test(g.text) && /9 → 4 créditos/.test(g.text) && /se devuelve la reserva/.test(g.text), g.text.replace(/\n/g, " / "));
  bad = await sweep(p, "video-creditos", ["320x568", "375x667", "390x844", "430x932", "768x1024", "1440x900", "568x320", "844x390"]);
  check("vídeo: diálogo completo y pulsable en las 8 resoluciones", bad.length === 0, bad.join(" "));
  const v0 = count("/api/chat/video");
  await videoSheet.getByRole("button", { name: "Usar 5 créditos" }).dblclick();
  await p.waitForTimeout(500);
  check("vídeo: doble pulsación = UNA petición, con confirmación y precio mostrado", count("/api/chat/video") - v0 === 1 && reqs.filter((r) => r.u === "/api/chat/video").at(-1).body.confirmCredits === true && reqs.filter((r) => r.u === "/api/chat/video").at(-1).body.expectedCredits === 5);
  await idle(p);
  check("vídeo: ningún segundo diálogo (la confirmación previa basta)", (await credit.count()) === 0 && native.length === 0);
  await p.waitForFunction(() => document.querySelector("main video") !== null, null, { timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(800);
  const w2 = await wallet(uid);
  check("vídeo entregado: 5 créditos cobrados una vez (9 → 4)", w2.balance === 4 && w2.reserved === 0, JSON.stringify(w2));

  // --- Foto con saldo 4: el servidor pide confirmación → diálogo 4 → 3; cancelar no genera
  const chipPhoto = () => p.locator("[data-chips]").getByRole("button", { name: /Pedir foto/ });
  const imgs = () => p.locator("main img[alt='Foto']").count();
  const i0 = await imgs();
  await chipPhoto().click();
  await credit.waitFor();
  g = await sheetBox(p);
  check("foto con créditos: diálogo con coste 1 y saldo 4 → 3", /Pedir una foto/.test(g.text) && /4 → 3 créditos/.test(g.text) && /Solo se cobra si se entrega/.test(g.text), g.text.replace(/\n/g, " / "));
  await credit.getByRole("button", { name: "Cancelar" }).click();
  await idle(p);
  check("foto: cancelar no genera ni cobra", (await imgs()) === i0 && (await wallet(uid)).balance === 4);
  // Respuesta tardía al pedir la foto: una sola foto y un solo cobro
  await p.route("**/api/chat/photo", async (route) => { const body = JSON.parse(route.request().postData() ?? "{}"); if (body.confirmCredits) await new Promise((r) => setTimeout(r, 2000)); return route.continue().catch(() => {}); });
  const ph0 = count("/api/chat/photo", (x) => x.confirmCredits === true);
  await chipPhoto().click();
  await credit.waitFor();
  await credit.getByRole("button", { name: "Usar 1 crédito" }).dblclick();
  await p.waitForTimeout(300);
  const busyHeader = await p.evaluate(() => document.querySelector("header")?.dataset.state);
  const chipsDisabled = await chipPhoto().isDisabled();
  await idle(p);
  await p.waitForTimeout(400);
  check("foto (respuesta tardía): mientras llega, el chat está ocupado y no se puede pedir otra", busyHeader === "busy" && chipsDisabled, `${busyHeader} ${chipsDisabled}`);
  check("foto: doble pulsación = una petición y un cobro (4 → 3)", count("/api/chat/photo", (x) => x.confirmCredits === true) - ph0 === 1 && (await imgs()) === i0 + 1 && (await wallet(uid)).balance === 3, `${count("/api/chat/photo", (x) => x.confirmCredits === true) - ph0} ${await imgs()} ${i0} ${JSON.stringify(await wallet(uid))}`);
  await p.unroute("**/api/chat/photo");

  // ================= Usuario P: Premium (cuota de vídeos del plan) y Basic (fotos del plan agotadas)
  const ctxP = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, extraHTTPHeaders: ORIGIN });
  const uP = await signup(ctxP, `f4p-${Date.now()}@test.local`);
  await sb(`/__plan?user=${uP}&id=premium`);
  const sara = (await sb("/__seed", { user: uP, portrait, name: "Sara" })).character;
  await post(ctxP, "/api/chat/photo", { partnerId: sara, timeZone: tz, request: "una foto", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: false });
  const pP = await ctxP.newPage();
  watch(pP);
  await pP.goto(`${BASE}/chat?p=${sara}`);
  await pP.locator("textarea").waitFor();
  await pP.locator("[data-chips]").getByRole("button", { name: /Pedir vídeo/ }).click();
  const vP = pP.getByTestId("video-sheet");
  await vP.waitFor();
  await pP.waitForFunction(() => /Incluido en tu plan/.test(document.querySelector("[data-sheet]")?.textContent ?? ""), null, { timeout: 10000 }).catch(() => {});
  g = await sheetBox(pP);
  check("Premium: el vídeo muestra la cuota del plan (5 de 5)", /te quedan 5 de 5 este mes/.test(g.text) && !/última foto que te ha enviado/.test(g.text), g.text.replace(/\n/g, " / "));
  bad = await sweep(pP, "video-plan", ["320x568", "390x844"]);
  check("Premium: diálogo completo en 320 y 390", bad.length === 0, bad.join(" "));
  const pv0 = count("/api/chat/video");
  await vP.getByRole("button", { name: /^Pedir vídeo$/ }).click();
  await pP.waitForTimeout(500);
  check("Premium: la petición NO autoriza créditos (usa la cuota)", count("/api/chat/video") - pv0 === 1 && reqs.filter((r) => r.u === "/api/chat/video").at(-1).body.confirmCredits === false);
  await idle(pP);
  const bp = await sb(`/__billing?user=${uP}`);
  check("Premium: cuota usada, ningún crédito", bp.used?.video === 1 && bp.balance === 0, JSON.stringify({ used: bp.used, balance: bp.balance }));
  // Cuota agotada + 7 créditos → 5 créditos, 7 → 2
  await sb(`/__usage?user=${uP}&video=5`);
  await sb(`/__credits?user=${uP}&n=7`);
  await pP.locator("[data-chips]").getByRole("button", { name: /Pedir vídeo/ }).click();
  await vP.waitFor();
  await pP.waitForFunction(() => /7 → 2 créditos/.test(document.querySelector("[data-sheet]")?.textContent ?? ""), null, { timeout: 10000 }).catch(() => {});
  check("Premium sin cuota: pasa a créditos (5, saldo 7 → 2)", /7 → 2 créditos/.test(await vP.innerText()));
  await vP.getByRole("button", { name: "Cancelar" }).click();
  // Precio cambiado entre la vista y el cobro: el servidor no cobra y vuelve a preguntar con el precio real
  const r = await post(ctxP, "/api/chat/video", { partnerId: sara, timeZone: tz, request: "saludando", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: true, expectedCredits: 3 });
  check("servidor: un precio mostrado distinto del vigente NO cobra (vuelve a pedir confirmación)", r.code === "confirm_credits" && r.credits === 5 && r.balance === 7 && (await wallet(uP)).reserved === 0, JSON.stringify({ code: r.code, credits: r.credits, balance: r.balance }));

  // Basic con las fotos del plan agotadas y 0 créditos → diálogo sin saldo; con 1 crédito → 1 → 0
  const ctxB = await b.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, extraHTTPHeaders: ORIGIN });
  const uB = await signup(ctxB, `f4b-${Date.now()}@test.local`);
  await sb(`/__plan?user=${uB}&id=basic`);
  await sb(`/__usage?user=${uB}&photo=30`);
  const eva = (await sb("/__seed", { user: uB, portrait, name: "Eva" })).character;
  const pB = await ctxB.newPage();
  watch(pB);
  await pB.goto(`${BASE}/chat?p=${eva}`);
  await pB.locator("textarea").waitFor();
  await pB.locator("textarea").fill("en la playa");
  await pB.locator("textarea").blur();
  await pB.waitForTimeout(300);
  await pB.locator("[data-chips]").getByRole("button", { name: /Pedir foto/ }).click();
  const fB = pB.getByTestId("feature-sheet");
  await fB.waitFor();
  await pB.waitForTimeout(400);
  g = await sheetBox(pB);
  check("Basic sin fotos ni créditos: «Fotos» con lo usado, coste, saldo 0, faltan y solo Premium como mejora", /Has usado las 30 fotos incluidas en tu plan este mes/.test(g.text) && /Coste\s*1 crédito por foto/.test(g.text) && /Te faltan\s*1 crédito/.test(g.text) && (await fB.getByRole("link", { name: "Comprar créditos" }).count()) === 1 && (await fB.getByRole("link", { name: "Ver planes" }).count()) === 1 && /No se ha realizado ningún cargo/.test(g.text), g.text.replace(/\n/g, " / "));
  check("Basic sin fotos: el texto escrito se conserva en el cuadro", (await pB.locator("textarea").inputValue()) === "en la playa");
  await shot(pB, "foto-sin-saldo-320x568");
  await fB.getByRole("button", { name: "Cerrar" }).click();
  const cB = pB.getByTestId("credit-sheet");
  await sb(`/__credits?user=${uB}&n=1`);
  await pB.locator("[data-chips]").getByRole("button", { name: /Pedir foto/ }).click();
  await cB.waitFor();
  await pB.waitForTimeout(400);
  check("saldo 1: diálogo 1 → 0", /1 → 0 créditos/.test(await cB.innerText()));
  await shot(pB, "foto-saldo-1-320x568");
  await cB.getByRole("button", { name: "Usar 1 crédito" }).click();
  await idle(pB);
  check("saldo 1: foto entregada y saldo 0", (await pB.locator("main img[alt='Foto']").count()) === 1 && (await wallet(uB)).balance === 0);

  // ================= Usuario V: notas de voz (sin confirmación por nota)
  const ctxV = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, extraHTTPHeaders: ORIGIN });
  const uV = await signup(ctxV, `f4v-${Date.now()}@test.local`);
  const ana = (await sb("/__seed", { user: uV, portrait, name: "Ana" })).character;
  const pV = await ctxV.newPage();
  watch(pV);
  await pV.goto(`${BASE}/chat?p=${ana}`);
  const box = pV.locator("textarea");
  await box.waitFor();
  const say = async (t) => { await box.fill(t); await pV.click("[aria-label=Enviar]"); await idle(pV); await pV.waitForTimeout(400); };
  await say("Mándame una nota de voz, porfa");
  const offer = pV.locator("[data-notice=voice]");
  const fV = pV.getByTestId("feature-sheet");
  const t0 = await offer.innerText().catch(() => "");
  check("voz con 0 créditos: aviso breve de una línea, sin bloquear el chat", /Notas de voz/.test(t0) && (await offer.boundingBox()).height <= 44 && (await box.isEditable()), t0.replace(/\n/g, " / "));
  await offer.getByRole("button", { name: /Notas de voz/ }).click();
  await fV.waitFor();
  const s0 = await fV.innerText();
  check("voz con 0 créditos: «Notas de voz» con coste, saldo, faltan, «Comprar créditos» y sin activar (UX-019)", /Coste\s*1 crédito por nota/.test(s0) && /Te faltan\s*1 crédito/.test(s0) && /Puedes seguir conversando por escrito/.test(s0) && !/larga/.test(s0) && (await fV.getByRole("link", { name: "Comprar créditos" }).count()) === 1 && (await fV.getByRole("button", { name: /Usar mis créditos|Activar/ }).count()) === 0, s0.replace(/\n/g, " / "));
  for (const v of ["320x568", "390x844"]) { const [w, h] = VIEWS[v]; await pV.setViewportSize({ width: w, height: h }); await pV.waitForTimeout(250); await shot(pV, `voz-sin-saldo-${v}`); }
  await pV.setViewportSize({ width: 390, height: 844 });
  await fV.getByRole("button", { name: "Cerrar" }).click();
  await sb(`/__credits?user=${uV}&n=3`);
  await say("Mándame otra nota de voz");
  await offer.getByRole("button", { name: /Notas de voz/ }).click();
  await fV.waitFor();
  await pV.waitForFunction(() => /Tu saldo\s*3 créditos/.test(document.querySelector("[data-testid=feature-sheet]")?.textContent ?? ""), null, { timeout: 5000 }).catch(() => {});
  const t1 = await fV.innerText().catch(() => "");
  check("voz con créditos sin autorizar: precio, saldo y enlace a «Planes y créditos» (no se activa en el chat)", /1 crédito por nota/.test(t1) && /Tu saldo\s*3 créditos/.test(t1) && !/Te faltan/.test(t1) && /Usar mis créditos automáticamente/.test(t1) && (await fV.getByRole("link", { name: "Activar en Planes y créditos" }).count()) === 1 && (await fV.getByRole("button", { name: /Usar mis créditos|Activar/ }).count()) === 0, t1.replace(/\n/g, " / "));
  await shot(pV, "voz-activar-390x844");
  await fV.getByRole("link", { name: "Activar en Planes y créditos" }).click();
  await pV.waitForURL(/\/planes/);
  const autoBox = pV.getByTestId("auto-credits");
  await autoBox.waitFor();
  check("el enlace lleva a la opción en Planes, desactivada", (await autoBox.getAttribute("data-enabled")) === "0");
  await pV.getByTestId("auto-credits-toggle").click();
  await pV.waitForFunction(() => document.querySelector("[data-testid=auto-credits]")?.getAttribute("data-enabled") === "1");
  await pV.goto(`${BASE}/chat?p=${ana}`);
  await box.waitFor();
  await say("Mándame un audio, porfa");
  const wv = await wallet(uV);
  check("voz autorizada: la nota se cobra sin ninguna confirmación por nota", wv.balance === 2 && (await pV.getByTestId("credit-sheet").count()) === 0 && (await pV.locator("main audio, main [data-voice-note], main button[aria-label*='Reproducir']").count()) >= 1, JSON.stringify(wv));

  check("ningún diálogo nativo del navegador (window.confirm/alert)", native.length === 0, native.join(" | "));
  check("sin errores de JavaScript", errs.length === 0, errs.join(" | "));
  console.log(`\n${pass} passed, ${fail} failed`);
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
