// E2E (SIMULADO) de /planes pública: un visitante (sin cookies y con solo la verificación de edad) ve los tres planes
// con sus prestaciones y precios y los packs de créditos, sin redirección; el registro solo se pide al pulsar. Un
// usuario registrado sigue viendo su plan actual. Supabase simulado; ninguna llamada de pago.
// Uso: node tests/e2e/planes-visitor-e2e.js
const { request, chromium, devices } = require("playwright");
const BASE = process.env.BASE ?? "http://localhost:3100";
const SB = "http://127.0.0.1:3904";
const ORIGIN = new URL(BASE).origin;
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})).json();
const flat = (t) => t.replace(/\s+/g, " ");

async function visitorChecks(b, label, cookies, dev) {
  const ctx = await b.newContext({ ...dev, baseURL: BASE });
  if (cookies.length) await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  const errs = []; page.on("pageerror", (e) => errs.push(e.message));
  const calls = []; page.on("request", (r) => { if (/\/api\/billing\/(checkout|portal)/.test(r.url())) calls.push(r.url()); });
  const res = await page.goto("/planes");
  await page.getByTestId("planes-visitor").waitFor();
  check(`${label}: /planes responde sin redirigir`, res.status() === 200 && new URL(page.url()).pathname === "/planes", page.url());
  const trial = flat(await page.getByTestId("plan-trial").innerText());
  const basic = flat(await page.getByTestId("plan-basic").innerText());
  const premium = flat(await page.getByTestId("plan-premium").innerText());
  check(`${label}: Prueba gratuita 0 € sin tarjeta`, /0 €/.test(trial) && /sin tarjeta/.test(trial), trial.slice(0, 160));
  check(`${label}: Basic 9,99 € al mes`, /9,99 €/.test(basic) && /al mes/.test(basic), basic.slice(0, 160));
  check(`${label}: Premium 19,99 € al mes`, /19,99 €/.test(premium) && /al mes/.test(premium), premium.slice(0, 160));
  check(`${label}: prestaciones de Basic (20 h, 2 parejas, 30 fotos, 10 notas, 1 vídeo)`, /20 h/.test(basic) && /2 parejas/.test(basic) && /30 fotos/.test(basic) && /10 notas de voz/.test(basic) && /1 vídeo/.test(basic), basic);
  check(`${label}: prestaciones de Premium (50 h, 3 parejas, 60 fotos, 30 notas, 5 vídeos)`, /50 h/.test(premium) && /3 parejas/.test(premium) && /60 fotos/.test(premium) && /30 notas de voz/.test(premium) && /5 vídeos/.test(premium), premium);
  check(`${label}: prestaciones de la prueba (30 min, 1 foto + 3 difuminadas, 1 pareja)`, /30 minutos/.test(trial) && /Tu primera foto, gratis/.test(trial) && /hasta 3 fotos más, difuminadas/.test(trial) && /1 pareja/.test(trial), trial);
  const packs = (await page.locator("[data-pack]").allInnerTexts()).map(flat);
  check(`${label}: 3 packs de créditos (50 por 10 €, 110 por 20 €, 300 por 50 €)`, packs.length === 3 && packs[0] === "50 créditos 10 €" && packs[1] === "110 créditos 20 €" && packs[2] === "300 créditos 50 €", packs.join(" | "));
  const body = await page.locator("body").innerText();
  check(`${label}: sin datos de cuenta (saldo, consumo, movimientos)`, (await page.getByTestId("balance").count()) === 0 && (await page.getByTestId("usage-panel").count()) === 0 && !/Movimientos/.test(body));
  check(`${label}: sin desbordamiento horizontal`, !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)));
  await page.getByTestId("plan-basic").getByRole("link", { name: /Suscribirme a Basic/ }).click();
  await page.waitForURL((u) => u.pathname !== "/planes");
  const dest = new URL(page.url()).pathname;
  check(`${label}: «Suscribirme a Basic» pide registro (sin abrir Stripe)`, (dest === "/acceder" || dest === "/verificar-edad") && calls.length === 0, `${dest} ${calls.join(",")}`);
  check(`${label}: sin errores de página`, errs.length === 0, errs.join(" | "));
  await ctx.close();
}

(async () => {
  const b = await chromium.launch();
  // 1) Visitante sin ninguna cookie (ni edad ni sesión), en móvil.
  await visitorChecks(b, "visitante sin cookies 390px", [], devices["iPhone 13"]);
  // 2) Visitante con la verificación de edad pero sin cuenta, en escritorio.
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": "10.86.0.1" } });
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await visitorChecks(b, "visitante con edad verificada", (await api.storageState()).cookies, { viewport: { width: 1280, height: 900 } });
  // 3) Usuario registrado con Basic: ve su plan actual y su consumo, no la vista de visitante.
  const email = `planes-pub-${Date.now()}@test.local`;
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  await sb(`/__plan?user=${uid}&id=basic`);
  const ctx = await b.newContext({ ...devices["iPhone 13"], baseURL: BASE });
  await ctx.addCookies((await api.storageState()).cookies);
  const page = await ctx.newPage();
  await page.goto("/planes");
  await page.getByTestId("current-plan").waitFor();
  check("registrado: plan actual identificado (Basic)", (await page.getByTestId("current-plan").innerText()).trim() === "Basic");
  check("registrado: consumo y saldo visibles, sin vista de visitante", (await page.getByTestId("usage-panel").count()) === 1 && (await page.getByTestId("balance").count()) === 1 && (await page.getByTestId("planes-visitor").count()) === 0);
  check("registrado: los tres planes visibles", (await page.getByTestId("plan-trial").count()) === 1 && (await page.getByTestId("plan-basic").count()) === 1 && (await page.getByTestId("plan-premium").count()) === 1);
  // 4) Usuario registrado en prueba gratuita.
  const email2 = `planes-pub2-${Date.now()}@test.local`;
  const api2 = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": "10.86.0.2" } });
  await api2.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api2.post("/api/auth/otp", { data: { email: email2, acceptTerms: true } });
  await api2.post("/api/auth/verify", { data: { email: email2, code: (await sb("/__state")).codes[email2], acceptTerms: true } });
  const ctx2 = await b.newContext({ ...devices["iPhone 13"], baseURL: BASE });
  await ctx2.addCookies((await api2.storageState()).cookies);
  const p2 = await ctx2.newPage();
  await p2.goto("/planes");
  await p2.getByTestId("current-plan").waitFor();
  check("registrado en prueba: «Prueba gratuita» como plan actual", (await p2.getByTestId("current-plan").innerText()).trim() === "Prueba gratuita" && /Plan actual/.test(await p2.getByTestId("plan-trial").innerText()));
  await b.close();
  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
