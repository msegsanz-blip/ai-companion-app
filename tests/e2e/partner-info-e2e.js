// E2E (SIMULADO) de la ficha «Sobre [nombre]» del chat (botón (i) de la cabecera): solo identidad de la pareja (foto,
// nombre, edad, identidad, voz y descripción física completa), sin recuerdos ni aviso de personaje ficticio; «Editar» y
// «Eliminar» llevan a la tarjeta correcta de «Mis parejas» con su formulario de siempre. La memoria sigue funcionando
// en la conversación. Medido en móviles (320 px en adelante), horizontal, tableta y escritorio.
// App real + Supabase y Venice/ElevenLabs simulados. Sin coste.
// Uso: PORTRAIT=<webp> node tests/e2e/partner-info-e2e.js [shotsDir] [app] [supabase-fake] [venice-fake]
const { chromium, devices } = require("playwright");
const fs = require("fs");
const crypto = require("crypto");
const SHOTS = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const VEN = process.argv[5] ?? "http://127.0.0.1:3903/api/v1";
const PORTRAIT = process.env.PORTRAIT;
const ORIGIN = { Origin: new URL(BASE).origin };
const post = async (base, p, body) => (await fetch(base + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) })).json();
const get = async (base, p) => (await fetch(base + p)).json();
const row = (id) => post(SB, "/__character-set", { id, patch: {} });
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };

// Descripción larga a propósito: debe leerse entera, sin cortes.
const APPEARANCE =
  "Mujer de 25 años, melena castaña ondulada por debajo de los hombros con reflejos cobrizos, ojos verdes almendrados, " +
  "pecas suaves en la nariz y las mejillas, sonrisa amplia con hoyuelos, 1,68 m, complexión atlética, piel ligeramente " +
  "bronceada, un pequeño lunar junto al labio superior y un tatuaje discreto de una golondrina en la muñeca izquierda.";
const MEMORY = ["Le gusta el cine de autor", "Vive en Valencia", "Trabaja de arquitecto"];

(async () => {
  const browser = await chromium.launch();
  // Cuenta y parejas: Sandy (completa, con recuerdos) y Leo (antigua: sin identidad).
  const ctx0 = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "10.92.0.1" } });
  const api = ctx0.request;
  const email = `info-${Date.now()}@test.local`;
  await api.post(`${BASE}/api/verificar-edad`, { headers: ORIGIN, data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post(`${BASE}/api/auth/otp`, { headers: ORIGIN, data: { email, acceptTerms: true } });
  const code = (await get(SB, "/__state")).codes[email];
  await api.post(`${BASE}/api/auth/verify`, { headers: ORIGIN, data: { email, code, acceptTerms: true } });
  const uid = (await get(SB, "/__state")).users.find((u) => u.email === email).id;
  await fetch(`${SB}/__plan?user=${uid}&id=premium`);
  const portrait = fs.readFileSync(PORTRAIT).toString("base64");
  const sandy = (await post(SB, "/__seed", { user: uid, portrait, name: "Sandy", identity: "woman", age: 25, appearance: APPEARANCE })).character;
  const leo = (await post(SB, "/__seed", { user: uid, portrait, name: "Leo", age: 34, appearance: "Hombre de pelo rizado oscuro, barba corta y ojos marrones." })).character;
  await post(SB, "/__memory-set", { character: sandy, patch: { memory: MEMORY } });
  const cookies = (await ctx0.storageState()).cookies;

  const VIEWPORTS = [
    ["320×568", { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
    ["360 Android", devices["Galaxy S9+"]],
    ["390 iPhone 13", devices["iPhone 13"]],
    ["412 Pixel 7", devices["Pixel 7"]],
    ["430 iPhone Pro Max", devices["iPhone 14 Pro Max"]],
    ["844×390 horizontal", { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true }],
    ["768 tableta", devices["iPad Mini"]],
    ["1280 escritorio", { viewport: { width: 1280, height: 800 } }],
  ];
  const open = async (page, name) => {
    const btn = page.getByRole("button", { name: `Información de ${name}` });
    await btn.click();
    const panel = page.locator("#partner-info");
    await panel.waitFor();
    await page.waitForTimeout(450); // fin de la animación de entrada
    return panel;
  };

  for (const [label, opts] of VIEWPORTS) {
    const ctx = await browser.newContext({ ...opts, baseURL: BASE, extraHTTPHeaders: ORIGIN });
    await ctx.addCookies(cookies);
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.goto(`/chat?p=${sandy}`);
    await page.waitForSelector('textarea[aria-label^="Mensaje para"]');
    const { width: w, height: h } = opts.viewport;
    // Apertura: se registra la posición del panel fotograma a fotograma desde el clic.
    await page.evaluate(() => {
      window.__frames = [];
      const tick = () => {
        const el = document.getElementById("partner-info");
        if (el) window.__frames.push(el.getBoundingClientRect().top);
        if (window.__frames.length < 30) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const panel = await open(page, "Sandy");
    const text = (await panel.innerText()).replace(/\s+/g, " ");
    const geo = await page.evaluate(() => {
      const hb = document.querySelector("header[data-state]").getBoundingClientRect().bottom;
      const p = document.getElementById("partner-info").getBoundingClientRect();
      return { hb, top: p.top, bottom: p.bottom, frames: window.__frames, vh: innerHeight };
    });
    const firstTop = geo.frames[0] ?? geo.top;
    check(`${label}: se despliega desde arriba, justo bajo la cabecera (no desde abajo)`,
      Math.abs(geo.top - (geo.hb + 8)) <= 1 && firstTop < geo.hb + 20 && geo.frames.every((y) => y < geo.hb + 20),
      `cabecera ${Math.round(geo.hb)} · panel ${Math.round(geo.top)}–${Math.round(geo.bottom)}/${geo.vh} · 1.er fotograma ${Math.round(firstTop)}`);
    // Coherente con el menú del icono de persona: los dos aparecen bajo la cabecera, con la misma animación.
    const anim = await panel.evaluate((el) => getComputedStyle(el).animationName);

    check(`${label}: título «Sobre Sandy», nombre y edad`, /Sobre Sandy/.test(text) && /Sandy 25 años/.test(text), text.slice(0, 80));
    check(`${label}: identidad y voz reales («Mujer», «Dulce»)`, /Identidad Mujer/.test(text) && /Voz Dulce/.test(text));
    check(`${label}: descripción física completa`, text.includes(APPEARANCE));
    check(`${label}: sin bloque de recuerdos (título, lista ni icono)`, !/recuerda/i.test(text) && MEMORY.every((m) => !text.includes(m)) && !text.includes("Aún nada") && (await panel.locator("ul").count()) === 0);
    check(`${label}: sin el aviso de personaje ficticio en la ficha`, !/Personaje ficticio/.test(text));
    check(`${label}: foto actual de la pareja`, (await panel.locator("img").getAttribute("src")).includes(sandy));
    // La descripción no se recorta (sin line-clamp, sin overflow oculto, sin texto desbordado).
    const dd = await panel.locator("dd", { hasText: "golondrina" }).evaluate((el) => {
      const cs = getComputedStyle(el);
      return { clamp: cs.webkitLineClamp, overflow: cs.overflow, sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight };
    });
    check(`${label}: la descripción se lee sin cortes`, (dd.clamp === "none" || !dd.clamp) && dd.sw <= dd.cw + 1 && dd.sh <= dd.ch + 1, JSON.stringify(dd));
    // Dentro de la pantalla; cierre siempre visible; desplazamiento interno hasta Editar/Eliminar.
    const box = await panel.boundingBox();
    check(`${label}: el panel cabe en la pantalla`, box.y >= -1 && box.y + box.height <= h + 1 && box.x >= -1 && box.x + box.width <= w + 1, `${Math.round(box.y)}+${Math.round(box.height)}/${h}`);
    const inView = async (loc) => { const b = await loc.boundingBox(); return !!b && b.y >= -1 && b.y + b.height <= h + 1 && b.x >= -1 && b.x + b.width <= w + 1; };
    const close = panel.getByRole("button", { name: "Cerrar la información" });
    const focus = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
    check(`${label}: el foco va al botón de cerrar (el teclado no queda abierto sobre el panel)`, focus === "Cerrar la información", focus);
    await panel.locator(".overflow-y-auto").evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await page.waitForTimeout(150);
    const edit = panel.getByRole("link", { name: "Editar pareja" });
    const del = panel.getByRole("link", { name: "Eliminar pareja" });
    check(`${label}: «Editar pareja» y «Eliminar pareja» accesibles (visibles, ≥ 44 px de alto)`, (await inView(edit)) && (await inView(del)) && (await edit.boundingBox()).height >= 44 && (await del.boundingBox()).height >= 44);
    check(`${label}: el botón de cerrar sigue visible tras desplazar`, await inView(close));
    check(`${label}: sin desbordamiento horizontal`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/info-${w}x${h}.png` });
    // El aviso de personaje ficticio del chat (fuera de la ficha) sigue existiendo.
    await close.click();
    await page.waitForTimeout(250);
    check(`${label}: se cierra con su botón`, (await page.locator("#partner-info").count()) === 0);
    check(`${label}: el aviso de personaje ficticio sigue en el chat`, (await page.locator("main").innerText()).includes("Personaje ficticio generado por IA"));
    await page.getByRole("button", { name: "Tu cuenta" }).click();
    const menu = page.getByRole("menu", { name: "Tu cuenta" });
    await menu.waitFor();
    const m = await menu.evaluate((el) => ({ top: el.getBoundingClientRect().top, anim: getComputedStyle(el).animationName, hb: document.querySelector("header[data-state]").getBoundingClientRect().bottom }));
    check(`${label}: igual que el menú de la cuenta (bajo la cabecera, misma animación «${anim}»)`, m.anim === anim && m.top >= m.hb - 20 && m.top <= m.hb + 20, `menú ${Math.round(m.top)} cabecera ${Math.round(m.hb)} ${m.anim}`);
    await page.keyboard.press("Escape");
    check(`${label}: sin errores en la consola`, errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // Pareja antigua sin identidad: no aparece la fila de identidad ni textos técnicos.
  const ctx = await browser.newContext({ ...devices["iPhone 13"], baseURL: BASE, extraHTTPHeaders: ORIGIN });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  await page.goto(`/chat?p=${leo}`);
  await page.waitForSelector('textarea[aria-label^="Mensaje para"]');
  let panel = await open(page, "Leo");
  let text = (await panel.innerText()).replace(/\s+/g, " ");
  check("antigua: sin fila de identidad ni «Sin indicar»/null/undefined", !/Identidad/.test(text) && !/Sin indicar|null|undefined/.test(text) && /Voz Dulce/.test(text) && /34 años/.test(text), text);

  // «Editar pareja» → «Mis parejas» con la edición de Leo abierta y a la vista (encabezado y Nombre), sin teclado.
  await page.getByRole("link", { name: "Editar pareja" }).click();
  await page.waitForURL(/\/parejas/);
  const form = page.getByTestId("edit-partner");
  await form.waitFor({ timeout: 15000 });
  await page.waitForTimeout(900);
  const m = await form.evaluate((f) => {
    const hb = f.querySelector("h2").getBoundingClientRect();
    const nb = f.querySelector("input:not([type=radio])").getBoundingClientRect();
    return { h: hb.top, n: nb.bottom, vh: innerHeight, name: f.querySelector("input:not([type=radio])").value, focus: document.activeElement?.tagName, url: location.pathname + location.search };
  });
  check("editar: abre la edición de la pareja correcta (Leo)", m.name === "Leo" && (await page.getByTestId("edit-partner").count()) === 1);
  check("editar: el formulario queda a la vista sin desplazar a mano y sin teclado", m.h >= 0 && m.n <= m.vh && m.focus !== "INPUT", JSON.stringify(m));
  check("editar: la dirección queda en /parejas (recargar no lo reabre)", m.url === "/parejas", m.url);
  check("editar: solo nombre y voz editables (identidad y aspecto en lectura)", (await form.locator("input:not([type=radio]), textarea, select").count()) === 1 && (await page.getByTestId("partner-permanent").locator("input, textarea").count()) === 0);

  // «Eliminar pareja» → misma confirmación de siempre (escribir el nombre); nada se borra sin confirmar.
  await page.goto(`/chat?p=${sandy}`);
  await page.waitForSelector('textarea[aria-label^="Mensaje para"]');
  panel = await open(page, "Sandy");
  await panel.getByRole("link", { name: "Eliminar pareja" }).click();
  await page.waitForURL(/\/parejas/);
  const box = page.getByTestId("delete-partner");
  await box.waitFor({ timeout: 15000 });
  await page.waitForTimeout(900);
  const btn = box.getByRole("button", { name: "Eliminar a Sandy" });
  const bb = await btn.boundingBox();
  check("eliminar: abre la confirmación de la pareja correcta (Sandy), visible", /escribe «Sandy»/.test(await box.innerText()) && bb && bb.y >= 0 && bb.y + bb.height <= 844);
  check("eliminar: el botón está bloqueado hasta escribir el nombre", await btn.isDisabled());
  check("eliminar: abrir la confirmación no borra nada", (await row(sandy)).id === sandy && (await page.evaluate(() => document.activeElement?.tagName)) !== "INPUT");
  await box.locator("input").fill("Sand");
  check("eliminar: con el nombre incompleto sigue bloqueado", await btn.isDisabled());
  await ctx.close();

  // La memoria sigue funcionando en la conversación: los recuerdos guardados llegan al modelo.
  await fetch(`${VEN}/__reset`);
  const r = await api.post(`${BASE}/api/chat`, { headers: ORIGIN, data: { partnerId: sandy, message: { id: crypto.randomUUID(), content: "¿Te acuerdas de dónde vivo?" } } });
  const chat = (await get(VEN, "/__state")).chat.at(-1);
  check("memoria: los recuerdos siguen llegando a la conversación", r.status() === 200 && MEMORY.every((x) => chat?.memoryBlock.includes(x)), `${r.status()} ${chat?.memoryBlock.slice(0, 120)}`);
  const conv = await (await api.get(`${BASE}/api/companion?partner=${sandy}`)).json();
  check("memoria: los recuerdos siguen guardados", MEMORY.every((x) => (conv.state?.memory ?? []).includes(x)));

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
