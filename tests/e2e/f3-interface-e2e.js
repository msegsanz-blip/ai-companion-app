// E2E (SIMULADO) de F3 con el rediseño de consumo (0030): /planes simplificada (sin interruptores ni uso automático;
// /cuenta solo enlaza), panel en credits_only y FAQ actualizada. Móvil 390 y 320 px.
// Supabase y Venice simulados; ninguna llamada de pago. Uso: PORTRAIT=<webp> node tests/e2e/f3-interface-e2e.js [shotsDir]
const { request, chromium, devices } = require("playwright");
const fs = require("fs");
const SHOTS = process.argv[2];
const BASE = process.env.BASE ?? "http://localhost:3100";
const SB = "http://127.0.0.1:3904";
const ORIGIN = new URL(BASE).origin;
const PORTRAIT = fs.readFileSync(process.env.PORTRAIT).toString("base64");
const LABEL = "Usar mis créditos automáticamente";
const HELP = "Cuando agotes las prestaciones incluidas en tu plan, podrás seguir utilizando fotos, vídeos y notas de voz con tus créditos, sin confirmar cada uso";
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})).json();
let n = 0;
async function account(label, { plan, closed, partners = ["Lucía"], credits = 0 } = {}) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.85.0.${++n}` } });
  const email = `f3-${label}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  for (const name of partners) await sb(`/__seed?user=${uid}`, { user: uid, name, portrait: PORTRAIT });
  if (plan || closed) await sb(`/__plan?user=${uid}&id=${plan ?? "none"}${closed ? "&closed=1" : ""}`);
  if (credits) await sb(`/__credits?user=${uid}&n=${credits}`);
  return { api, uid };
}
const auto = async (uid) => { const x = await sb(`/__billing?user=${uid}`); return x.mediaAuto === true && x.voiceAuto === true ? true : x.mediaAuto !== true && x.voiceAuto !== true ? false : "mixto"; };

(async () => {
  const b = await chromium.launch();
  for (const [w, dev] of [["390", devices["iPhone 13"]], ["320", { ...devices["iPhone SE"], viewport: { width: 320, height: 640 } }]]) {
    const A = await account(`voice-${w}`, { plan: "basic", credits: 5 });
    const ctx = await b.newContext({ ...dev, baseURL: BASE });
    await ctx.addCookies((await A.api.storageState()).cookies);
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", (e) => errs.push(e.message));

    // Rediseño (0030): Planes sin interruptores ni textos técnicos; «Mi plan», «Mis prestaciones» y «Mis créditos».
    await page.goto("/planes");
    await page.getByTestId("my-plan").waitFor();
    const main0 = await page.locator("main").innerText();
    check(`${w}px /planes: «Mi plan» (Basic, renovación, «Cambiar de plan»), «Mis prestaciones», «Mis créditos» (5) y la regla de uso`,
      /Basic/.test(await page.getByTestId("my-plan").innerText()) && /Se renueva/.test(await page.getByTestId("my-plan").innerText()) && (await page.getByTestId("change-plan").count()) === 1
        && /Mis prestaciones/.test(main0) && /5 créditos/.test(await page.getByTestId("my-credits").innerText()) && (await page.getByTestId("usage-rule").count()) === 1, main0.slice(0, 240).replace(/\n/g, " | "));
    check(`${w}px /planes: sin interruptores ni uso automático de créditos`,
      (await page.getByTestId("auto-credits").count()) === 0 && (await page.getByRole("switch").count()) === 0 && !main0.includes(LABEL) && !/automátic/i.test(main0));
    check(`${w}px /planes: sin desbordamiento horizontal`, !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/f3-planes-${w}.png`, fullPage: true });
    const retired = await A.api.post("/api/account/auto-credits", { data: { enabled: true } });
    check(`${w}px la ruta de autorización automática ya no existe (404) y nada cambia en el servidor`, retired.status() === 404 && (await auto(A.uid)) === false, String(retired.status()));
    await page.goto("/cuenta");
    await page.getByText("Información legal").first().waitFor();
    check(`${w}px /cuenta: sin interruptores, con enlace a Planes y créditos`,
      (await page.getByTestId("auto-credits").count()) === 0 && (await page.getByTestId("voice-credits").count()) === 0 && /Tu plan, tus prestaciones, tus créditos y tus movimientos están en/.test(await page.locator("main").innerText()));
    check(`${w}px sin errores de página`, errs.length === 0, errs.join(" | "));
    await ctx.close();

    // Sin suscripción (credits_only) con 2 parejas: el panel invita a elegir en «Mis parejas»; nada se elimina.
    const C = await account(`credits-${w}`, { closed: true, partners: ["Ana", "Bea"], credits: 3 });
    const cc = await b.newContext({ ...dev, baseURL: BASE });
    await cc.addCookies((await C.api.storageState()).cookies);
    const pc = await cc.newPage();
    await pc.goto("/planes");
    await pc.getByTestId("usage-panel").waitFor();
    const main = await pc.locator("main").innerText();
    check(`${w}px credits_only: «Sin suscripción», conserva parejas y enlace «Elegir en «Mis parejas»»`,
      main.includes("Sin suscripción") && /Conservas todas tus parejas/.test(main) && (await pc.getByRole("link", { name: "Elegir en «Mis parejas»" }).count()) === 1, main.slice(0, 260).replace(/\n/g, " | "));
    if (SHOTS) await pc.screenshot({ path: `${SHOTS}/f3-planes-credits-only-${w}.png` });
    await pc.getByRole("link", { name: "Elegir en «Mis parejas»" }).click();
    await pc.getByTestId("partners-choose").waitFor({ timeout: 10000 });
    check(`${w}px credits_only: «Mis parejas» pide elegir (no elige sola) y conserva las 2`, await (async () => { const t = await pc.locator("body").innerText(); return /Ana/.test(t) && /Bea/.test(t) && (await pc.getByRole("link", { name: "Chatear" }).count()) === 0; })());
    await cc.close();
  }

  // FAQ pública (landing): textos nuevos y sin los anteriores.
  const ctx = await b.newContext({ ...devices["iPhone 13"], baseURL: BASE });
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": "10.85.1.1" } });
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await ctx.addCookies((await api.storageState()).cookies);
  const p = await ctx.newPage();
  await p.goto("/");
  const html = await p.content();
  check("FAQ: notas de voz con «Escuchar en voz» (1 crédito, solo si se pide) y sin uso automático",
    html.includes("¿Cómo funcionan las notas de voz?") && !html.includes(LABEL) && /pulsas «Escuchar en voz»: cuesta 1(&nbsp;|\s| )crédito/.test(html) && html.includes("Nunca se gastan créditos sin que lo pidas"));
  check("FAQ: bajada al final del periodo, elección explícita, eliminación definitiva sin recuperación; cancelación e impago sin borrar",
    html.includes("final del periodo que ya has pagado") && html.includes("Las demás se eliminan definitivamente ese día") && html.includes("no se pueden recuperar") && html.includes("no se borra ninguna")
      && html.includes("Eliminar una pareja es definitivo") && !/puedes recuperarlas|podrás recuperar/.test(html));
  check("FAQ: sin textos anteriores (bloqueadas, hasta 3 por cuenta, créditos no para mensajes, nota larga)",
    !/quedan bloqueadas|hasta 3 parejas; para crear|no para enviar más mensajes|nota larga/.test(html));
  await ctx.close();
  await b.close();
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
