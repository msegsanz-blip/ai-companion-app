// E2E de la puerta de edad y los consentimientos (fase 1 UX), SIMULADO: app real (next start) + Supabase simulado.
// Uso: node tests/e2e/age-gate-e2e.js [http://localhost:3100]
// Opcional: AXE_PATH=/ruta/a/axe.min.js para la comprobación de accesibilidad.
const fs = require("fs");
const { chromium, devices } = require("playwright");
const BASE = process.argv[2] ?? "http://localhost:3100";
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const ORIGIN = { Origin: new URL(BASE).origin };

async function pick(p, d, m, y) {
  await p.selectOption("select[aria-label=Día]", String(d));
  await p.selectOption("select[aria-label=Mes]", String(m));
  await p.selectOption("select[aria-label=Año]", String(y));
}

(async () => {
  const b = await chromium.launch();
  const errs = [];

  // 1. Formulario: estado inicial, validación de fecha y textos
  const ctx = await b.newContext({ ...devices["iPhone SE"], extraHTTPHeaders: ORIGIN });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(BASE + "/crear");
  check("ruta privada sin edad → puerta de edad con next", /\/verificar-edad\?next=%2Fcrear/.test(p.url()), p.url());
  const submit = p.locator("button[type=submit]");
  check("«Continuar» deshabilitado al inicio", await submit.isDisabled());
  check("tres selectores de fecha (día, mes, año)", (await p.locator("select").count()) === 3 && (await p.locator("input[type=date]").count()) === 0);
  const years = await p.locator("select[aria-label=Año] option").allInnerTexts();
  check("años desde el actual hacia atrás", years[1] === String(new Date().getFullYear()), years.slice(0, 3).join(","));
  const body = await p.locator("body").innerText();
  check("sin texto de verificación «provisional» ni de proveedor", !/provisional|proveedor/i.test(body));
  check("normas de contenido enlazadas en la casilla", (await p.locator("label a[href='/legal/contenido']").count()) === 1);
  check("términos y privacidad enlazados (se aceptan al crear la cuenta)", (await p.locator("a[href='/legal/terminos']").count()) === 1 && (await p.locator("a[href='/legal/privacidad']").count()) === 1);
  await pick(p, 31, 4, 1990);
  check("31 de abril: aviso «Esa fecha no existe»", (await p.locator("text=Esa fecha no existe").count()) === 1);
  for (const c of await p.$$("input[type=checkbox]")) await c.check();
  check("fecha inexistente: «Continuar» sigue deshabilitado", await submit.isDisabled());
  await pick(p, 1, 5, 1990);
  check("fecha válida + casillas: «Continuar» habilitado y sin aviso", !(await submit.isDisabled()) && (await p.locator("text=Esa fecha no existe").count()) === 0);
  await p.locator("input[type=checkbox]").first().uncheck();
  check("sin la declaración +18: deshabilitado", await submit.isDisabled());
  await p.locator("input[type=checkbox]").first().check();
  await submit.click();
  await p.waitForURL(/\/acceder/);
  check("adulto → continúa a /acceder con next", p.url().includes("next=%2Fcrear"), p.url());
  check("/acceder: una sola aceptación con términos, privacidad y normas", (await p.locator("label:has(input[type=checkbox]) a").count()) === 3);
  await ctx.close();

  // 2. Menor: bloqueo persistente y puerta de edad cerrada
  const ctx2 = await b.newContext({ ...devices["Pixel 7"], extraHTTPHeaders: ORIGIN });
  const p2 = await ctx2.newPage();
  p2.on("pageerror", (e) => errs.push(e.message));
  await p2.goto(BASE + "/verificar-edad");
  const now = new Date();
  await pick(p2, now.getDate(), now.getMonth() + 1, now.getFullYear() - 17);
  for (const c of await p2.$$("input[type=checkbox]")) await c.check();
  await p2.click("button[type=submit]");
  await p2.waitForURL(/\/bloqueado/);
  check("17 años → /bloqueado", true);
  await p2.goto(BASE + "/verificar-edad");
  check("tras el bloqueo, /verificar-edad lleva a /bloqueado", p2.url().endsWith("/bloqueado"), p2.url());
  const retry = await p2.request.post(BASE + "/api/verificar-edad", { data: { birthdate: "1990-05-01", declareAdult: true, acceptRules: true } });
  check("tras el bloqueo, la API no emite el acceso aunque la fecha sea adulta", retry.status() === 403 && (await retry.json()).error === "underage");
  check("…y no deja cookie de edad", !(await ctx2.cookies()).some((c) => c.name === "age_verified"));
  await p2.goto(BASE + "/crear");
  check("tras el bloqueo, /crear → /bloqueado", p2.url().endsWith("/bloqueado"));
  await ctx2.close();

  // 3. API: campos obligatorios y compatibilidad con el nombre anterior
  const api = await (await b.newContext({ extraHTTPHeaders: ORIGIN })).request;
  const noDeclare = await api.post(BASE + "/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptRules: true } });
  check("sin declaración +18: 400", noDeclare.status() === 400);
  const noRules = await api.post(BASE + "/api/verificar-edad", { data: { birthdate: "1990-05-01", declareAdult: true } });
  check("sin normas de contenido: 400", noRules.status() === 400);
  const legacy = await api.post(BASE + "/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  check("nombre anterior (acceptTerms) aceptado", legacy.status() === 200);
  const bad = await api.post(BASE + "/api/verificar-edad", { data: { birthdate: "1990-02-31", declareAdult: true, acceptRules: true } });
  check("fecha inexistente en la API: rechazada", bad.status() === 400, String(bad.status()));

  // 4. Páginas legales
  for (const doc of ["terminos", "privacidad", "cookies", "contenido", "contratacion"]) {
    const r = await api.get(`${BASE}/legal/${doc}`);
    check(`/legal/${doc}: 200`, r.status() === 200);
  }
  // Un documento inexistente muestra la página «no encontrada». El código 404 en la primera visita depende de la
  // gestión de 404 (fase 5, UX-021/031): con cacheComponents, el primer acceso puede responder 200 en streaming.
  const missing = await api.get(BASE + "/legal/otro");
  check("/legal/otro: página no encontrada", missing.status() === 404 || /could not be found|no encontrad/i.test(await missing.text()), String(missing.status()));

  // 5. Diseño en 320–1440 y accesibilidad
  const axeSrc = process.env.AXE_PATH && fs.existsSync(process.env.AXE_PATH) ? fs.readFileSync(process.env.AXE_PATH, "utf8") : null;
  for (const [w, h] of [[320, 568], [375, 667], [390, 844], [430, 932], [768, 1024], [1440, 900], [568, 320]]) {
    const c = await b.newContext({ viewport: { width: w, height: h }, isMobile: w < 768, hasTouch: w < 768 });
    const pg = await c.newPage();
    await pg.goto(BASE + "/verificar-edad");
    const m = await pg.evaluate(() => {
      const sel = [...document.querySelectorAll("select")];
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        minH: Math.min(...sel.map((s) => s.getBoundingClientRect().height)),
        font: Math.min(...sel.map((s) => parseFloat(getComputedStyle(s).fontSize))),
        btnH: document.querySelector("button[type=submit]").getBoundingClientRect().height,
      };
    });
    check(`${w}x${h}: sin desbordamiento, selectores ≥44 px y ≥16 px, botón ≥44 px`, !m.overflow && m.minH >= 44 && m.font >= 16 && m.btnH >= 44, JSON.stringify(m));
    if (process.env.SHOTS) await pg.screenshot({ path: `${process.env.SHOTS}/edad-${w}x${h}.png`, fullPage: true });
    if (axeSrc && (w === 390 || w === 1440)) {
      await pg.addScriptTag({ content: axeSrc });
      const v = await pg.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })).violations.map((x) => x.id));
      check(`axe ${w}: sin violaciones en /verificar-edad`, v.length === 0, v.join(","));
      await pg.goto(BASE + "/legal/contenido");
      await pg.addScriptTag({ content: axeSrc });
      const v2 = await pg.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })).violations.map((x) => x.id));
      check(`axe ${w}: sin violaciones en /legal/contenido`, v2.length === 0, v2.join(","));
    }
    await c.close();
  }

  check("sin errores de JavaScript", errs.length === 0, errs.join(" | "));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
