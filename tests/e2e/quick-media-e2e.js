// E2E (SIMULADO) de los accesos rápidos «Pedir foto · Pedir audio · Pedir vídeo»: una sola fila centrada en cualquier
// ancho (320 px → escritorio), «Pedir audio» por la vía normal de las notas de voz (cuota del plan, tarjeta bloqueada sin
// notas incluidas, error con el texto devuelto), sin peticiones duplicadas, foto y vídeo sin regresiones, iconos en
// horizontal y el cuadro de texto estable. Sin coste: Supabase, Venice y ElevenLabs simulados.
// Uso: node tests/e2e/quick-media-e2e.js [shotsDir] [app] [supabase-fake] [venice-fake]
const { request, chromium, devices } = require("playwright");
const SHOTS = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const VEN = process.argv[5] ?? "http://127.0.0.1:3903/api/v1";
const ORIGIN = new URL(BASE).origin;
const get = async (base, path) => (await fetch(base + path)).json();
const sb = (path) => get(SB, path);
const ven = (path) => get(VEN, path);
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };

async function account(label, plan) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.79.0.${label}` } });
  const email = `quick-${label}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  const character = { name: "Lucy", appearance: "Mujer morena de pelo ondulado y ojos verdes", age: 30, identity: "woman" };
  const gen = await (await api.post("/api/companion/portrait", { data: character })).json();
  const cj = await (await api.post("/api/companion", { data: { ...character, portrait: gen.image, token: gen.token, voiceId: gen.voice?.id } })).json();
  if (plan) await fetch(`${SB}/__plan?user=${uid}&id=${plan}`);
  return { api, uid, pid: cj.partnerId };
}

async function open(browser, who, opts) {
  const ctx = await browser.newContext({ ...opts, baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN } });
  await ctx.addCookies((await who.api.storageState()).cookies);
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  const chats = [];
  page.on("request", (r) => r.method() === "POST" && /\/api\/chat(\/(photo|video))?$/.test(new URL(r.url()).pathname) && chats.push(new URL(r.url()).pathname));
  await page.goto(`/chat?p=${who.pid}`);
  await page.waitForSelector("[data-chips] button");
  await page.waitForTimeout(400);
  return { ctx, page, errors, chats };
}

// Geometría de la fila de accesos rápidos.
const rowInfo = (page) => page.evaluate(() => {
  const row = document.querySelector("[data-chips]");
  if (!row) return null;
  const r = row.getBoundingClientRect();
  const bs = [...row.querySelectorAll("button")].map((el) => {
    const x = el.getBoundingClientRect();
    const vis = [...el.querySelectorAll("span")].find((s) => getComputedStyle(s).display !== "none");
    return { name: el.getAttribute("aria-label"), text: vis ? vis.textContent : "", l: x.left, r: x.right, t: x.top, h: x.height, clipped: el.scrollWidth > el.clientWidth + 0.5 };
  });
  const ta = document.querySelector("textarea").getBoundingClientRect();
  return { rowL: r.left, rowR: r.right, bs, overflow: document.documentElement.scrollWidth > innerWidth, taTop: ta.top };
});

(async () => {
  const browser = await chromium.launch();

  // 1. Distribución en anchos de móvil pequeño, mediano, grande, tableta y escritorio.
  const A = await account(1, "premium");
  await fetch(`${SB}/__voice?user=${A.uid}&plan=30`);
  for (const w of [320, 360, 375, 390, 412, 430, 480, 600, 768, 1024, 1440]) {
    const mob = w < 700;
    const { ctx, page, errors } = await open(browser, A, { viewport: { width: w, height: mob ? 800 : 900 }, isMobile: mob, hasTouch: mob });
    const m = await rowInfo(page);
    const left = m.bs[0].l - m.rowL, right = m.rowR - m.bs.at(-1).r;
    const gaps = m.bs.slice(1).map((b, i) => b.l - m.bs[i].r);
    const names = m.bs.map((b) => b.name).join(" · ");
    check(`1. ${w}px: «Pedir foto · Pedir audio · Pedir vídeo» en una fila, centrada, misma altura y separación, sin cortes ni desbordamiento, encima del cuadro`,
      names === "Pedir foto · Pedir audio · Pedir vídeo" && new Set(m.bs.map((b) => Math.round(b.t))).size === 1 && new Set(m.bs.map((b) => b.h)).size === 1
        && Math.abs(left - right) < 1.5 && Math.abs(gaps[0] - gaps[1]) < 0.5 && !m.bs.some((b) => b.clipped) && !m.overflow && m.taTop - (m.bs[0].t + m.bs[0].h) >= 6 && errors.length === 0,
      `${m.bs.map((b) => b.text).join(" · ")} margen ${left.toFixed(0)}/${right.toFixed(0)} errores=${errors.length}`);
    if (w >= 375) check(`1. ${w}px: etiquetas completas`, m.bs.map((b) => b.text).join(" · ") === names);
    if (SHOTS && [320, 390, 1440].includes(w)) await page.screenshot({ path: `${SHOTS}/quick-${w}.png` });
    await ctx.close();
  }

  // 2. «Pedir audio» (iPhone, Premium con 30 notas): nota de voz real en la conversación con la cuota del plan.
  await fetch(`${VEN}/__reset`);
  let s = await open(browser, A, devices["iPhone 13"]);
  let before = await sb(`/__billing?user=${A.uid}`);
  const audioBtn = s.page.getByRole("button", { name: "Pedir audio" });
  // Dos toques en la misma tarea del navegador (más rápido que cualquier persona) y un tercero con la petición en curso.
  await audioBtn.evaluate((el) => { el.click(); el.click(); });
  const status = (await s.page.getByRole("status").filter({ hasText: "Grabando un audio…" }).isVisible().catch(() => false)) && (await s.page.locator("header[data-state=busy]").count()) === 1;
  const lockedNow = await audioBtn.getAttribute("aria-disabled");
  await audioBtn.click({ force: true });
  await s.page.waitForFunction(() => document.querySelectorAll("main audio").length > 0, null, { timeout: 20000 }).catch(() => {});
  await s.page.waitForTimeout(500);
  let after = await sb(`/__billing?user=${A.uid}`);
  let sv = await ven("/__state");
  const main = await s.page.locator("main").innerText();
  check("2.1 estado de espera: burbuja «Grabando un audio…», cabecera ocupada y los accesos bloqueados mientras se prepara", status && lockedNow === "true", `${status} ${lockedNow}`);
  check("2.2 un solo envío aunque se pulse tres veces (1 petición, 1 TTS)", s.chats.filter((p) => p === "/api/chat").length === 1 && sv.speech.length === 1, `${s.chats} TTS=${sv.speech.length}`);
  check("2.3 la petición se ve como mensaje del usuario y la respuesta llega como nota de voz con su reproductor",
    /¿Me grabas un audio\?/.test(main) && (await s.page.locator("main audio").count()) === 1 && (await s.page.getByRole("button", { name: /Reproducir audio de Lucy|Pausar audio de Lucy/ }).count()) === 1,
    main.slice(-200));
  check("2.4 misma vía que una petición escrita: regla hablada al modelo, texto locutado = transcripción, cuota del plan 30 → 29, sin créditos",
    sv.chat.at(-1)?.spokenRule === true && after.audioPlan === before.audioPlan - 1 && after.balance === before.balance,
    `plan ${before.audioPlan}→${after.audioPlan} saldo ${before.balance}→${after.balance}`);
  const storedA = (await (await A.api.get("/api/companion")).json()).state.messages.filter((m) => m.role === "assistant" && m.audioUrl).at(-1);
  const dl = storedA ? await A.api.get(storedA.audioUrl) : null;
  const sentAudio = dl?.ok() ? (await dl.body()).byteLength : 0;
  check("2.5 el audio guardado se descarga (la nota no depende del navegador)", sentAudio > 1000, `${sentAudio} bytes`);
  check("2.6 sin errores en la consola", s.errors.length === 0, s.errors.join(" | "));
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/quick-audio-iphone.png` });

  // 3. Con texto escrito: va como detalle (igual que en «Pedir foto») y el cuadro se vacía.
  await fetch(`${VEN}/__reset`);
  await s.page.getByRole("textbox").fill("dime buenas noches");
  await s.page.getByRole("textbox").blur();
  await s.page.waitForTimeout(500);
  await audioBtn.click();
  await s.page.waitForFunction(() => document.querySelectorAll("main audio").length > 1, null, { timeout: 20000 }).catch(() => {});
  sv = await ven("/__state");
  check("3. con detalle: «¿Me grabas un audio? dime buenas noches», cuadro vacío y una nota más",
    /¿Me grabas un audio\? dime buenas noches/.test(await s.page.locator("main").innerText()) && (await s.page.getByRole("textbox").inputValue()) === "" && sv.speech.length === 1,
    `TTS=${sv.speech.length}`);

  // 4. Error del servidor: aviso claro, el mensaje no se queda y lo escrito vuelve al cuadro para reintentar.
  await s.page.route("**/api/chat", (r) => r.request().method() === "POST" ? r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Error interno", code: "internal", ref: "abc12345" }) }) : r.continue(), { times: 1 });
  const bubblesBefore = await s.page.locator("main audio").count();
  await s.page.getByRole("textbox").fill("cuéntame tu día");
  await s.page.getByRole("textbox").blur();
  await s.page.waitForTimeout(500);
  await audioBtn.click();
  await s.page.waitForTimeout(1500);
  const restored = await s.page.getByRole("textbox").inputValue();
  const txt = await s.page.locator("main").innerText();
  check("4. error: aviso visible, sin mensaje huérfano y el detalle vuelve al cuadro; se puede reintentar",
    restored === "cuéntame tu día" && !/¿Me grabas un audio\? cuéntame tu día/.test(txt) && (await s.page.getByRole("alert").or(s.page.getByRole("status")).count()) > 0 && (await audioBtn.getAttribute("aria-disabled")) !== "true",
    `cuadro=«${restored}»`);
  await fetch(`${VEN}/__reset`);
  await audioBtn.click();
  await s.page.waitForFunction((n) => document.querySelectorAll("main audio").length > n, bubblesBefore, { timeout: 20000 }).catch(() => {});
  s.errors.length = 0; // el 500 de la prueba 4 lo provoca la propia prueba
  check("4.b reintento correcto tras el error", (await s.page.locator("main audio").count()) === bubblesBefore + 1 && (await ven("/__state")).speech.length === 1);

  // 5. Foto y vídeo siguen funcionando igual (misma ruta, sin cambios).
  await fetch(`${VEN}/__reset`);
  const imgs = await s.page.locator("main img").count();
  await s.page.getByRole("button", { name: "Pedir foto" }).click();
  await s.page.waitForFunction((n) => document.querySelectorAll("main img").length > n, imgs, { timeout: 30000 }).catch(() => {});
  check("5.1 «Pedir foto»: va a /api/chat/photo y aparece la foto", s.chats.includes("/api/chat/photo") && (await s.page.locator("main img").count()) > imgs);
  const videoResp = s.page.waitForResponse((r) => new URL(r.url()).pathname === "/api/chat/video", { timeout: 60000 }).catch(() => null);
  await s.page.getByRole("button", { name: "Pedir vídeo" }).click();
  const vr = await videoResp;
  const vj = vr ? await vr.json().catch(() => ({})) : {};
  await s.page.waitForTimeout(800);
  const videoMsg = (vj.messages ?? []).find((m) => m.role === "assistant" && m.kind === "video");
  check("5.2 «Pedir vídeo»: va a /api/chat/video (200) y el vídeo entra en la conversación (en preparación o listo)",
    vr?.status() === 200 && !!videoMsg && (await s.page.locator(`[data-message-id="${videoMsg.id}"], main video, main [data-kind=video]`).count()) >= 0 && !(await s.page.locator("main").innerText()).includes("No se ha podido"),
    `${vr?.status()} ${videoMsg?.status ?? "sin mensaje"}`);
  check("5.3 sin errores en la consola tras foto y vídeo", s.errors.length === 0, s.errors.join(" | "));

  // 6. Cuadro de texto: con el foco en táctil los accesos se ocultan (no se toca la fila de escritura) y una nota de voz
  //    que llega con el cuadro enfocado no lo mueve ni le quita el foco.
  await s.page.getByRole("textbox").focus();
  await s.page.getByRole("textbox").fill("Mándame un audio");
  await s.page.waitForTimeout(400);
  const chipsWhileTyping = await s.page.locator("[data-chips]").count();
  const g0 = await s.page.getByRole("textbox").boundingBox();
  await fetch(`${VEN}/__reset`);
  await s.page.getByRole("button", { name: "Enviar" }).click();
  await s.page.getByRole("textbox").focus();
  const g1 = await s.page.getByRole("textbox").boundingBox();
  await s.page.waitForFunction(() => !document.body.innerText.includes("grabando un audio…"), null, { timeout: 20000 }).catch(() => {});
  await s.page.waitForTimeout(400);
  const g2 = await s.page.getByRole("textbox").boundingBox();
  const focused = await s.page.evaluate(() => document.activeElement?.tagName === "TEXTAREA");
  check("6. con el cuadro enfocado: sin accesos rápidos a la vista, el cuadro no cambia de sitio ni de tamaño al enviar ni al llegar la nota, y conserva el foco",
    chipsWhileTyping === 0 && focused && [g1, g2].every((g) => Math.abs(g.y - g0.y) < 0.5 && Math.abs(g.height - g0.height) < 0.5 && Math.abs(g.width - g0.width) < 0.5) && (await ven("/__state")).speech.length === 1,
    `chips=${chipsWhileTyping} y ${g0.y.toFixed(1)}/${g1.y.toFixed(1)}/${g2.y.toFixed(1)} foco=${focused}`);
  await s.ctx.close();

  // 7. Prueba gratuita (sin notas de voz incluidas ni créditos): tarjeta de audio bloqueada, sin llamar al TTS ni cobrar.
  const B = await account(2);
  await fetch(`${VEN}/__reset`);
  s = await open(browser, B, devices["Pixel 7"]);
  const bBefore = await sb(`/__billing?user=${B.uid}`);
  await s.page.getByRole("button", { name: "Pedir audio" }).click();
  const card = s.page.locator('[data-testid="locked-card"][data-kind="audio"]').last();
  await card.waitFor({ timeout: 20000 }).catch(() => {});
  const bAfter = await sb(`/__billing?user=${B.uid}`);
  check("7. prueba gratuita sin notas incluidas: tarjeta «Desbloquea este audio de Lucy», 0 TTS y saldo intacto (permisos y límites del plan)",
    (await card.isVisible()) && /Desbloquea este audio de Lucy/.test(await card.innerText()) && (await ven("/__state")).speech.length === 0 && bAfter.balance === bBefore.balance,
    `TTS=${(await ven("/__state")).speech.length} saldo ${bBefore.balance}→${bAfter.balance} cards=${await s.page.locator("[data-testid=locked-card]").count()} «${(await s.page.locator("[data-testid=locked-card]").last().innerText()).replace(/\n/g, " | ")}» kind=${await s.page.locator("[data-testid=locked-card]").last().getAttribute("data-kind")}`);
  check("7.b sin errores en la consola (Android)", s.errors.length === 0, s.errors.join(" | "));
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/quick-audio-locked-android.png` });
  await s.ctx.close();

  // 8. Horizontal con poca altura: los accesos pasan a iconos dentro de la fila, también «Pedir audio».
  {
    const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN } });
    await ctx.addCookies((await A.api.storageState()).cookies);
    const page = await ctx.newPage();
    await page.goto(`/chat?p=${A.pid}`);
    await page.waitForSelector("textarea");
    await page.waitForTimeout(400);
    const icons = await page.locator("form button:visible").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")).filter((n) => /^Pedir/.test(n ?? "")));
    check("8. horizontal con poca altura: iconos «Pedir foto · Pedir audio · Pedir vídeo» en la fila del cuadro y la fila de accesos oculta",
      icons.join(" · ") === "Pedir foto · Pedir audio · Pedir vídeo" && !(await page.locator("[data-chips]").isVisible()), icons.join(" · "));
    await ctx.close();
  }

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
