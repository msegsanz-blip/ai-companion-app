// E2E (SIMULADO) del desplazamiento al generar el retrato en /crear (móvil, iPhone, escritorio, movimiento reducido).
// - Al pulsar «Generar retrato», la tarjeta «Creando su retrato…» se centra en la zona visible UNA sola vez (sin
//   desplazamientos repetidos), con animación suave (o instantánea con «reducir movimiento»), y se cierra el teclado.
// - Al llegar el retrato, se ven el retrato y, si cabe, «Confirmar»; si falla, el aviso de error.
// - Si la persona se desplaza por su cuenta durante la generación, no se fuerza ningún desplazamiento más.
// - En escritorio la tarjeta ya se ve (columna lateral): no se mueve nada. Sin saltos de diseño en la tarjeta.
// La respuesta de /api/companion/portrait se retrasa (o se hace fallar) en el navegador; Venice y Supabase simulados.
// Uso: node tests/e2e/create-portrait-scroll-e2e.js [carpeta de capturas]
const { chromium, devices } = require("playwright");
const BASE = process.env.BASE ?? "http://localhost:3100";
const SB = process.env.SB ?? "http://127.0.0.1:3904";
const SHOTS = process.argv[2] ?? null;
const ORIGIN = { Origin: new URL(BASE).origin };
const DELAY = Number(process.env.PORTRAIT_DELAY_MS ?? 2500);
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path) => (await fetch(SB + path)).json();

// Registra cada desplazamiento programático (scrollBy/scrollTo/scrollIntoView) con su comportamiento.
const SPY = () => {
  window.__scrolls = [];
  for (const [obj, name] of [[window, "scrollBy"], [window, "scrollTo"], [Element.prototype, "scrollBy"], [Element.prototype, "scrollTo"], [Element.prototype, "scrollIntoView"]]) {
    const orig = obj[name];
    obj[name] = function (...a) { window.__scrolls.push({ name, behavior: a[0]?.behavior ?? "auto", top: a[0]?.top, t: performance.now() }); return orig.apply(this, a); };
  }
};

async function signup(ctx, email) {
  const api = ctx.request;
  await api.post(`${BASE}/api/verificar-edad`, { headers: ORIGIN, data: { birthdate: "1990-05-01", declareAdult: true, acceptRules: true } });
  await api.post(`${BASE}/api/auth/otp`, { headers: ORIGIN, data: { email, acceptTerms: true } });
  await api.post(`${BASE}/api/auth/verify`, { headers: ORIGIN, data: { email, code: (await sb("/__state")).codes[email], acceptTerms: true } });
}

/** Geometría de la tarjeta frente a la zona visible real (visualViewport). */
const geo = (p) => p.evaluate(() => {
  const box = document.querySelector("[data-testid=portrait-box]").getBoundingClientRect();
  const vv = window.visualViewport;
  const se = document.scrollingElement;
  const confirm = document.querySelector("[data-testid=portrait-confirm]")?.getBoundingClientRect() ?? null;
  const alert = document.querySelector("[role=alert]")?.getBoundingClientRect() ?? null;
  return {
    top: box.top, bottom: box.bottom, h: box.height, center: (box.top + box.bottom) / 2,
    vTop: vv.offsetTop, vH: vv.height, y: se.scrollTop, maxY: se.scrollHeight - se.clientHeight,
    confirm: confirm && { top: confirm.top, bottom: confirm.bottom },
    alert: alert && { top: alert.top, bottom: alert.bottom },
    active: document.activeElement?.tagName,
    loading: !!document.querySelector("[data-testid=portrait-box] [role=status]"),
  };
});

async function run(b, label, ctxOpts, { fail: failIt = false, manual = false, reduced = false } = {}) {
  const ctx = await b.newContext({ ...ctxOpts, reducedMotion: reduced ? "reduce" : "no-preference", extraHTTPHeaders: { ...ORIGIN, "x-forwarded-for": `10.92.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
  await signup(ctx, `scroll-${label.replace(/\W+/g, "").toLowerCase()}-${Date.now()}@test.local`);
  await ctx.addInitScript(SPY);
  const p = await ctx.newPage();
  await p.route("**/api/companion/portrait", async (route) => {
    await new Promise((r) => setTimeout(r, DELAY));
    if (failIt) return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "internal", message: "Error simulado" }) });
    return route.fulfill({ response: await route.fetch() });
  });
  await p.goto(BASE + "/crear");
  await p.waitForSelector("text=¿Cómo es?", { timeout: 30000 }).catch(async (e) => { console.log(p.url(), (await p.locator("body").innerText()).slice(0, 300)); throw e; });
  await p.fill('input[placeholder="Ej. Nora"]', "Lucy");
  await p.click('label:has-text("Mujer")');
  await p.selectOption("select", "24");
  await p.fill("textarea", "Mujer morena, pelo ondulado, ojos verdes, sonrisa traviesa");
  await p.focus("textarea"); // como en el móvil: el teclado abierto al pulsar el botón
  const before = await geo(p);
  await p.evaluate(() => (window.__scrolls = []));
  await p.getByRole("button", { name: "Generar retrato" }).click();
  await p.waitForSelector("[data-testid=portrait-box] [role=status]");
  if (manual) {
    // La persona arrastra la página hacia arriba nada más pulsar (antes y durante el centrado).
    await p.waitForTimeout(30);
    await p.evaluate(() => { window.dispatchEvent(new Event("touchmove")); window.__manualAt = window.__scrolls.length; window.scrollTo({ top: 0, behavior: "instant" }); });
  }
  await p.waitForTimeout(1200); // animación terminada
  const during = await geo(p);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/retrato-${label.replace(/\W+/g, "-")}-generando.png` });
  await p.waitForTimeout(600);
  const still = await geo(p);
  const ownDuring = (await p.evaluate(() => window.__scrolls.length)) - (manual ? 1 : 0);
  await p.waitForFunction(() => !document.querySelector("[data-testid=portrait-box] [role=status]"), null, { timeout: DELAY + 30000 });
  await p.waitForTimeout(1000);
  const after = await geo(p);
  const allScrolls = await p.evaluate(() => window.__scrolls);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/retrato-${label.replace(/\W+/g, "-")}-${failIt ? "error" : "resultado"}.png` });

  check(`${label}: la tarjeta no cambia de tamaño al empezar (sin saltos de diseño)`, Math.abs(before.h - during.h) < 1, `${before.h}→${during.h}`);
  check(`${label}: el teclado se cierra (el campo pierde el foco)`, during.active !== "TEXTAREA" && during.active !== "INPUT", during.active);
  check(`${label}: un solo desplazamiento durante la generación (sin repeticiones)`, still.y === during.y && ownDuring <= 1, `llamadas=${ownDuring} y=${during.y}→${still.y}`);
  if (manual) {
    // Después del gesto de la persona (su scrollTo simulado), ningún desplazamiento automático más, tampoco al terminar.
    const at = await p.evaluate(() => window.__manualAt);
    const afterManual = allScrolls.slice(at + 1);
    check(`${label}: se respeta el desplazamiento manual (ni durante ni al llegar el retrato se vuelve a mover)`, afterManual.length === 0 && during.y === after.y && during.y < 5, `y=${during.y}/${after.y} posteriores=${JSON.stringify(afterManual.map((s) => s.name))}`);
  } else if (ctxOpts.viewport.width >= 768) {
    check(`${label}: en escritorio la tarjeta ya se ve entera: no se desplaza`, before.y === during.y && allScrolls.length === 0 && during.top >= during.vTop && during.bottom <= during.vTop + during.vH, `y=${before.y}→${during.y}`);
  } else {
    const fits = during.h <= during.vH - 32;
    const centred = Math.abs(during.center - (during.vTop + during.vH / 2)) < 24 || during.y >= during.maxY - 1;
    check(`${label}: la tarjeta «Creando su retrato…» queda entera y centrada en la zona visible`, during.top >= during.vTop - 1 && during.bottom <= during.vTop + during.vH + 1 && (fits ? centred : Math.abs(during.top - during.vTop - 16) < 4), `top=${Math.round(during.top)} bottom=${Math.round(during.bottom)} vH=${Math.round(during.vH)} y=${during.y}/${during.maxY}`);
    check(`${label}: la pantalla se movió (antes la tarjeta quedaba fuera)`, before.bottom > before.vH && during.y > before.y, `antes bottom=${Math.round(before.bottom)} vH=${before.vH}`);
    const first = allScrolls[0];
    check(`${label}: animación ${reduced ? "instantánea (reducir movimiento)" : "suave"}`, first && first.behavior === (reduced ? "auto" : "smooth"), JSON.stringify(first));
    if (failIt) {
      check(`${label}: si falla, el aviso de error queda a la vista`, after.alert && after.alert.top >= after.vTop - 1 && after.alert.bottom <= after.vTop + after.vH + 1, JSON.stringify(after.alert));
    } else {
      check(`${label}: con el retrato, se ve su parte superior y la pantalla no salta hacia arriba`, after.top >= after.vTop - 1 && after.y >= during.y - 1, `top=${Math.round(after.top)} y=${during.y}→${after.y}`);
      const confirmFits = after.confirm && after.confirm.bottom - after.top <= after.vH - 32;
      check(`${label}: «Confirmar» a la vista si cabe con el retrato; si no, el retrato arriba del todo`, confirmFits ? after.confirm.bottom <= after.vTop + after.vH + 1 : Math.abs(after.top - after.vTop - 16) < 4 || after.y >= after.maxY - 1, `confirm=${JSON.stringify(after.confirm)} top=${Math.round(after.top)} vH=${after.vH}`);
      check(`${label}: tras el resultado, como mucho un desplazamiento más`, allScrolls.length <= 2, String(allScrolls.length));
    }
  }
  await ctx.close();
}

(async () => {
  const b = await chromium.launch();
  const iphone = (d) => { const { defaultBrowserType, ...o } = devices[d]; void defaultBrowserType; return o; };
  await run(b, "iPhone 13 (390x664)", iphone("iPhone 13"));
  await run(b, "iPhone SE (320x568)", { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await run(b, "iPhone 15 Pro Max PWA (430x932)", { viewport: { width: 430, height: 932 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await run(b, "iPhone 13 movimiento reducido", iphone("iPhone 13"), { reduced: true });
  await run(b, "iPhone 13 desplazamiento manual", iphone("iPhone 13"), { manual: true });
  await run(b, "iPhone 13 error", iphone("iPhone 13"), { fail: true });
  await run(b, "Escritorio (1280x800)", { viewport: { width: 1280, height: 800 } });
  await b.close();
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FAIL excepción:", e.message); process.exit(1); });
