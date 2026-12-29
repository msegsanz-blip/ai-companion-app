// E2E (SIMULADO) de la eliminación de parejas en «Mis parejas» sin desconfigurar la pantalla en móvil, tableta y escritorio.
// Causa del fallo: los campos de confirmación y edición tenían 14 px; iOS Safari amplía la página al enfocar un campo de
// menos de 16 px y no la devuelve al quitarlo, así que tras eliminar la pareja la página quedaba ampliada y con
// desplazamiento lateral. Se comprueba en cada paso: ancho del documento = ancho de la ventana (scrollWidth vs
// innerWidth), ningún elemento fuera de la pantalla, escala 1, todos los campos de texto ≥ 16 px (sin ampliación de iOS),
// foco fuera del campo eliminado, contador actualizado sin recargar, navegación y menú de perfil intactos.
// Motor: Chromium con emulación de dispositivos (no es Safari ni Samsung Internet reales).
// Uso: PORTRAIT=<webp> node tests/e2e/partner-delete-viewport-e2e.js [capturas]
const { request, chromium, devices } = require("playwright");
const fs = require("fs");
const SHOTS = process.argv[2];
const BASE = process.env.BASE ?? "http://localhost:3100";
const SB = "http://127.0.0.1:3904";
const ORIGIN = new URL(BASE).origin;
const PORTRAIT = fs.readFileSync(process.env.PORTRAIT).toString("base64");
let pass = 0, fail = 0, ip = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})).json();
const mobile = (w, h) => ({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const DEVICES = [
  ["320", mobile(320, 640)],
  ["360", mobile(360, 740)],
  ["375", devices["iPhone 8"]],
  ["390", devices["iPhone 13"]],
  ["430", devices["iPhone 14 Pro Max"]],
  ["Pixel 7", devices["Pixel 7"]],
  ["tableta 768", devices["iPad Mini"]],
  ["escritorio 1280", { viewport: { width: 1280, height: 860 } }],
];

async function account(tag, names) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.55.0.${++ip}` } });
  const email = `del-${tag.replace(/\W/g, "").toLowerCase()}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  await api.post("/api/auth/verify", { data: { email, code: (await sb("/__state")).codes[email], acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  await sb(`/__plan?user=${uid}&id=premium`);
  const ids = {};
  for (const name of names) ids[name] = (await sb(`/__seed?user=${uid}`, { user: uid, name, portrait: PORTRAIT })).character;
  return { api, uid, ids };
}

/** Geometría de la página: ancho del documento frente a la ventana, elementos fuera de pantalla y campos de texto. */
const layout = (page) =>
  page.evaluate(() => {
    const vw = window.innerWidth;
    const clipped = (el) => { for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === "hidden" || o === "clip") { const r = p.getBoundingClientRect(); if (r.right <= vw + 0.5 && r.left >= -0.5) return true; } } return false; };
    const visible = [...document.querySelectorAll("body *")].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden");
    const outside = visible
      .map((e) => ({ e, r: e.getBoundingClientRect() }))
      // El logotipo es la excepción documentada (src/components/kascai/logo.tsx): su margen transparente asoma 3 px por
      // la izquierda, sin clics y sin crear desplazamiento (a la izquierda del documento no se puede desplazar).
      .filter(({ e, r }) => r.width > 0 && (r.right > vw + 0.5 || r.left < -0.5) && !clipped(e) && !e.closest("a[aria-label='Kascai, inicio']"))
      .slice(0, 4)
      .map(({ e, r }) => `${e.tagName.toLowerCase()}${e.dataset.testid ? `[${e.dataset.testid}]` : ""} ${Math.round(r.left)}→${Math.round(r.right)}`);
    const fields = visible
      .filter((e) => e.matches("input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file]), textarea, select"))
      .map((e) => ({ name: e.getAttribute("aria-label") ?? e.closest("label")?.innerText.split("\n")[0] ?? e.tagName, size: parseFloat(getComputedStyle(e).fontSize) }));
    return { sw: document.documentElement.scrollWidth, bw: document.body.scrollWidth, vw, scale: window.visualViewport?.scale ?? 1, outside, fields, active: document.activeElement?.tagName ?? null, activeConnected: document.activeElement?.isConnected ?? false };
  });
function fits(g) { return g.sw <= g.vw && g.bw <= g.vw && g.outside.length === 0 && g.scale === 1; }
const small = (g) => g.fields.filter((f) => f.size < 16);
const detail = (g) => `doc ${g.sw}/${g.vw} · escala ${g.scale}${g.outside.length ? ` · fuera: ${g.outside.join(", ")}` : ""}${small(g).length ? ` · campos <16px: ${small(g).map((f) => `${f.name}=${f.size}`).join(", ")}` : ""}`;

(async () => {
  const b = await chromium.launch();
  for (const [label, dev] of DEVICES) {
    const acc = await account(label, ["Ana", "Bea", "Carla"]);
    const ctx = await b.newContext({ ...dev, baseURL: BASE });
    await ctx.addCookies((await acc.api.storageState()).cookies);
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(e.message));
    let loads = 0;
    page.on("load", () => loads++);
    await page.goto("/parejas");
    await page.getByTestId("partners-count").waitFor({ timeout: 15000 });
    await page.waitForTimeout(400);
    const g0 = await layout(page);
    check(`${label} antes de eliminar: la página cabe en la pantalla`, fits(g0), detail(g0));

    // Editar (mismo tipo de campos que la confirmación): ≥ 16 px para que iOS no amplíe la página. Solo el nombre es un
    // campo de texto (la descripción física se muestra en modo lectura).
    const ana = page.locator("main:visible ul > li", { hasText: "Ana" });
    await ana.getByRole("button", { name: "Editar" }).click();
    await ana.locator("input").first().focus();
    const gEdit = await layout(page);
    check(`${label} «Editar»: campos de texto ≥ 16 px (sin ampliación al enfocar) y sin desbordamiento`, fits(gEdit) && gEdit.fields.length >= 1 && small(gEdit).length === 0, detail(gEdit));
    await ana.getByRole("button", { name: "Editar" }).click();

    // Confirmación de eliminación: escribir el nombre con el campo enfocado.
    const bea = page.locator("main:visible ul > li", { hasText: "Bea" });
    await bea.getByRole("button", { name: "Eliminar" }).click();
    const field = bea.getByLabel("Para confirmar, escribe «Bea»");
    await field.click();
    await field.pressSequentially("Bea");
    const g1 = await layout(page);
    check(`${label} durante la confirmación: campo ≥ 16 px y la página cabe en la pantalla`, fits(g1) && g1.fields.length === 1 && small(g1).length === 0, detail(g1));
    if (SHOTS && ["320", "390"].includes(label)) await page.screenshot({ path: `${SHOTS}/eliminar-confirmacion-${label}.png` });

    // Eliminar: la lista se actualiza sin recargar, el foco no queda en el campo eliminado.
    const loadsBefore = loads;
    await bea.getByRole("button", { name: "Eliminar a Bea" }).click();
    await page.getByText("Bea se ha eliminado").waitFor({ timeout: 15000 });
    const g2 = await layout(page);
    check(`${label} inmediatamente después: la página cabe en la pantalla (escala 1)`, fits(g2), detail(g2));
    check(`${label} después: el foco no se queda en el campo eliminado`, g2.activeConnected && g2.active !== "INPUT", `${g2.active} conectado=${g2.activeConnected}`);
    await page.waitForTimeout(500);
    const count = (await page.getByTestId("partners-count").innerText()).trim();
    const g3 = await layout(page);
    check(`${label} contador actualizado sin recargar («· 2 de 3») y dos tarjetas`, count === "· 2 de 3" && (await page.locator("main:visible ul > li").count()) === 2 && loads === loadsBefore, `${count} · recargas ${loads - loadsBefore}`);
    check(`${label} tras actualizar el contador: tarjetas, imágenes y botones dentro de la pantalla`, fits(g3), detail(g3));
    if (SHOTS && ["320", "390", "Pixel 7", "escritorio 1280"].includes(label)) await page.screenshot({ path: `${SHOTS}/eliminar-despues-${label}.png`, fullPage: true });

    // Menú de perfil y navegación siguen funcionando.
    await page.locator("header:visible button[aria-label='Tu cuenta']").click();
    const menuOk = await page.getByRole("menuitem", { name: "Cerrar sesión" }).isVisible();
    await page.keyboard.press("Escape");
    check(`${label} menú de perfil operativo tras eliminar`, menuOk);
    await page.goto("/planes");
    await page.waitForTimeout(600);
    await page.goBack();
    await page.getByTestId("partners-count").waitFor({ timeout: 15000 });
    await page.waitForTimeout(400);
    const g4 = await layout(page);
    check(`${label} tras ir a otra página y volver: «· 2 de 3» y la página cabe en la pantalla`, (await page.getByTestId("partners-count").innerText()).trim() === "· 2 de 3" && fits(g4), detail(g4));

    // Eliminar todas: con la última, el flujo acordado lleva a /crear.
    for (const name of ["Ana", "Carla"]) {
      const card = page.locator("main:visible ul > li", { hasText: name });
      await card.getByRole("button", { name: "Eliminar" }).click();
      await card.getByLabel(`Para confirmar, escribe «${name}»`).fill(name);
      await card.getByRole("button", { name: `Eliminar a ${name}` }).click();
      if (name === "Ana") await page.getByText("Ana se ha eliminado").waitFor({ timeout: 15000 });
    }
    await page.waitForURL(/\/crear$/, { timeout: 15000 });
    await page.waitForTimeout(800);
    const g5 = await layout(page);
    check(`${label} al eliminar la última pareja: /crear, que cabe en la pantalla con campos ≥ 16 px`, fits(g5) && small(g5).length === 0, detail(g5));
    check(`${label} sin errores de JavaScript`, errs.length === 0, errs.slice(0, 2).join(" | "));
    await ctx.close();
  }
  // Resto de formularios con campos de texto (misma regla de iOS): edad, acceso, cuenta, chat y crear pareja.
  {
    const acc = await account("forms", ["Ana"]);
    const ctx = await b.newContext({ ...devices["iPhone 13"], baseURL: BASE });
    const page = await ctx.newPage();
    const audit = async (label, min = 1) => {
      const g = await layout(page);
      check(`formularios 390: ${label} — campos de texto ≥ 16 px y sin desbordamiento`, g.fields.length >= min && small(g).length === 0 && fits(g), `${g.fields.map((f) => `${f.name}=${f.size}`).join(", ")} · ${detail(g)}`);
    };
    await page.goto("/verificar-edad");
    await audit("verificación de edad", 3);
    await ctx.addCookies((await acc.api.storageState()).cookies.filter((c) => !/^sb-/.test(c.name)));
    await page.goto("/acceder?modo=entrar");
    await page.click("text=Continuar con correo electrónico");
    await audit("acceso con correo");
    await ctx.addCookies((await acc.api.storageState()).cookies);
    await page.goto("/cuenta");
    await page.getByRole("button", { name: "Quiero eliminar mi cuenta" }).click();
    await page.getByText("Para confirmar, escribe").waitFor();
    await audit("confirmación de eliminación de cuenta");
    await page.goto(`/chat?p=${acc.ids.Ana}`);
    await page.getByLabel("Mensaje para Ana").waitFor({ timeout: 15000 });
    await audit("composición del chat");
    await ctx.close();
  }

  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log("FAIL excepción:", String(e.message).split("\n")[0]); process.exit(1); });
