// E2E (SIMULADO) del máximo de parejas (semántica 0025: plan real vía /__plan) en móvil (390 y 320 px): «Mis parejas» solo
// muestra el contador «Mis parejas · N de M» (sin avisos de límite) y el aviso contextual aparece únicamente en /crear.
// Supabase y Venice simulados; ninguna llamada de pago. Uso: PORTRAIT=<webp> node tests/e2e/partner-limit-texts-e2e.js [shotsDir]
const { request, chromium, devices } = require("playwright");
const fs = require("fs");
const SHOTS = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const ORIGIN = new URL(BASE).origin;
const PORTRAIT = fs.readFileSync(process.env.PORTRAIT).toString("base64");
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})).json();

async function account(label, limit, partners, plan) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.79.0.${label}` } });
  const email = `limit-${label}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  if (plan) await sb(`/__plan?user=${uid}&id=${plan}`);
  await sb(`/__partnerlimit?user=${uid}&limit=${limit}`);
  for (const [name, active] of partners) await sb(`/__seed?user=${uid}`, { user: uid, name, portrait: PORTRAIT, active });
  return api;
}
const CREAR_DESC = "Has alcanzado el máximo de 3 parejas de tu plan. Puedes seguir hablando con todas ellas desde «Mis parejas».";
// En «Mis parejas» no hay avisos de límite (el contador es solo informativo).
const NO_LIMIT_WARNING = (t) => !/Has alcanzado|Tu plan permite|elimina una|Con Basic puedes/.test(t);
const count = async (page) => (await page.getByTestId("partners-count").innerText()).trim();

(async () => {
  const premium = await account(1, 3, [["Ana", true], ["Bea", true], ["Carla", true]], "premium");
  const basic = await account(2, 2, [["Dani", true], ["Eva", true], ["Flor", false]], "basic");
  const free = await account(3, 1, [["Gala", true]]);
  const st = await (await premium.get("/api/partners")).json();
  check("API: Premium con 3 parejas → account_limit, límite 3 y máximo 3 (lógica sin cambios)", st.canCreate === "account_limit" && st.planLimit === 3 && st.accountMax === 3 && st.partners.length === 3, JSON.stringify({ c: st.canCreate, l: st.planLimit, m: st.accountMax }));
  const b = await chromium.launch();
  for (const [w, dev] of [["390", devices["iPhone 13"]], ["320", { ...devices["iPhone SE"], viewport: { width: 320, height: 640 } }]]) {
    const ctxFor = async (api) => { const c = await b.newContext({ ...dev, baseURL: BASE }); await c.addCookies((await api.storageState()).cookies); return c; };
    const ctx = await ctxFor(premium);
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", (e) => errs.push(e.message));
    await page.goto("/parejas");
    await page.getByRole("heading", { name: "Mis parejas" }).waitFor();
    await page.waitForTimeout(600);
    const main = await page.locator("main").innerText();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    check(`${w}px «Mis parejas» Premium: contador «· 3 de 3», sin avisos de límite ni «Crear pareja»`,
      (await count(page)) === "· 3 de 3" && NO_LIMIT_WARNING(main) && (await page.getByRole("link", { name: "Crear pareja" }).count()) === 0 && !overflow && errs.length === 0,
      `overflow=${overflow} ${main.slice(0, 160).replace(/\n/g, " | ")}`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/parejas-premium-${w}.png` });
    await page.goto("/crear");
    await page.getByRole("heading", { name: "Ya tienes 3 parejas" }).waitFor({ timeout: 10000 }).catch(() => {});
    const crear = await page.locator("main").innerText();
    const btn = page.getByRole("link", { name: "Ir a Mis parejas" });
    check(`${w}px /crear Premium: «Ya tienes 3 parejas» + aviso contextual + «Ir a Mis parejas» y «Ver planes»`,
      (await page.getByRole("heading", { name: "Ya tienes 3 parejas" }).count()) === 1 && crear.includes(CREAR_DESC) && (await btn.count()) === 1 && (await page.getByRole("link", { name: "Ver planes" }).count()) === 1 && !/eliminar una/.test(crear)
        && !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
      crear.slice(0, 200).replace(/\n/g, " | "));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/crear-premium-${w}.png` });
    await btn.click();
    await page.waitForURL(/\/parejas$/);
    check(`${w}px «Ir a Mis parejas» lleva a /parejas`, page.url().endsWith("/parejas"));
    await ctx.close();

    // Basic con 3 parejas (2 elegidas + 1 conservada, tras una bajada): contador «2 de 2» (activas) y la elección de siempre.
    const ctxB = await ctxFor(basic);
    const pb = await ctxB.newPage();
    await pb.goto("/parejas");
    await pb.getByRole("heading", { name: "Mis parejas" }).waitFor();
    await pb.waitForTimeout(600);
    const mb = await pb.locator("main").innerText();
    // Tras una bajada se mantiene la elección de siempre (las demás se conservan, nada se borra); no es un aviso de máximo.
    const choose = (await pb.getByTestId("partners-choose").count()) === 1 && /Las demás se conservan/.test(mb);
    check(`${w}px «Mis parejas» Basic (2 activas + 1 conservada): contador «· 2 de 2», «Conservada», la elección de siempre y sin avisos de máximo`,
      (await count(pb)) === "· 2 de 2" && !/Has alcanzado|elimina una/.test(mb) && choose && (await pb.getByText("Conservada", { exact: true }).count()) === 1 && (await pb.getByRole("link", { name: "Crear pareja" }).count()) === 0,
      mb.slice(0, 200).replace(/\n/g, " | "));
    if (SHOTS) await pb.screenshot({ path: `${SHOTS}/parejas-basic-${w}.png` });
    await ctxB.close();

    // Prueba gratuita con 1 pareja: contador «1 de 1», sin avisos de plan; «Chatear» disponible.
    const ctxF = await ctxFor(free);
    const pf = await ctxF.newPage();
    await pf.goto("/parejas");
    await pf.getByRole("heading", { name: "Mis parejas" }).waitFor();
    await pf.waitForTimeout(600);
    const mf = await pf.locator("main").innerText();
    check(`${w}px «Mis parejas» prueba con 1 de 1: contador «· 1 de 1», sin avisos de plan y con «Chatear»`,
      (await count(pf)) === "· 1 de 1" && NO_LIMIT_WARNING(mf) && (await pf.getByRole("link", { name: "Chatear" }).count()) === 1, mf.slice(0, 200).replace(/\n/g, " | "));
    await ctxF.close();
  }
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
