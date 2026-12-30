// E2E (SIMULADO) de regresión: cargas del chat que llegan cuando la persona ya se ha ido.
// Una carga de /api/companion que responde después de salir del chat (o de elegir otra pareja) no puede cambiar la
// dirección, navegar ni pintar nada: solo la navegación vigente actualiza la URL y el estado del chat.
// /api/companion se retrasa en el propio navegador (page.route), así la carrera ocurre siempre, con o sin latencia en
// el simulador. Supabase, Venice y Stripe simulados: sin coste.
// Casos: salir durante la carga (varios instantes, enlace y «Atrás» del navegador), salir y abrir otra pareja, cambiar
// rápido entre varias, salir y crear una pareja nueva, cambiar de pareja desde el propio chat y salir; en todos, ningún
// fotograma con mensajes o nombre de otra pareja bajo la dirección de cada chat.
// Uso: PORTRAIT=<webp> node tests/e2e/chat-navigation-race-e2e.js
const { request, chromium, devices } = require("playwright");
const fs = require("fs");
const BASE = process.env.BASE ?? "http://localhost:3100";
const SB = process.env.SB ?? "http://127.0.0.1:3904";
const ORIGIN = new URL(BASE).origin;
const PORTRAIT = fs.readFileSync(process.env.PORTRAIT).toString("base64");
const DELAY = Number(process.env.COMPANION_DELAY_MS ?? 700);
const NAMES = ["Alba", "Berta", "Celia"];
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})).json();

async function account() {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.44.0.${1 + Math.floor(Math.random() * 200)}` } });
  const email = `race-${Date.now()}-${Math.floor(Math.random() * 1e6)}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  await api.post("/api/auth/verify", { data: { email, code: (await sb("/__state")).codes[email], acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  await sb(`/__plan?user=${uid}&id=premium`);
  const ids = {};
  for (const name of NAMES) ids[name] = (await sb(`/__seed?user=${uid}`, { user: uid, name, portrait: PORTRAIT })).character;
  for (const name of NAMES) {
    const r = await api.post("/api/chat", { data: { partnerId: ids[name], message: { id: crypto.randomUUID(), content: `MARCA-${name} hola` } } });
    if (!r.ok()) throw new Error(`chat ${name}: ${r.status()}`);
  }
  return { api, uid, ids };
}

// Registro por fotograma de lo que se ve dentro del chat visible: qué parejas aparecen (nombre en el cuadro de texto,
// en la cabecera o sus mensajes marcados).
const TRACE = (names) => {
  window.__frames = [];
  const vis = (el) => el.checkVisibility && el.checkVisibility({ visibilityProperty: true });
  const loop = () => {
    const root = [...document.querySelectorAll("[data-chat-root]")].find(vis);
    const text = root ? root.innerText : "";
    const ph = root ? [...root.querySelectorAll("textarea")].find(vis)?.placeholder ?? "" : "";
    const marks = names.filter((n) => text.includes(`MARCA-${n}`) || ph === `Escribe a ${n}…` || new RegExp(`(^|\\n)${n}(\\n|$)`).test(text));
    window.__frames.push({ t: performance.now(), url: location.pathname + location.search, marks });
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
};

(async () => {
  const b = await chromium.launch();
  const A = await account();
  const nameOf = Object.fromEntries(Object.entries(A.ids).map(([n, id]) => [id, n]));
  const ctx = await b.newContext({ ...devices["iPhone 13"], baseURL: BASE, storageState: await A.api.storageState() });
  await ctx.addInitScript(TRACE, [...NAMES, "Dafne"]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Todas las cargas del chat tardan DELAY ms en llegar al navegador.
  await page.route("**/api/companion?**", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await new Promise((r) => setTimeout(r, DELAY));
    await route.continue().catch(() => {});
  });

  const path = () => { const u = new URL(page.url()); return u.pathname + u.search; };
  const chatUrl = (name) => `/chat?p=${A.ids[name]}`;
  const toList = async () => { await page.goto("/parejas"); await page.locator(`a[href="${chatUrl("Alba")}"]`).first().waitFor({ timeout: 20000 }); };
  const openFromList = (name) => page.locator(`a[href="${chatUrl(name)}"]`).first().click();
  const backLink = async () => { await page.locator("a[href='/parejas']").first().click(); await page.waitForURL("**/parejas", { timeout: 20000 }); };
  const settle = () => page.waitForTimeout(DELAY + 900); // la carga abandonada ya ha respondido
  const onList = async () => (await page.locator("main").filter({ visible: true }).first().innerText().catch(() => "")).includes("Mis parejas");
  /** Fotogramas, bajo la dirección del chat de `name`, en los que se ve otra pareja. */
  const leaks = async (since) => {
    const frames = await page.evaluate((t) => window.__frames.filter((f) => f.t >= t), since);
    const bad = frames.filter((f) => {
      const id = new URLSearchParams(f.url.split("?")[1] ?? "").get("p");
      const own = nameOf[id] ?? (f.url.startsWith("/chat") ? "Dafne" : null);
      return f.url.startsWith("/chat") && f.marks.some((m) => m !== own);
    });
    return bad.length ? `${bad.length} fotogramas: ${bad.slice(0, 2).map((f) => `${f.url.slice(0, 16)} → ${f.marks}`).join(" / ")}` : "";
  };
  const now = () => page.evaluate(() => performance.now());
  const ready = (name) => page.getByPlaceholder(`Escribe a ${name}…`).waitFor({ timeout: 20000 });

  // 1. Salir durante la carga con el enlace «Mis parejas» (varios instantes) y quedarse allí.
  for (const wait of [30, 200, Math.round(DELAY * 0.8)]) {
    await toList();
    const t = await now();
    await openFromList("Alba");
    await page.waitForTimeout(wait);
    await backLink();
    await settle();
    check(`salir a los ${wait} ms: la dirección sigue en «Mis parejas»`, path() === "/parejas", path());
    check(`salir a los ${wait} ms: se ve «Mis parejas»`, await onList());
    check(`salir a los ${wait} ms: ningún fotograma con otra pareja`, !(await leaks(t)), await leaks(t));
    await page.reload();
    await page.waitForTimeout(800);
    check(`salir a los ${wait} ms: al recargar sigue en «Mis parejas» (no abre el chat abandonado)`, path() === "/parejas", path());
  }

  // 2. Salir con «Atrás» del navegador durante la carga.
  await toList();
  await openFromList("Berta");
  await page.waitForTimeout(150);
  await page.goBack();
  await page.waitForURL("**/parejas", { timeout: 20000 });
  await settle();
  check("«Atrás» durante la carga: la dirección sigue en «Mis parejas»", path() === "/parejas", path());
  check("«Atrás» durante la carga: se ve «Mis parejas»", await onList());

  // 3. Salir durante la carga y abrir otra pareja enseguida (varias veces).
  for (let i = 0; i < 3; i++) {
    await toList();
    const t = await now();
    await openFromList("Alba");
    await page.waitForTimeout(60 + i * 120);
    await backLink();
    await openFromList("Celia");
    await ready("Celia");
    await settle();
    check(`abandonar Alba y abrir Celia (${i + 1}): termina en el chat de Celia`, path() === chatUrl("Celia"), nameOf[new URLSearchParams(path().split("?")[1] ?? "").get("p")] ?? path());
    check(`abandonar Alba y abrir Celia (${i + 1}): solo mensajes de Celia`, (await page.getByText("MARCA-Celia hola").count()) === 1 && (await page.getByText(/MARCA-(Alba|Berta)/).count()) === 0);
    check(`abandonar Alba y abrir Celia (${i + 1}): ningún fotograma con otra pareja`, !(await leaks(t)), await leaks(t));
  }

  // 4. Cambiar rápido entre varias parejas sin esperar a ninguna carga.
  {
    await toList();
    const t = await now();
    // Alba, Berta y Celia abandonadas durante su carga; la última elección (Alba) es la vigente.
    for (const name of ["Alba", "Berta", "Celia"]) {
      await openFromList(name);
      await page.waitForTimeout(80);
      await backLink();
    }
    await openFromList("Alba");
    await ready("Alba");
    await settle();
    check("cambios rápidos: termina en la última elegida (Alba)", path() === chatUrl("Alba"), path());
    check("cambios rápidos: solo mensajes de Alba", (await page.getByText("MARCA-Alba hola").count()) === 1 && (await page.getByText(/MARCA-(Berta|Celia)/).count()) === 0);
    check("cambios rápidos: ningún fotograma con otra pareja", !(await leaks(t)), await leaks(t));
  }

  // 5. Cambiar de pareja desde el propio chat y salir antes de que cargue.
  {
    await toList();
    await openFromList("Alba");
    await ready("Alba");
    await page.waitForTimeout(300);
    const t = await now();
    await page.getByRole("button", { name: "Alba. Cambiar de pareja" }).click();
    await page.getByRole("menuitem", { name: /Berta/ }).first().click();
    await page.waitForTimeout(120);
    await backLink();
    await settle();
    check("elegir otra en el chat y salir: la dirección sigue en «Mis parejas»", path() === "/parejas", path());
    check("elegir otra en el chat y salir: se ve «Mis parejas»", await onList());
    check("elegir otra en el chat y salir: ningún fotograma con otra pareja", !(await leaks(t)), await leaks(t));
    // Volver a la misma pareja abandonada: se carga bien.
    await openFromList("Berta");
    await ready("Berta");
    await page.getByText("MARCA-Berta hola").waitFor({ timeout: 20000 });
    check("volver a la pareja abandonada: su conversación se carga", (await page.getByText(/MARCA-(Alba|Celia)/).count()) === 0);
  }

  // 6. Salir durante la carga y crear una pareja nueva (se libera un hueco del plan borrando a Celia).
  {
    await page.evaluate((id) => fetch(`/api/companion?partner=${id}`, { method: "DELETE" }), A.ids.Celia);
    await toList();
    const t = await now();
    await openFromList("Alba");
    await page.waitForTimeout(100);
    await backLink();
    await page.locator("a[href='/crear']").first().click();
    await page.waitForURL("**/crear", { timeout: 20000 });
    await page.fill('input[placeholder="Ej. Nora"]', "Dafne");
    await page.selectOption("select", "30");
    await page.fill("textarea", "Mujer pelirroja de ojos grises y pelo corto");
    await page.getByRole("radio", { name: "Mujer" }).check({ force: true });
    check("crear durante una carga abandonada: sigue en /crear", path() === "/crear", path());
    await page.getByRole("button", { name: "Generar retrato" }).click();
    const confirm = page.getByRole("button", { name: /Confirmar y hablar/ });
    await confirm.waitFor({ timeout: 30000 });
    await confirm.click();
    await ready("Dafne");
    await settle();
    const p = new URLSearchParams(path().split("?")[1] ?? "").get("p");
    check("crear: termina en el chat de la nueva (Dafne)", path().startsWith("/chat?p=") && !nameOf[p], path());
    check("crear: ningún mensaje de otra pareja", (await page.getByText(/MARCA-(Alba|Berta|Celia)/).count()) === 0);
    check("crear: ningún fotograma con otra pareja", !(await leaks(t)), await leaks(t));
  }

  check("sin errores de JavaScript en la página", errors.length === 0, errors.slice(0, 2).join(" / "));
  await b.close();
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FAIL excepción:", e.message); process.exit(1); });
