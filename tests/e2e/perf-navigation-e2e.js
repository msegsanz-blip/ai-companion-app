// E2E de RENDIMIENTO y AISLAMIENTO entre parejas (SIMULADO: Supabase, Venice y Stripe falsos, sin coste).
// Mide, fotograma a fotograma (requestAnimationFrame), lo que ve la persona:
//  1. Apertura en frío de «Mis parejas» y del chat (hasta ver el cuadro de texto y el historial).
//  2. Entrar en el chat de A desde «Mis parejas», volver y entrar en el de B: NUNCA debe verse nada de A (nombre,
//     mensajes) en la pantalla de B, ni siquiera un fotograma. También B → A y una pareja recién creada.
//  3. Peticiones al Supabase simulado por cada apertura del chat.
// Con FAKE_LATENCY_MS en el simulador se reproduce la latencia real (función lejos de la base de datos).
// Uso: PORTRAIT=<webp> node tests/e2e/perf-navigation-e2e.js [etiqueta]
const { request, chromium, devices } = require("playwright");
const fs = require("fs");
const BASE = process.env.BASE ?? "http://localhost:3100";
const SB = "http://127.0.0.1:3904";
const ORIGIN = new URL(BASE).origin;
const PORTRAIT = fs.readFileSync(process.env.PORTRAIT).toString("base64");
const LABEL = process.argv[2] ?? "";
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})).json();
const metrics = {};
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function account() {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.77.0.${Math.floor(Math.random() * 200) + 1}` } });
  const email = `perf-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  await api.post("/api/auth/verify", { data: { email, code: (await sb("/__state")).codes[email], acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  await sb(`/__plan?user=${uid}&id=premium`);
  const ids = {};
  for (const name of ["Alba", "Berta", "Celia"]) ids[name] = (await sb(`/__seed?user=${uid}`, { user: uid, name, portrait: PORTRAIT })).character;
  for (const name of ["Alba", "Berta"]) {
    const r = await api.post("/api/chat", { data: { partnerId: ids[name], message: { id: crypto.randomUUID(), content: `MARCA-${name} hola` } } });
    if (!r.ok()) throw new Error(`chat ${name}: ${r.status()}`);
  }
  return { api, uid, ids };
}

// Registro por fotograma de lo visible: marcas de cada pareja, nombre del cuadro de texto e indicadores de carga.
const TRACE = () => {
  window.__frames = [];
  const vis = (el) => el && el.checkVisibility && el.checkVisibility();
  const loop = () => {
    const ta = [...document.querySelectorAll("textarea")].find(vis);
    // Solo cuenta lo que está dentro del chat visible (no la página anterior durante el cambio de dirección).
    const root = [...document.querySelectorAll("[data-chat-root]")].find((el) => vis(el) && el.checkVisibility({ visibilityProperty: true }));
    const text = root ? root.innerText : "";
    window.__frames.push({
      t: performance.now(),
      url: location.pathname + location.search,
      ph: ta?.placeholder ?? null,
      marks: ["Alba", "Berta", "Celia"].filter((n) => text.includes(`MARCA-${n}`) || text.includes(`Escribe a ${n}`) || new RegExp(`(^|\\n)${n}(\\n|$)`).test(text)),
      busy: !!document.querySelector("[aria-busy=true]") || /Cargando/.test(text),
      msgs: ["Alba", "Berta", "Celia"].filter((n) => text.includes(`MARCA-${n}`)),
      roots: document.querySelectorAll("[data-chat-root]").length,
      snip: text.slice(0, 60).replace(/\n/g, " | "),
    });
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
};

(async () => {
  const b = await chromium.launch();
  const A = await account();
  const ctx = await b.newContext({ ...devices["iPhone 13"], baseURL: BASE, storageState: await A.api.storageState() });
  await ctx.addInitScript(TRACE);
  const page = await ctx.newPage();
  // PERF_DEBUG: cronología de las peticiones del navegador en cada apertura del chat.
  const reqLog = [];
  if (process.env.PERF_DEBUG) {
    page.on("request", (r) => reqLog.push({ s: Date.now(), u: r.url().replace(BASE, "").slice(0, 90), m: r.method(), r }));
    page.on("requestfinished", (r) => { const e = reqLog.find((x) => x.r === r); if (e) e.e = Date.now(); });
  }

  // 1. Apertura en frío de «Mis parejas».
  let t0 = Date.now();
  await page.goto("/parejas");
  await page.getByText(/^Alba · /).first().waitFor({ timeout: 20000 }).catch(async (e) => { console.log(page.url(), (await page.locator("body").innerText()).slice(0, 400)); throw e; });
  metrics.coldPartners = Date.now() - t0;

  const calls = async () => (await sb("/__state")).calls.length;
  const openChats = [];
  const leaks = [];
  // 2. Alternar A → B → A → C (desde «Mis parejas», con navegación del cliente).
  for (const [name, others] of [["Alba", ["Berta", "Celia"]], ["Berta", ["Alba", "Celia"]], ["Alba", ["Berta", "Celia"]], ["Celia", ["Alba", "Berta"]], ["Berta", ["Alba", "Celia"]]]) {
    await page.evaluate(() => (window.__frames.length = 0));
    const before = await calls();
    t0 = Date.now();
    const tClick = await page.evaluate(() => performance.now());
    await page.locator(`a[href="/chat?p=${A.ids[name]}"]`).first().click();
    await page.getByPlaceholder(`Escribe a ${name}…`).waitFor({ timeout: 20000 });
    if (name !== "Celia") await page.getByText(`MARCA-${name} hola`).waitFor({ timeout: 20000 });
    const ready = Date.now() - t0;
    await page.waitForTimeout(300);
    const frames = await page.evaluate(() => window.__frames);
    const after = frames.filter((f) => f.t >= tClick && f.url === `/chat?p=${A.ids[name]}`);
    const bad = after.filter((f) => f.marks.some((m) => others.includes(m)));
    if (bad.length) leaks.push({ name, frames: bad.length, saw: [...new Set(bad.flatMap((f) => f.marks))], detail: bad.slice(0, 3).map((f) => ({ dt: Math.round(f.t - tClick), url: f.url, snip: f.snip })), prev: frames.filter((f) => f.t < tClick).slice(-2).map((f) => ({ dt: Math.round(f.t - tClick), url: f.url, snip: f.snip })) });
    const firstChat = after[0] ? Math.round(after[0].t - tClick) : null;
    const firstOwn = after.find((f) => f.ph === `Escribe a ${name}…`);
    const loaderFrames = after.filter((f) => f.busy).length;
    const ownMsgs = after.find((f) => f.msgs.includes(name));
    if (process.env.PERF_DEBUG) { console.log(`--- ${name}`); for (const x of reqLog.filter((x) => x.s >= t0)) console.log(`${x.s - t0}→${x.e ? x.e - t0 : "?"} ${x.m} ${x.u}`); }
    openChats.push({ name, ready, firstChatFrame: firstChat, ownVisible: firstOwn ? Math.round(firstOwn.t - tClick) : null, ownMessages: ownMsgs ? Math.round(ownMsgs.t - tClick) : null, loaderFrames, sbCalls: (await calls()) - before });
    check(`${LABEL} chat de ${name}: ningún fotograma con datos de otra pareja`, bad.length === 0, bad.length ? `${bad.length} fotogramas: ${[...new Set(bad.flatMap((f) => f.marks))]} ${JSON.stringify(bad.slice(0, 2).map((f) => ({ dt: Math.round(f.t - tClick), snip: f.snip, ph: f.ph })))}` : "");
    t0 = Date.now();
    await page.locator("a[href='/parejas']").first().click();
    await page.waitForURL("**/parejas", { timeout: 20000 });
    await page.locator(`a[href="/chat?p=${A.ids.Alba}"]`).first().waitFor({ timeout: 20000 });
    openChats[openChats.length - 1].back = Date.now() - t0;
  }
  metrics.chats = openChats;
  metrics.chatReadyMedian = median(openChats.map((c) => c.ready));
  metrics.backMedian = median(openChats.map((c) => c.back));

  // 2b. El caso del aviso: con el chat de Alba abierto (y guardado por Activity), crear una pareja nueva desde la app
  // y entrar en su chat: ningún fotograma con Alba (ni con otra) en el chat de la nueva.
  // Se libera un hueco del plan (máximo 3) borrando a Celia por la API; «Mis parejas» se vuelve a pedir al entrar.
  await page.evaluate((id) => fetch(`/api/companion?partner=${id}`, { method: "DELETE" }), A.ids.Celia);
  await page.locator(`a[href="/chat?p=${A.ids.Alba}"]`).first().click();
  await page.getByText("MARCA-Alba hola").waitFor({ timeout: 20000 });
  await page.locator("a[href='/parejas']").first().click();
  await page.waitForURL("**/parejas", { timeout: 20000 });
  await page.locator("a[href='/crear']").first().click();
  await page.fill('input[placeholder="Ej. Nora"]', "Dafne");
  await page.selectOption("select", "30");
  await page.fill("textarea", "Mujer pelirroja de ojos grises y pelo corto");
  await page.getByRole("radio", { name: "Mujer" }).check({ force: true });
  await page.getByRole("button", { name: "Generar retrato" }).click();
  const confirm = page.getByRole("button", { name: /Confirmar y hablar/ });
  await confirm.waitFor({ timeout: 30000 });
  await page.evaluate(() => (window.__frames.length = 0));
  const tCreate = await page.evaluate(() => performance.now());
  t0 = Date.now();
  await confirm.click();
  await page.getByPlaceholder("Escribe a Dafne…").waitFor({ timeout: 20000 });
  metrics.createToChat = Date.now() - t0;
  await page.waitForTimeout(300);
  {
    const frames = (await page.evaluate(() => window.__frames)).filter((f) => f.t >= tCreate && f.url.startsWith("/chat") && !f.url.includes(A.ids.Alba));
    const bad = frames.filter((f) => f.marks.length && !f.snip.includes("Dafne"));
    const own = frames.find((f) => f.ph === "Escribe a Dafne…");
    metrics.createOwnVisible = own ? Math.round(own.t - tCreate) : null;
    check(`${LABEL} crear → chat nuevo: ningún fotograma con datos de otra pareja`, bad.length === 0, bad.slice(0, 2).map((f) => f.snip).join(" / "));
  }

  // 3. Apertura en frío del chat (recarga completa).
  t0 = Date.now();
  await page.goto(`/chat?p=${A.ids.Alba}`);
  await page.getByText("MARCA-Alba hola").waitFor({ timeout: 20000 });
  metrics.coldChat = Date.now() - t0;
  // Recurso de navegación: tiempos del documento.
  metrics.coldChatNav = await page.evaluate(() => { const n = performance.getEntriesByType("navigation")[0]; return { ttfb: Math.round(n.responseStart), dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd) }; });
  console.log("METRICAS " + JSON.stringify(metrics));
  check(`${LABEL} sin fugas entre parejas`, leaks.length === 0, JSON.stringify(leaks));
  await b.close();
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FAIL excepción:", e.message); process.exit(1); });
