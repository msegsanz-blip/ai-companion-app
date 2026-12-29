// E2E (SIMULADO) del encabezado de «Mis parejas»: «Mis parejas · N de M · <plan>». El plan y el límite salen del
// sistema de suscripciones (account_entitlement + tabla plans del Supabase simulado), nunca de valores fijos: prueba
// gratuita, Basic, Premium, sin suscripción (credits_only), límite especial y cambio de plan con la página abierta.
// Responsive de 320 px a escritorio, sin cortes ni desbordamiento horizontal. Sin coste.
// Uso: PORTRAIT=<webp> node tests/e2e/partners-plan-e2e.js [shotsDir] [app] [supabase-fake]
const { chromium, devices } = require("playwright");
const fs = require("fs");
const SHOTS = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const ORIGIN = { Origin: new URL(BASE).origin };
const post = async (p, body) => (await fetch(SB + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) })).json();
const get = async (p) => (await fetch(SB + p)).json();
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };

(async () => {
  const browser = await chromium.launch();
  const ctx0 = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "10.93.0.1" } });
  const api = ctx0.request;
  const email = `plan-${Date.now()}@test.local`;
  await api.post(`${BASE}/api/verificar-edad`, { headers: ORIGIN, data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post(`${BASE}/api/auth/otp`, { headers: ORIGIN, data: { email, acceptTerms: true } });
  const code = (await get("/__state")).codes[email];
  await api.post(`${BASE}/api/auth/verify`, { headers: ORIGIN, data: { email, code, acceptTerms: true } });
  const uid = (await get("/__state")).users.find((u) => u.email === email).id;
  await post("/__seed", { user: uid, portrait: fs.readFileSync(process.env.PORTRAIT).toString("base64"), name: "Sandy", identity: "woman" });
  const cookies = (await ctx0.storageState()).cookies;

  const ctx = await browser.newContext({ ...devices["iPhone 13"], baseURL: BASE, extraHTTPHeaders: ORIGIN });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  const header = async () => {
    await page.waitForSelector("[data-testid=partners-count]");
    return {
      h1: (await page.locator("h1").innerText()).replace(/\s+/g, " ").replace(/\s*·\s*/g, " · ").trim(),
      plan: (await page.getByTestId("partners-plan").count()) ? (await page.getByTestId("partners-plan").innerText()).trim() : null,
    };
  };
  // Lo que dice el servidor (fuente de verdad) para comparar con la pantalla.
  const server = async () => (await (await ctx.request.get("/api/partners")).json());

  // 1. Prueba gratuita (cuenta nueva).
  await page.goto("/parejas");
  let h = await header();
  let s = await server();
  check("prueba gratuita: «Mis parejas · 1 de <límite del servidor> · Prueba gratuita»", s.state === "trial" && h.h1 === `Mis parejas · 1 de ${s.planLimit} · Prueba gratuita`, h.h1);

  // 2. Basic y 3. Premium: nombre y límite de la tabla de planes.
  for (const [id, name] of [["basic", "Basic"], ["premium", "Premium"]]) {
    await fetch(`${SB}/__plan?user=${uid}&id=${id}`);
    await page.reload();
    h = await header();
    s = await server();
    check(`${name}: el servidor devuelve el nombre del plan («${s.planName}») y el límite (${s.planLimit})`, s.state === "plan" && s.planName === name);
    check(`${name}: «Mis parejas · 1 de ${s.planLimit} · ${name}»`, h.h1 === `Mis parejas · 1 de ${s.planLimit} · ${name}`, h.h1);
  }

  // 4. Límite especial (p. ej. una regla temporal del sistema de permisos): el contador sigue al servidor.
  await fetch(`${SB}/__partnerlimit?user=${uid}&limit=5`);
  await page.reload();
  h = await header();
  check("límite especial: el contador muestra el límite vigente del servidor (5) con el plan", h.h1 === "Mis parejas · 1 de 5 · Premium", h.h1);

  // 5. Cambio de suscripción con la página abierta (otra pestaña / portal): al volver, se actualiza sin recargar.
  await fetch(`${SB}/__plan?user=${uid}&id=basic`);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForFunction(() => document.querySelector("[data-testid=partners-plan]")?.textContent?.includes("Basic"), null, { timeout: 10000 }).catch(() => {});
  h = await header();
  check("cambio de plan con la página abierta: se actualiza al volver a ella (Premium → Basic)", h.plan === "· Basic", h.h1);

  // 6. Sin suscripción (prueba ya usada, sin plan): reglas de credits_only.
  await fetch(`${SB}/__plan?user=${uid}&id=none&closed=1`);
  await page.reload();
  h = await header();
  s = await server();
  check("sin suscripción: «· Sin suscripción» y el límite de credits_only del servidor", s.state === "credits_only" && h.h1 === `Mis parejas · 1 de ${s.planLimit} · Sin suscripción`, h.h1);

  // 7. Responsive: el texto secundario se adapta sin cortarse ni desbordar (Premium y el texto más largo).
  await fetch(`${SB}/__plan?user=${uid}&id=premium`);
  const sizes = [[320, 568], [360, 740], [375, 667], [390, 844], [412, 915], [768, 1024], [1280, 800]];
  for (const label of ["Premium", "Prueba gratuita"]) {
    if (label === "Prueba gratuita") {
      await fetch(`${SB}/__plan?user=${uid}&id=none&closed=0`);
    }
    for (const [w, hh] of sizes) {
      const c = await browser.newContext({ viewport: { width: w, height: hh }, isMobile: w < 768, hasTouch: w < 768, baseURL: BASE, extraHTTPHeaders: ORIGIN });
      await c.addCookies(cookies);
      const p = await c.newPage();
      await p.goto("/parejas");
      await p.waitForSelector("[data-testid=partners-plan]");
      const m = await p.evaluate(() => {
        const r = (sel) => document.querySelector(sel).getBoundingClientRect();
        const plan = r("[data-testid=partners-plan]"), count = r("[data-testid=partners-count]"), h1 = r("h1");
        const fs = (sel) => parseFloat(getComputedStyle(document.querySelector(sel)).fontSize);
        const el = document.querySelector("[data-testid=partners-plan]");
        return {
          overflow: document.documentElement.scrollWidth > innerWidth,
          inside: plan.left >= 0 && plan.right <= innerWidth && count.right <= innerWidth,
          clipped: el.scrollWidth > el.clientWidth + 1,
          secondary: fs("[data-testid=partners-plan]") < fs("h1"),
          h1Lines: Math.round(h1.height),
          text: document.querySelector("h1").innerText.replace(/\s+/g, " "),
        };
      });
      check(`${label} a ${w}px: sin cortes ni desbordamiento; título protagonista y plan en letra secundaria`, !m.overflow && m.inside && !m.clipped && m.secondary && m.text.includes(label), JSON.stringify(m));
      if (SHOTS && (w === 320 || w === 390 || w === 1280)) await p.screenshot({ path: `${SHOTS}/parejas-plan-${label.replace(/\s/g, "")}-${w}.png`, clip: { x: 0, y: 0, width: w, height: Math.min(hh, 260) } });
      await c.close();
    }
  }

  // 8. La tarjeta de pareja y «Crear pareja» no cambian (siguen presentes con su texto).
  await page.reload();
  await page.waitForSelector("[data-card-actions]");
  check("tarjeta y botones de la pareja intactos", (await page.getByRole("button", { name: "Editar" }).count()) === 1 && (await page.getByRole("link", { name: "Chatear" }).count()) + (await page.getByRole("button", { name: "Chatear" }).count()) >= 1);

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
