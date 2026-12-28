// E2E (SIMULADO) de «Editar pareja»: toda la información visible, solo nombre y voz editables, rasgos permanentes
// protegidos en el servidor, y el desplazamiento automático al pulsar «Editar» (medido de verdad: posición del
// encabezado y del campo Nombre en la pantalla, no si se llamó a una función de scroll) en anchos de 320 px a escritorio.
// También: sin teclado automático (ningún campo con el foco), guardar y cancelar, nombre en el chat y voz aplicada.
// App real + Supabase y Venice/ElevenLabs simulados. Sin coste.
// Uso: PORTRAIT=<webp> node tests/e2e/partner-edit-e2e.js [shotsDir] [app] [supabase-fake] [venice-fake]
const { chromium, devices } = require("playwright");
const fs = require("fs");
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

const APPEARANCE = "Mujer de 28 años, melena castaña ondulada por debajo de los hombros, ojos verdes, pecas suaves en la nariz, sonrisa amplia, 1,68 m, complexión atlética y un pequeño lunar junto al labio.";

async function account(label) {
  const ctx = await (await chromium.launch()).newContext({ extraHTTPHeaders: { "x-forwarded-for": `10.91.0.${label}` } });
  const api = ctx.request;
  const email = `edit-${label}-${Date.now()}@test.local`;
  await api.post(`${BASE}/api/verificar-edad`, { headers: ORIGIN, data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post(`${BASE}/api/auth/otp`, { headers: ORIGIN, data: { email, acceptTerms: true } });
  const code = (await get(SB, "/__state")).codes[email];
  await api.post(`${BASE}/api/auth/verify`, { headers: ORIGIN, data: { email, code, acceptTerms: true } });
  const uid = (await get(SB, "/__state")).users.find((u) => u.email === email).id;
  await fetch(`${SB}/__plan?user=${uid}&id=premium`);
  await fetch(`${SB}/__voice?user=${uid}&plan=30`);
  const portrait = fs.readFileSync(PORTRAIT).toString("base64");
  const ids = [];
  for (const [name, identity, age] of [["Sandy", "woman", 28], ["Marco", "man", 33], ["Alex", "nonbinary", 29]]) {
    const { character } = await post(SB, "/__seed", { user: uid, portrait, name, identity, age, appearance: name === "Sandy" ? APPEARANCE : `Persona de ${age} años, pelo corto oscuro y ojos marrones.` });
    if (identity === "man") await post(SB, "/__character-set", { id: character, patch: { voice_id: "m-calido" } });
    if (identity === "nonbinary") await post(SB, "/__character-set", { id: character, patch: { voice_id: "nb-claro" } });
    ids.push(character);
  }
  return { cookies: (await ctx.storageState()).cookies, api, uid, ids, close: () => ctx.browser().close() };
}

// Mide el formulario abierto: posición del encabezado y del campo Nombre respecto a la ventana.
const measure = (page) => page.evaluate(() => {
  const form = document.querySelector("[data-testid=edit-partner]");
  if (!form) return null;
  const h = form.querySelector("h2").getBoundingClientRect();
  const name = form.querySelector("input:not([type=radio])").getBoundingClientRect();
  const vh = window.visualViewport ? window.visualViewport.height : innerHeight;
  const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
  return { hTop: h.top, hBottom: h.bottom, nameTop: name.top, nameBottom: name.bottom, vh, scrollY, atEnd, focused: document.activeElement?.tagName ?? null, overflow: document.documentElement.scrollWidth > innerWidth };
});

// Espera a que el desplazamiento termine y guarda la trayectoria (un valor por fotograma).
const settle = (page) => page.evaluate(() => new Promise((done) => {
  const path = [scrollY];
  let still = 0;
  const tick = () => {
    const y = scrollY;
    if (y === path[path.length - 1]) still++; else { still = 0; path.push(y); }
    if (still >= 8 || path.length > 400) return done(path);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}));

(async () => {
  const A = await account(1);
  const browser = await chromium.launch();
  const VIEWPORTS = [
    ["320×568 (móvil pequeño)", { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
    ["360×740 Android", devices["Galaxy S9+"]],
    ["375×667 iPhone SE", devices["iPhone SE"]],
    ["390×844 iPhone", devices["iPhone 13"]],
    ["412×915 Pixel", devices["Pixel 7"]],
    ["430×932 iPhone Pro Max", devices["iPhone 14 Pro Max"]],
    ["600×960 móvil grande", { viewport: { width: 600, height: 960 }, isMobile: true, hasTouch: true }],
    ["768×1024 tableta", devices["iPad Mini"]],
    ["1280×800 escritorio", { viewport: { width: 1280, height: 800 } }],
    ["1440×900 escritorio", { viewport: { width: 1440, height: 900 } }],
  ];
  const report = [];

  for (const [label, opts] of VIEWPORTS) {
    const ctx = await browser.newContext({ ...opts, baseURL: BASE, extraHTTPHeaders: ORIGIN });
    await ctx.addCookies(A.cookies);
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.goto("/parejas");
    await page.waitForSelector("[data-card-actions]");
    await page.evaluate(() => Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; })))));

    // Para cada tarjeta: deja su botón «Editar» abajo del todo de la pantalla (el formulario quedaría fuera) y pulsa.
    for (const [i, pid] of A.ids.entries()) {
      const actions = page.locator(`[data-card-actions="${pid}"]`);
      const edit = actions.getByRole("button", { name: "Editar" });
      // Posición de partida: el botón visible justo en el borde inferior.
      await edit.evaluate((el) => {
        const r = el.getBoundingClientRect();
        window.scrollTo({ top: Math.max(0, scrollY + r.bottom - innerHeight + 8), behavior: "instant" });
      });
      await page.waitForTimeout(100);
      const startY = await page.evaluate(() => scrollY);
      if (opts.hasTouch) await edit.tap(); else await edit.click();
      await page.waitForSelector("[data-testid=edit-partner]");
      const path = await settle(page);
      const m = await measure(page);
      const moved = Math.abs(m.scrollY - startY);
      const monotonic = path.every((y, k) => k === 0 || y >= path[k - 1] - 0.5);
      // Válido: el encabezado queda arriba (≤48 px), o la página ya no puede bajar más, o el formulario se abrió
      // ya visible y no hacía falta moverse. En todos los casos, encabezado y Nombre enteros en pantalla.
      const visible = m.hTop >= 0 && m.nameBottom <= m.vh;
      const placed = (moved > 50 && m.hTop <= 48) || (moved > 50 && m.atEnd) || moved === 0;
      const how = moved === 0 ? "ya visible" : m.hTop <= 48 ? "arriba" : "fin de página";
      const ok = visible && placed && monotonic && m.focused !== "INPUT" && m.focused !== "TEXTAREA" && !m.overflow;
      report.push({ ancho: label, tarjeta: i + 1, desde: Math.round(startY), hasta: Math.round(m.scrollY), encabezado: Math.round(m.hTop), nombreAbajo: Math.round(m.nameBottom), alto: Math.round(m.vh), pasos: path.length, cómo: how, ok });
      check(`${label} · tarjeta ${i + 1}: al pulsar «Editar» la página baja sola hasta «Editar pareja» y el campo Nombre se ve entero, sin foco (sin teclado), en un solo sentido`,
        ok, `scroll ${Math.round(startY)}→${Math.round(m.scrollY)} encabezado ${m.hTop.toFixed(0)}px Nombre hasta ${m.nameBottom.toFixed(0)}/${m.vh}px foco=${m.focused} pasos=${path.length}`);
      if (SHOTS && i === 2 && [320, 390, 1280].includes(opts.viewport.width)) await page.screenshot({ path: `${SHOTS}/editar-${opts.viewport.width}.png` });

      // Cancelar: el formulario se cierra y la fila de botones de la tarjeta queda a la vista.
      await page.getByRole("button", { name: "Cancelar" }).click();
      await settle(page);
      const back = await actions.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, vh: innerHeight }; });
      check(`${label} · tarjeta ${i + 1}: «Cancelar» cierra el formulario y deja sus botones a la vista`,
        (await page.locator("[data-testid=edit-partner]").count()) === 0 && back.top >= 0 && back.bottom <= back.vh, `${back.top.toFixed(0)}–${back.bottom.toFixed(0)}/${back.vh}`);
    }

    // Formulario ya visible: abrir desde arriba del todo con la tarjeta 1 en pantalla no provoca saltos innecesarios
    // en pantallas altas (si el formulario ya se ve entero, no se mueve).
    if (opts.viewport.height >= 1000) {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.locator(`[data-card-actions="${A.ids[0]}"]`).getByRole("button", { name: "Editar" }).click();
      const path = await settle(page);
      const m = await measure(page);
      check(`${label}: si el formulario ya se ve, se queda visible (encabezado y Nombre en pantalla)`, m.hTop >= 0 && m.nameBottom <= m.vh, `pasos=${path.length}`);
      await page.getByRole("button", { name: "Cancelar" }).click();
    }
    check(`${label}: sin errores en la consola`, errors.length === 0, errors.join(" | "));
    await ctx.close();
  }
  console.table(report);

  // Contenido del formulario (390 px): toda la información visible, solo nombre y voz editables.
  const ctx = await browser.newContext({ ...devices["iPhone 13"], baseURL: BASE, extraHTTPHeaders: ORIGIN });
  await ctx.addCookies(A.cookies);
  const page = await ctx.newPage();
  await page.goto("/parejas");
  const [sandy] = A.ids;
  await page.locator(`[data-card-actions="${sandy}"]`).getByRole("button", { name: "Editar" }).tap();
  const form = page.getByTestId("edit-partner");
  await form.waitFor();
  const text = await form.innerText();
  check("contenido: secciones «Personalización» e «Identidad y apariencia»", /Personalización/i.test(text) && /Identidad y apariencia/i.test(text));
  check("contenido: género, edad y descripción física completa visibles", /Género\s*Mujer/.test(text) && /Edad\s*28 años/.test(text) && text.includes(APPEARANCE));
  check("contenido: la foto de perfil sigue en la tarjeta", await page.locator(`img[alt="Retrato de Sandy"]`).isVisible());
  check("contenido: aviso exacto bajo la información permanente", text.includes("La identidad y el aspecto de tu pareja se mantienen desde su creación. Para cambiarlos, tendrás que crear una pareja nueva."));
  check("contenido: solo Nombre (texto) y Voz (tarjetas) son editables", (await form.locator("input:not([type=radio]), textarea, select").count()) === 1 && (await form.locator("li[data-voice] input[type=radio]").count()) === 4 && (await page.getByTestId("partner-permanent").locator("input, textarea, select, [contenteditable]").count()) === 0);
  check("contenido: los datos permanentes no parecen campos deshabilitados (texto normal, sin [disabled])", (await form.locator("[disabled]:not(button)").count()) === 0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/editar-contenido-390.png`, fullPage: true });

  // Guardar nombre y voz: solo cambian ellos; confirmación discreta; nombre en el chat; voz aplicada en la siguiente nota.
  const before = await row(sandy);
  await form.locator("input:not([type=radio])").fill("Sandra");
  await form.locator('li[data-voice="f-alegre"] label').click();
  const reqBody = page.waitForRequest((r) => r.method() === "PATCH" && r.url().includes(`/api/partners/${sandy}`));
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  const sent = JSON.parse((await reqBody).postData() ?? "{}");
  const ok = page.getByTestId("partner-saved");
  await ok.waitFor({ timeout: 10000 });
  const after = await row(sandy);
  check("guardar: solo viajan nombre y voz", JSON.stringify(Object.keys(sent).sort()) === JSON.stringify(["name", "voiceId"]), JSON.stringify(sent));
  check("guardar: nombre y voz nuevos; identidad, edad, descripción y retrato intactos",
    after.name === "Sandra" && after.voice_id === "f-alegre" && after.identity === before.identity && after.age === before.age && after.appearance === before.appearance && after.portrait_path === before.portrait_path);
  const okBox = await ok.boundingBox();
  check("guardar: confirmación discreta visible en la tarjeta", /Se han guardado los cambios de Sandra/.test(await ok.innerText()) && okBox && okBox.y >= 0 && okBox.y + okBox.height <= 844, okBox ? `${okBox.y.toFixed(0)}` : "");
  check("guardar: el nombre se actualiza en la tarjeta", await page.getByText("Sandra", { exact: false }).first().isVisible());
  await page.goto(`/chat?p=${sandy}`);
  await page.waitForSelector("textarea");
  check("chat: la cabecera muestra el nombre nuevo", (await page.locator("header").innerText()).includes("Sandra"));
  const conv = await (await A.api.get(`${BASE}/api/companion?partner=${sandy}`)).json();
  check("chat: la conversación y la memoria se conservan", Array.isArray(conv.state?.messages) && Array.isArray(conv.state?.memory ?? []));
  await fetch(`${VEN}/__reset`);
  const r = await A.api.post(`${BASE}/api/chat`, { headers: ORIGIN, data: { partnerId: sandy, message: { id: crypto.randomUUID(), content: "Mándame un audio" } } });
  const vs = await get(VEN, "/__state");
  const voiceUsed = vs.speechReq?.at(-1)?.voice;
  check("voz: la siguiente nota usa la voz nueva (ElevenLabs «Alegre» de Mujer)", r.status() === 200 && voiceUsed === "1eHrpOW5l98cxiSRjbzJ", `${r.status()} ${voiceUsed}`);
  await ctx.close();

  // Servidor: ningún rasgo permanente se puede cambiar con peticiones directas.
  const attempts = [
    ["descripción física", { appearance: "Mujer rubia de ojos azules y pelo largo liso" }],
    ["identidad", { identity: "man" }],
    ["edad", { age: 45 }],
    ["retrato", { portraitPath: "otro/portrait.webp" }],
    ["campo desconocido", { hairColor: "rubio" }],
    ["nombre válido + descripción (todo o nada)", { name: "Otra", appearance: "Mujer rubia de ojos azules y pelo largo liso" }],
  ];
  const snap = await row(sandy);
  for (const [what, data] of attempts) {
    const res = await A.api.patch(`${BASE}/api/partners/${sandy}`, { headers: ORIGIN, data });
    const j = await res.json();
    check(`servidor: cambiar ${what} → 400 immutable_field`, res.status() === 400 && j.code === "immutable_field", `${res.status()} ${j.code}`);
  }
  const res2 = await A.api.patch(`${BASE}/api/partners/${sandy}`, { headers: ORIGIN, data: { voiceId: "m-grave" } });
  check("servidor: voz de otra identidad → 400", res2.status() === 400);
  check("servidor: tras los intentos la pareja no cambia", JSON.stringify(await row(sandy)) === JSON.stringify(snap));
  const ok2 = await A.api.patch(`${BASE}/api/partners/${sandy}`, { headers: ORIGIN, data: { name: "Sandy" } });
  check("servidor: cambiar solo el nombre sigue funcionando", ok2.status() === 200 && (await row(sandy)).name === "Sandy");

  await browser.close();
  await A.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
