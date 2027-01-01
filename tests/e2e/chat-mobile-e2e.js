// E2E de la fase 3 UX (SIMULADO): chat en móvil. App real (next build + next start) con Supabase y Venice simulados;
// sin coste. Mide y captura el chat en 8 resoluciones (6 verticales/escritorio + 2 horizontales) y prueba cabecera,
// selector de pareja, panel de información, avisos, compositor, desplazamiento y teclado (simulado con visualViewport).
// Uso: node tests/e2e/chat-mobile-e2e.js <retrato.webp> <nota.mp3> [app] [supabase-simulado] [capturas] [etiqueta]
// Con la etiqueta «antes» solo mide y captura (sirve para documentar el estado previo): no cuenta los fallos.
const fs = require("fs");
const crypto = require("crypto");
const { chromium } = require("playwright");
const [PORTRAIT, MP3] = [process.argv[2], process.argv[3]];
const BASE = process.argv[4] ?? "http://localhost:3100";
const SB = process.argv[5] ?? "http://127.0.0.1:3904";
const SHOTS = process.argv[6] ?? null;
const LABEL = process.argv[7] ?? "despues";
const BEFORE = LABEL === "antes";
const ORIGIN = { Origin: new URL(BASE).origin };
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined)).json();
const VIEWPORTS = [[320, 568], [375, 667], [390, 844], [430, 932], [768, 1024], [1440, 900], [568, 320], [844, 390]];
const portrait = fs.readFileSync(PORTRAIT).toString("base64");
const LONG = "Hoy he tenido un día larguísimo en el trabajo: reuniones desde primera hora, un cliente que cambió de idea tres veces y, para terminar, el metro parado veinte minutos entre dos estaciones. Necesitaba contártelo antes de cenar.";
const TEXTS = ["¿Qué tal tu día?", "Pues tranquilo, pensando en ti y en lo que me contaste ayer de tu viaje. ¿Al final reservaste el hotel junto al mar o el del centro?", LONG, "Me encanta que me lo cuentes todo. Respira hondo, ya estás en casa."];

async function signup(ctx, email) {
  const api = ctx.request;
  await api.post(`${BASE}/api/verificar-edad`, { headers: ORIGIN, data: { birthdate: "1990-05-01", declareAdult: true, acceptRules: true } });
  await api.post(`${BASE}/api/auth/otp`, { headers: ORIGIN, data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post(`${BASE}/api/auth/verify`, { headers: ORIGIN, data: { email, code, acceptTerms: true } });
  return (await sb("/__state")).users.find((u) => u.email === email).id;
}
const post = (ctx, path, data) => ctx.request.post(BASE + path, { headers: ORIGIN, data, timeout: 60000 }).then((r) => r.json().catch(() => ({})));
/** Inactivo: la cabecera marca data-state="idle" (fase 3); antes de la fase 3, el texto «en línea». */
const idle = (p) => p.waitForFunction(() => { const h = document.querySelector("header"); return h?.dataset.state ? h.dataset.state === "idle" : /en línea/.test(h?.innerText ?? ""); }, null, { timeout: 30000, polling: 200 });

/** Métricas de la vista actual del chat. */
const metrics = (p) => p.evaluate(() => {
  const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
  const header = document.querySelector("header");
  const main = document.querySelector("main");
  const nameEl = [...(header?.querySelectorAll("span,p,h1") ?? [])].find((e) => e.dataset.partnerName !== undefined) ?? [...(header?.querySelectorAll("span") ?? [])].find((e) => /font-bold/.test(e.className));
  const ta = document.querySelector("textarea");
  const notices = [...document.querySelectorAll("footer [role=status], footer [role=alert], footer [data-testid=voice-offer], footer [data-notice]")].filter(vis);
  const uniq = [...new Set(notices.map((n) => n.closest("[data-notice]") ?? n))];
  const ctrls = [...(header?.querySelectorAll("a,button") ?? [])].filter(vis).map((b) => b.getBoundingClientRect());
  return {
    vw: innerWidth, vh: innerHeight,
    overflow: document.documentElement.scrollWidth > innerWidth,
    name: nameEl?.textContent, nameCut: nameEl ? nameEl.scrollWidth > nameEl.clientWidth + 1 : null,
    header: Math.round(header?.getBoundingClientRect().height ?? 0),
    main: Math.round(main?.getBoundingClientRect().height ?? 0),
    ratio: Math.round(((main?.getBoundingClientRect().height ?? 0) / innerHeight) * 100),
    notices: uniq.length,
    textarea: ta ? Math.round(ta.getBoundingClientRect().height) : null,
    minTap: ctrls.length ? Math.round(Math.min(...ctrls.map((r) => Math.min(r.width, r.height)))) : null,
    status: header?.innerText.includes("en línea") ? "en línea" : header?.innerText.includes("IA · disponible") ? "IA · disponible" : "sin estado",
    atBottom: main ? main.scrollHeight - main.scrollTop - main.clientHeight < 4 : null,
  };
});
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${LABEL}-${name}.png` }); };

(async () => {
  const b = await chromium.launch({ args: ["--deny-permission-prompts"] });
  const errs = [];
  const results = [];

  // ---------- Usuario B (Basic, dos parejas, conversación larga con foto, vídeo y notas de voz)
  const ctxB = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, extraHTTPHeaders: ORIGIN });
  const uB = await signup(ctxB, `f3b-${Date.now()}@test.local`);
  await sb(`/__plan?user=${uB}&id=basic`);
  const martina = (await sb("/__seed", { user: uB, portrait, name: "Martina" })).character;
  const alejandra = (await sb("/__seed", { user: uB, portrait, name: "Alejandra" })).character;
  await sb("/__seed-messages", { character: martina, start: new Date(Date.now() - 2 * 86400e3).toISOString(), count: 24, texts: TEXTS });
  await sb(`/__credits?user=${uB}&n=40`);
  await sb(`/__voice?user=${uB}&auto=1`);
  const tz = "Europe/Madrid";
  await post(ctxB, "/api/chat/photo", { partnerId: martina, timeZone: tz, request: "una foto en la cocina", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: true });
  await post(ctxB, "/api/chat", { partnerId: martina, timeZone: tz, message: { id: crypto.randomUUID(), audio: `data:audio/mpeg;base64,${fs.readFileSync(MP3).toString("base64")}` } });
  await post(ctxB, "/api/chat", { partnerId: martina, timeZone: tz, message: { id: crypto.randomUUID(), content: "Mándame una nota de voz, porfa" } });
  await post(ctxB, "/api/chat/video", { partnerId: martina, timeZone: tz, request: "un vídeo saludando", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: true });
  await post(ctxB, "/api/chat", { partnerId: martina, timeZone: tz, message: { id: crypto.randomUUID(), content: LONG } });

  const pB = await ctxB.newPage();
  pB.on("pageerror", (e) => errs.push(e.message));
  await pB.goto(`${BASE}/chat?p=${martina}`);
  await pB.waitForSelector("textarea[aria-label^='Mensaje para']");
  await pB.waitForTimeout(1500);
  const counts = await pB.evaluate(() => ({ img: document.querySelectorAll("main img").length, audio: document.querySelectorAll("main audio").length, video: document.querySelectorAll("main video").length + [...document.querySelectorAll("main div")].filter((d) => /Generando su vídeo/.test(d.textContent ?? "")).length }));
  check("conversación de prueba con fotos, vídeo y notas de voz", counts.img >= 2 && counts.audio >= 1 && counts.video >= 1, JSON.stringify(counts));

  for (const [w, h] of VIEWPORTS) {
    const tag = `${w}x${h}`;
    const land = w > h && h < 500;
    await pB.setViewportSize({ width: w, height: h });
    await pB.waitForTimeout(400);
    // Conversación al final (como al abrirla)
    await pB.evaluate(() => { const m = document.querySelector("main"); m.scrollTop = m.scrollHeight; });
    await pB.waitForTimeout(200);
    const m = await metrics(pB);
    await shot(pB, `chat-${tag}`);
    // Compositor con un mensaje muy largo
    await pB.fill("textarea", `${LONG}\n${LONG}\n${LONG}`);
    await pB.waitForTimeout(200);
    const mLong = await metrics(pB);
    await shot(pB, `chat-largo-${tag}`);
    await pB.fill("textarea", "");
    // Selector de pareja
    let sw = null;
    try {
      await pB.getByRole("button", { name: /Cambiar de pareja/ }).click({ timeout: 3000 });
      const menu = pB.getByRole("menu", { name: "Tus parejas" });
      await menu.waitFor({ timeout: 3000 });
      await pB.waitForTimeout(350);
      const box = await menu.boundingBox();
      sw = { inView: box.x >= 0 && box.y >= 0 && box.x + box.width <= w + 1 && box.y + box.height <= h + 1, h: Math.round(box.height) };
      await shot(pB, `selector-${tag}`);
      await pB.keyboard.press("Escape");
      await pB.waitForTimeout(150);
      sw.closed = (await menu.count()) === 0;
    } catch (e) { sw = { error: e.message.split("\n")[0] }; }
    // Panel de información
    let info = null;
    try {
      await pB.getByRole("button", { name: /Información de Martina/ }).click({ timeout: 3000 });
      const panel = pB.locator("#partner-info");
      await panel.waitFor({ timeout: 3000 });
      await pB.waitForTimeout(400); // fin de la animación de entrada
      const box = await panel.boundingBox();
      const scrollable = await panel.evaluate((el) => { const s = [el, ...el.querySelectorAll("*")].find((x) => getComputedStyle(x).overflowY === "auto"); return s ? s.scrollHeight >= s.clientHeight : false; });
      const headerBottom = await pB.evaluate(() => document.querySelector("header[data-state]").getBoundingClientRect().bottom);
      info = { inView: box.y >= -1 && box.y + box.height <= h + 1 && box.x >= -1 && box.x + box.width <= w + 1, hPct: Math.round((box.height / h) * 100), underHeader: box.y >= headerBottom - 1 && box.y <= headerBottom + 12, scrollable };
      await shot(pB, `info-${tag}`);
      await pB.keyboard.press("Escape");
      await pB.waitForTimeout(200);
      info.closed = (await panel.count()) === 0 || !(await panel.isVisible());
      const focused = await pB.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
      info.focusBack = /Información de Martina/.test(focused);
      // Antes de la fase 3 Escape no lo cerraba: se cierra con su botón para no falsear las medidas siguientes.
      if (!info.closed) await pB.getByRole("button", { name: /Información de Martina/ }).click();
    } catch (e) { info = { error: e.message.split("\n")[0] }; }
    results.push({ tag, ...m, longTextarea: mLong.textarea, longRatio: mLong.ratio, sw, info });
    console.log(`MEDIDAS ${tag} ${JSON.stringify({ ...m, longTextarea: mLong.textarea, longRatio: mLong.ratio, sw, info })}`);
    if (BEFORE) continue;
    check(`${tag}: nombre completo en la cabecera («${m.name}»), sin desbordamiento`, m.nameCut === false && !m.overflow);
    check(`${tag}: sin estado «en línea» bajo el nombre`, m.status !== "en línea", m.status);
    check(`${tag}: controles de la cabecera ≥ 44 px`, m.minTap >= 44, String(m.minTap));
    check(`${tag}: área de mensajes ≥ ${land ? 40 : 55} % del alto`, m.ratio >= (land ? 40 : 55), `${m.ratio} %`);
    const cap = h < 700 ? 96 : 132;
    check(`${tag}: compositor con texto largo ≤ ${cap} px y la conversación sigue visible (≥ ${land ? 25 : 45} %)`, mLong.textarea <= cap + 1 && mLong.ratio >= (land ? 25 : 45), `${mLong.textarea} px · ${mLong.ratio} %`);
    check(`${tag}: selector de parejas dentro de la pantalla y se cierra con Escape`, sw?.inView && sw?.closed, JSON.stringify(sw));
    // La ficha se despliega desde arriba, bajo la cabecera (que queda visible), en todos los tamaños y orientaciones.
    check(`${tag}: panel de información desplegado bajo la cabecera y dentro de la pantalla, con desplazamiento propio, Escape lo cierra y el foco vuelve`, info?.inView && info?.underHeader && info?.closed && info?.focusBack && info?.scrollable, JSON.stringify(info));
  }
  if (SHOTS) fs.writeFileSync(`${SHOTS}/${LABEL}-medidas.json`, JSON.stringify(results, null, 1));

  // ---------- Usuario A (prueba gratuita con poco tiempo): avisos simultáneos
  const ctxA = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, extraHTTPHeaders: ORIGIN });
  const uA = await signup(ctxA, `f3a-${Date.now()}@test.local`);
  const lucy = (await sb("/__seed", { user: uA, portrait, name: "Lucía" })).character;
  for (let i = 0; i < 4; i++) await post(ctxA, "/api/chat/photo", { partnerId: lucy, timeZone: tz, request: "una foto", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: false });
  await sb(`/__time?user=${uA}&trial=1650`); // 2 min 30 s de prueba: por debajo del 10 % (aviso visible)
  const pA = await ctxA.newPage();
  pA.on("pageerror", (e) => errs.push(e.message));
  await pA.goto(`${BASE}/chat?p=${lucy}`);
  const boxA = pA.locator("textarea[aria-label^='Mensaje para']");
  await boxA.waitFor();
  await boxA.fill("Mándame una nota de voz, porfa");
  await pA.click("[aria-label=Enviar]");
  await idle(pA);
  // 0030: sin aviso de voz en el pie; el audio pedido sin cuota es una tarjeta bloqueada en el propio mensaje.
  const offer = (await pA.locator('[data-testid="locked-card"][data-kind="audio"]').count()) > 0 && (await pA.getByTestId("voice-offer").count()) === 0;
  // Tras enviar, el teclado sigue abierto (los accesos rápidos se ocultan): se cierra como haría el usuario.
  await pA.evaluate(() => document.activeElement?.blur());
  await pA.waitForTimeout(450);
  await pA.locator("[data-chips]").getByRole("button", { name: /Pedir foto/ }).click();
  await idle(pA);
  await pA.waitForTimeout(300);
  // Sin fotos ni créditos: tarjeta bloqueada en la conversación (ni ventana ni aviso más en el pie).
  const featureShown = (await pA.getByTestId("locked-card").count()) > 0 && (await pA.getByRole("dialog").count()) === 0;
  await pA.waitForTimeout(250);
  for (const [w, h] of VIEWPORTS) {
    const tag = `${w}x${h}`;
    await pA.setViewportSize({ width: w, height: h });
    await pA.waitForTimeout(250);
    await pA.getByRole("button", { name: "Grabar nota de voz" }).click().catch(() => {});
    await pA.waitForTimeout(400);
    const m = await metrics(pA);
    await shot(pA, `avisos-${tag}`);
    console.log(`AVISOS ${tag} ${JSON.stringify({ notices: m.notices, ratio: m.ratio })}`);
    if (!BEFORE) check(`${tag}: con oferta de voz, error y contador a la vez solo se ve UN aviso`, m.notices === 1, `${m.notices} avisos · mensajes ${m.ratio} %`);
  }
  if (!BEFORE) {
    check("la voz agotada se ofrece en el mensaje y la foto sin saldo es una tarjeta en el chat (sin ventanas)", offer && featureShown, JSON.stringify({ offer, featureShown }));
    await pA.setViewportSize({ width: 390, height: 844 });
    // Prioridad: error > (pago) > contador; al cerrar uno aparece el siguiente.
    await pA.getByRole("button", { name: "Grabar nota de voz" }).click();
    await pA.waitForSelector("[data-notice=error]", { timeout: 5000 });
    const order = [];
    for (let i = 0; i < 4; i++) {
      const top = pA.locator("[data-notice]").first();
      if (!(await top.count())) break;
      order.push(await top.getAttribute("data-notice"));
      const more = await top.innerText();
      // El contador de prueba no se anuncia como «aviso más» (noticeQueue); sin la oferta de voz, solo quedan error + contador.
      if (i === 0) check("el aviso visible no anuncia «más avisos» por el contador de prueba", !/aviso(s)? más/.test(more), more.slice(-40));
      const close = top.getByRole("button", { name: /Cerrar|Ahora no/ });
      if (!(await close.count())) break;
      await close.first().click();
      await pA.waitForTimeout(150);
    }
    check("orden de prioridad: error → contador de prueba (la voz ya no es un aviso)", order.join(",") === "error,trial", order.join(","));
  }

  if (!BEFORE) {
    // ---------- Interacciones (390×844)
    await pB.setViewportSize({ width: 390, height: 844 });
    const box = pB.locator("textarea[aria-label^='Mensaje para']");
    // Cambio de pareja tocando el nombre
    await pB.getByRole("button", { name: /Cambiar de pareja/ }).click();
    await pB.getByRole("menu", { name: "Tus parejas" }).getByRole("menuitem", { name: "Alejandra" }).click();
    await pB.getByPlaceholder("Escribe a Alejandra…").waitFor({ timeout: 15000 });
    check("tocar el nombre abre la lista y cambia de pareja", (await pB.getByText(LONG).count()) === 0);
    await pB.getByRole("button", { name: /Cambiar de pareja/ }).click();
    await pB.locator("[aria-label='Cerrar la lista de parejas']").click({ position: { x: 20, y: 600 } });
    check("la lista de parejas se cierra tocando fuera", (await pB.getByRole("menu", { name: "Tus parejas" }).count()) === 0);
    await pB.getByRole("button", { name: /Cambiar de pareja/ }).click();
    await pB.getByRole("menu", { name: "Tus parejas" }).getByRole("menuitem", { name: "Martina" }).click();
    await pB.getByPlaceholder("Escribe a Martina…").waitFor({ timeout: 15000 });
    await pB.waitForTimeout(800);
    check("al volver, la conversación de Martina sigue ahí y se abre al final", (await pB.getByText(LONG).count()) >= 1 && (await metrics(pB)).atBottom);

    // Panel de información: tocar fuera lo cierra; el retrato se amplía desde el panel
    await pB.getByRole("button", { name: /Información de Martina/ }).click();
    await pB.locator("[data-sheet-backdrop]").click({ position: { x: 20, y: 20 } });
    check("el panel de información se cierra tocando fuera", !(await pB.locator("#partner-info").isVisible().catch(() => false)));
    await pB.getByRole("button", { name: /Información de Martina/ }).click();
    await pB.locator("#partner-info").getByRole("button", { name: /Ampliar el retrato/ }).click();
    check("desde el panel se amplía el retrato", await pB.getByRole("dialog", { name: /Retrato de Martina/ }).isVisible());
    await pB.keyboard.press("Escape");

    // Desplazamiento: leyendo mensajes antiguos, lo que llega no hace saltar la vista; al enviar se baja al final
    await pB.evaluate(() => { document.querySelector("main").scrollTop = 0; });
    await pB.waitForTimeout(300);
    await pB.evaluate(() => { const d = document.createElement("div"); d.style.height = "300px"; document.querySelector("main > div").appendChild(d); });
    await pB.waitForTimeout(300);
    check("leyendo arriba, el contenido nuevo no desplaza la vista", await pB.evaluate(() => document.querySelector("main").scrollTop < 5));
    await pB.evaluate(() => { const m = document.querySelector("main > div"); m.lastElementChild.remove(); });
    await box.fill("Hola de nuevo");
    await pB.click("[aria-label=Enviar]");
    await idle(pB);
    await pB.waitForTimeout(700);
    check("al enviar, la vista baja al último mensaje", (await metrics(pB)).atBottom);
    check("tras enviar, el foco sigue en el cuadro de texto (teclado abierto)", await pB.evaluate(() => document.activeElement?.tagName === "TEXTAREA"));
    // Imagen que carga tarde con la vista al final: se sigue viendo el final
    await pB.evaluate(() => { const d = document.createElement("div"); d.style.height = "0px"; d.id = "late"; document.querySelector("main > div").appendChild(d); });
    await pB.waitForTimeout(200);
    await pB.evaluate(() => { document.getElementById("late").style.height = "260px"; });
    await pB.waitForTimeout(400);
    check("contenido que crece al final (imagen tardía) mantiene la vista abajo", (await metrics(pB)).atBottom);
    await pB.evaluate(() => document.getElementById("late").remove());

    // Con una respuesta en curso no se puede cambiar de pareja (la respuesta no debe acabar en otra conversación)
    await pB.route("**/api/chat", async (r) => { await new Promise((ok) => setTimeout(ok, 2000)); await r.continue(); });
    await box.fill("Respuesta lenta");
    await pB.click("[aria-label=Enviar]");
    await pB.waitForTimeout(300);
    const switchBtn = pB.getByRole("button", { name: /Cambiar de pareja/ });
    await switchBtn.click({ force: true }); // force: Playwright no pulsa elementos con aria-disabled; un dedo sí
    await pB.waitForTimeout(150);
    check("con una respuesta en curso, el nombre no abre el cambio de pareja", (await switchBtn.getAttribute("aria-disabled")) === "true" && (await switchBtn.getAttribute("aria-expanded")) !== "true" && (await pB.locator("#partner-switcher").count()) === 0);
    await idle(pB);
    await pB.unroute("**/api/chat");
    check("terminada la respuesta, se puede volver a cambiar de pareja", (await switchBtn.getAttribute("aria-disabled")) === null && (await switchBtn.isEnabled()));

    // Pie estable mientras se escribe (Safari en iPhone, diagnóstico rondas 3b–7): con el cuadro enfocado, el botón
    // redondo y el resto de la fila no cambian al enviar ni al recibir. Lo único que cambia al enviar es el propio cuadro:
    // se vacía y vuelve en el acto a su alto de una línea (con el borde inferior en su sitio), sin perder el foco. El cuadro es siempre el mismo elemento y conserva el foco;
    // Enviar y Micrófono son dos botones independientes; lo que hacen sigue el estado real.
    const slot = () => pB.evaluate(() => {
      const ta = document.querySelector("textarea");
      const vis = (l) => { const b = document.querySelector(`footer button[aria-label="${l}"]`); if (!b) return null; const c = getComputedStyle(b); return { shown: c.visibility === "visible" && !b.inert, look: [c.backgroundColor, c.color, c.boxShadow, c.opacity].join("|"), locked: b.getAttribute("aria-disabled") === "true" }; };
      return { send: vis("Enviar"), voice: vis("Grabar nota de voz"), same: ta === window.__ta, focus: document.activeElement === ta, h: Math.round(ta.getBoundingClientRect().height), y: Math.round(ta.getBoundingClientRect().top), value: ta.value };
    });
    await box.focus();
    await box.fill("");
    await pB.evaluate(() => document.activeElement?.blur());
    await pB.waitForTimeout(200);
    await box.focus();
    await pB.evaluate(() => {
      window.__ta = document.querySelector("textarea");
      window.__disabledChanges = 0;
      new MutationObserver((ms) => (window.__disabledChanges += ms.length)).observe(document.querySelector("[data-chat-root]"), { attributes: true, subtree: true, attributeFilter: ["disabled"] });
      // Cambios en la fila de escritura (cuadro y botón redondo) que no sean el bloqueo (aria-disabled, sin efecto visible).
      window.__rowChanges = [];
      const row = document.querySelector("textarea").parentElement;
      new MutationObserver((ms) => ms.forEach((m) => { if (m.attributeName !== "aria-disabled" && !(m.target.tagName === "INPUT" && m.target.type === "file")) window.__rowChanges.push(`${m.type}:${m.attributeName || ""}:${m.target.getAttribute?.("aria-label") || m.target.nodeName}`); })).observe(row, { attributes: true, childList: true, subtree: true });
    });
    const idleSlot = await slot();
    check("cuadro vacío y enfocado: se ve el micrófono, Enviar está oculto (sin hueco extra)", idleSlot.voice?.shown && !idleSlot.send?.shown && idleSlot.focus, JSON.stringify(idleSlot));
    await box.pressSequentially("Hola");
    const typedSlot = await slot();
    check("al escribir aparece Enviar (cambio en el momento de teclear)", typedSlot.send?.shown && !typedSlot.voice?.shown && !typedSlot.send.locked, JSON.stringify(typedSlot));
    await box.fill("Otra respuesta lenta, con un texto bastante largo para que el cuadro ocupe más de una línea al escribirlo");
    await pB.waitForTimeout(150);
    const tall = await slot();
    await pB.route("**/api/chat", async (r) => { await new Promise((ok) => setTimeout(ok, 2000)); await r.continue(); });
    let fileDialog = false;
    pB.on("filechooser", () => (fileDialog = true));
    await pB.evaluate(() => (window.__rowChanges = []));
    await pB.click("[aria-label=Enviar]");
    await pB.waitForTimeout(300);
    const sentSlot = await slot();
    const sendChanges = await pB.evaluate(() => window.__rowChanges.splice(0));
    check("al enviar: el cuadro es el mismo elemento, conserva el foco, se vacía y vuelve al alto de una línea (borde inferior en su sitio)",
      sentSlot.same && sentSlot.focus && sentSlot.value === "" && sentSlot.h === idleSlot.h && sentSlot.y + sentSlot.h === tall.y + tall.h && tall.h > idleSlot.h + 10, JSON.stringify({ idle: idleSlot.h, tall, sentSlot }));
    check("al enviar: el botón junto al cuadro no cambia (sigue Enviar, mismo aspecto) y en la fila solo cambia el propio cuadro",
      sentSlot.send?.shown && !sentSlot.voice?.shown && sentSlot.send.look === tall.send.look && sendChanges.every((c) => c.endsWith(":Mensaje para Martina")), JSON.stringify({ sendChanges, before: tall.send, after: sentSlot.send }));
    // Mientras responde: todo bloqueado y sin efecto (también el Enviar que sigue a la vista y el micrófono oculto).
    const lockedNow = await pB.evaluate(() => ["Adjuntar una foto", "Pedir foto", "Pedir vídeo", "Enviar", "Grabar nota de voz"].map((l) => [...document.querySelectorAll(`footer button[aria-label="${l}"]`)].map((b) => b.getAttribute("aria-disabled"))).flat());
    const opacity = await pB.evaluate(() => getComputedStyle(document.querySelector('footer button[aria-label="Adjuntar una foto"]')).opacity);
    const sentBefore = await pB.locator("main").getByText("Otra respuesta lenta").count();
    await pB.locator('footer button[aria-label="Adjuntar una foto"]').click({ force: true });
    await pB.locator('footer button[aria-label="Enviar"]').click({ force: true });
    await pB.locator('footer button[aria-label="Grabar nota de voz"]').dispatchEvent("click");
    await pB.waitForTimeout(200);
    const recording = await pB.getByText(/Grabando|Escuchar/).count();
    check("respuesta en curso: botones bloqueados (aria-disabled), adjuntar atenuado, y pulsarlos no hace nada (ni adjunta, ni envía, ni graba)",
      lockedNow.length >= 4 && lockedNow.every((v) => v === "true") && opacity === "0.4" && !fileDialog && recording === 0 && (await pB.locator("main").getByText("Otra respuesta lenta").count()) === sentBefore && (await slot()).focus,
      JSON.stringify({ lockedNow, opacity, fileDialog, recording }));
    await pB.evaluate(() => (window.__rowChanges = []));
    await idle(pB);
    await pB.unroute("**/api/chat");
    await pB.waitForTimeout(300);
    const replySlot = await slot();
    const replyChanges = await pB.evaluate(() => window.__rowChanges.splice(0));
    check("al recibir la respuesta: mismo cuadro, con foco, sin cambio de alto ni posición, y la fila de escritura no cambia nada visible",
      replySlot.same && replySlot.focus && replySlot.h === sentSlot.h && replySlot.y === sentSlot.y && replySlot.send?.shown && replySlot.send.look === tall.send.look && replyChanges.length === 0,
      JSON.stringify({ replyChanges, replySlot }));
    const after = await pB.evaluate(() => ({ changes: window.__disabledChanges, locked: [...document.querySelectorAll('footer [aria-disabled="true"], header [aria-disabled="true"]')].map((b) => b.getAttribute("aria-label")) }));
    check("ningún botón cambia `disabled`; tras la respuesta solo queda bloqueado Enviar (cuadro vacío)", after.changes === 0 && after.locked.length === 1 && after.locked[0] === "Enviar", JSON.stringify(after));
    // Enviar que sigue a la vista con el cuadro vacío: tocarlo no envía nada y muestra el micrófono, sin perder el foco.
    const countBefore = await pB.locator("main [data-msg], main li, main article").count();
    await pB.locator('footer button[aria-label="Enviar"]').click({ force: true });
    await pB.waitForTimeout(250);
    const tapSlot = await slot();
    check("tocar Enviar con el cuadro vacío: no envía, aparece el micrófono y el cuadro conserva el foco",
      tapSlot.voice?.shown && !tapSlot.send?.shown && tapSlot.focus && tapSlot.same && (await pB.locator("main [data-msg], main li, main article").count()) === countBefore, JSON.stringify(tapSlot));
    // Al salir del cuadro, la fila se pone al día (alto incluido).
    await box.pressSequentially("x");
    await pB.evaluate(() => document.activeElement?.blur());
    await box.fill("");
    await pB.evaluate(() => document.activeElement?.blur());
    await pB.waitForTimeout(250);
    const blurSlot = await slot();
    check("sin foco: la fila vuelve a su estado normal (micrófono visible, cuadro de una línea)", blurSlot.voice?.shown && !blurSlot.send?.shown && blurSlot.h === idleSlot.h, JSON.stringify(blurSlot));

    // Con el cursor en el cuadro, pulsar el botón de un aviso funciona a la primera (el pie no se mueve bajo el dedo)
    await box.focus();
    await pB.getByRole("button", { name: "Grabar nota de voz" }).click();
    const closeErr = pB.locator("[data-notice=error]").getByRole("button", { name: "Cerrar el aviso" });
    await closeErr.waitFor({ timeout: 5000 });
    await box.focus();
    await closeErr.click({ timeout: 3000 });
    check("con el teclado abierto, el botón de un aviso responde al primer toque", (await pB.locator("[data-notice=error]").count()) === 0);

    // Envío fallido: el texto se conserva y se informa
    await pB.route("**/api/chat", (r) => r.abort("internetdisconnected"));
    await box.fill("Este mensaje no sale");
    await pB.click("[aria-label=Enviar]");
    await pB.waitForSelector("[data-notice=error]", { timeout: 10000 });
    check("envío fallido (sin red): el texto se conserva en el cuadro", (await box.inputValue()) === "Este mensaje no sale");
    check("envío fallido: el mensaje no queda como enviado", (await pB.locator("main").getByText("Este mensaje no sale").count()) === 0);
    const failSlot = await slot();
    check("envío fallido con el cuadro enfocado: vuelve el texto, se ve Enviar (usable) y el cuadro sigue enfocado",
      failSlot.value === "Este mensaje no sale" && failSlot.send?.shown && !failSlot.send.locked && !failSlot.voice?.shown && failSlot.focus && failSlot.same, JSON.stringify(failSlot));
    await pB.unroute("**/api/chat");
    await box.fill("");

    // Fotos y vídeo en móvil: chips a mano; con el foco en el cuadro se ocultan (táctil)
    await box.focus();
    await pB.waitForTimeout(150);
    const chipsFocused = await pB.locator("[data-chips]").isVisible().catch(() => false);
    await pB.evaluate(() => document.activeElement.blur());
    await pB.waitForTimeout(450);
    const chipsBlurred = await pB.locator("[data-chips]").isVisible();
    check("táctil: los accesos «Pedir foto / vídeo» se ocultan al escribir y vuelven al cerrar el teclado", !chipsFocused && chipsBlurred);

    // Teclado (simulado): visualViewport se reduce a 480 px como al abrir el teclado de iOS
    const ctxK = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, extraHTTPHeaders: ORIGIN, storageState: await ctxB.storageState() });
    await ctxK.addInitScript(() => {
      const vv = new EventTarget();
      Object.assign(vv, { height: innerHeight, width: innerWidth, offsetTop: 0, offsetLeft: 0, pageTop: 0, scale: 1 });
      Object.defineProperty(window, "visualViewport", { get: () => vv });
      window.__kb = (h, top = 0) => { vv.height = h; vv.offsetTop = top; vv.dispatchEvent(new Event("resize")); vv.dispatchEvent(new Event("scroll")); };
    });
    const pK = await ctxK.newPage();
    await pK.goto(`${BASE}/chat?p=${martina}`);
    await pK.waitForSelector("textarea");
    await pK.waitForTimeout(800);
    const sm = () => pK.evaluate(() => { const m = document.querySelector("main"); return [m.scrollHeight, Math.round(m.scrollTop), m.clientHeight]; });
    const d0 = await sm();
    await pK.focus("textarea");
    await pK.waitForTimeout(300);
    const d1 = await sm();
    await pK.evaluate(() => window.__kb(480));
    await pK.waitForTimeout(500);
    await pK.waitForTimeout(500);
    const kb = await pK.evaluate(() => {
      const root = document.querySelector("[data-chat-root]");
      const ta = document.querySelector("textarea").getBoundingClientRect();
      const m = document.querySelector("main");
      return { root: Math.round(root?.getBoundingClientRect().height ?? 0), taBottom: Math.round(ta.bottom), atBottom: m.scrollHeight - m.scrollTop - m.clientHeight < 4, main: Math.round(m.getBoundingClientRect().height) };
    });
    if (SHOTS) await pK.screenshot({ path: `${SHOTS}/${LABEL}-teclado-simulado-390.png`, clip: { x: 0, y: 0, width: 390, height: 480 } });
    check("teclado (simulado): el chat se ajusta al área visible, el cuadro queda encima del teclado y se ve el último mensaje", kb.root === 480 && kb.taBottom <= 480 && kb.atBottom && kb.main >= 150, JSON.stringify(kb));
    await pK.evaluate(() => window.__kb(844));
    await pK.waitForTimeout(300);
    check("teclado (simulado) cerrado: el chat recupera toda la altura", (await pK.evaluate(() => Math.round(document.querySelector("[data-chat-root]").getBoundingClientRect().height))) === 844);
    // Cursor dentro del campo (iPhone): el chat nunca se mueve con transform (Safari no redibuja el cursor) y el cuadro
    // no se desplaza por dentro (su alto incluye el borde), vacío, con una línea y con varias, abriendo y cerrando el teclado.
    const caret = () => pK.evaluate(() => {
      const root = document.querySelector("[data-chat-root]");
      const ta = document.querySelector("textarea");
      const r = ta.getBoundingClientRect();
      const vv = window.visualViewport;
      return { transform: getComputedStyle(root).transform, rootTop: Math.round(root.getBoundingClientRect().top), scrollTop: ta.scrollTop, overflow: ta.scrollHeight - ta.clientHeight, h: Math.round(r.height), inView: r.top >= vv.offsetTop - 1 && r.bottom <= vv.offsetTop + vv.height + 1 };
    });
    const rounds = [];
    for (const [i, text] of ["", "Hola", "Primera línea\nsegunda línea", "Una\ndos\ntres"].entries()) {
      await pK.fill("textarea", text);
      await pK.focus("textarea");
      await pK.evaluate((top) => window.__kb(480, top), i % 2 ? 120 : 0);
      await pK.waitForTimeout(250);
      const open = await caret();
      await pK.evaluate(() => window.__kb(844));
      await pK.waitForTimeout(150);
      const closed = await caret();
      rounds.push({ text: text.split("\n").length, open, closed });
    }
    const okRound = (c, top) => c.transform === "none" && c.scrollTop === 0 && c.overflow <= 0 && c.h >= 48 && c.inView && c.rootTop === top;
    check("cursor dentro del campo: sin transform, sin desplazamiento interno y visible al abrir y cerrar el teclado 4 veces (vacío, 1, 2 y 3 líneas)", rounds.every((r, i) => okRound(r.open, i % 2 ? 120 : 0) && okRound(r.closed, 0)), JSON.stringify(rounds));
    check("cuadro de texto: una línea mide 48 px y crece con el texto", rounds[0].open.h === 48 && rounds[1].open.h === 48 && rounds[2].open.h > 48 && rounds[3].open.h > rounds[2].open.h, rounds.map((r) => r.open.h).join(","));
    await pK.fill("textarea", "");
    await ctxK.close();
  }

  check("sin errores de JavaScript", errs.length === 0, errs.slice(0, 3).join(" | "));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(BEFORE ? 0 : fail ? 1 : 0);
})().catch((e) => { console.log("FAIL excepción:", String(e.message).split("\n")[0]); process.exit(1); });
