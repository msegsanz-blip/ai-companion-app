// E2E (SIMULADO) del destino tras iniciar sesión y al volver a abrir Kascai: cerrar sesión → volver a entrar (correo y
// Google) → «Mis parejas» (o /crear sin parejas), nunca el último chat; sesión recuperada, app reabierta o instalada,
// enlaces y datos antiguos (next=, localStorage) sin efecto; recarga de un chat abierto y enlace directo respetados;
// historial intacto. Supabase, Venice y Stripe simulados: ninguna llamada de pago (no se genera ningún retrato).
// Uso (servidor con AUTH_GOOGLE_ENABLED=true AUTH_OTP_RESEND_SECONDS=5): PORTRAIT=<webp> node tests/e2e/login-destination-e2e.js
const { request, chromium, devices } = require("playwright");
const fs = require("fs");
const BASE = process.env.BASE ?? "http://localhost:3100";
const SB = "http://127.0.0.1:3904";
const ORIGIN = new URL(BASE).origin;
const PORTRAIT = fs.readFileSync(process.env.PORTRAIT).toString("base64");
const IPHONE = devices["iPhone 13"];
const DESKTOP = { viewport: { width: 1280, height: 860 } };
let pass = 0, fail = 0, ip = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})).json();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const path = (page) => { const u = new URL(page.url()); return u.pathname + u.search; };
const LAST = "kascai.partner";

/** Cuenta con sesión (código por correo simulado) y parejas sembradas sin llamar a Venice. */
async function account(tag, names, plan = "basic") {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.77.0.${++ip}` } });
  const email = `ld-${tag.toLowerCase()}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  await api.post("/api/auth/verify", { data: { email, code: (await sb("/__state")).codes[email], acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  if (plan) await sb(`/__plan?user=${uid}&id=${plan}`);
  const ids = {};
  for (const name of names) ids[name] = (await sb(`/__seed?user=${uid}`, { user: uid, name, portrait: PORTRAIT })).character;
  return { api, uid, ids, email, sentAt: Date.now() };
}
const history = async (acc, id) => ((await (await acc.api.get(`/api/companion?partner=${id}`)).json()).state?.messages ?? []).map((m) => m.content);

/** Navegador nuevo (solo la cookie de edad, sin sesión) o con las cookies de la cuenta (sesión recuperada). */
async function browser(b, acc, { session = false, dev = IPHONE } = {}) {
  const ctx = await b.newContext({ ...dev, baseURL: BASE, extraHTTPHeaders: { "x-forwarded-for": `10.77.1.${++ip}` } });
  const cookies = (await acc.api.storageState()).cookies;
  await ctx.addCookies(session ? cookies : cookies.filter((c) => !/^sb-/.test(c.name)));
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  return { ctx, page, errs };
}

/** Espera de reenvío del mismo correo (AUTH_OTP_RESEND_SECONDS=5 en el servidor de pruebas). */
async function cooldown(acc) {
  const left = 5600 - (Date.now() - acc.sentAt);
  if (left > 0) await wait(left);
}
async function loginEmail(page, acc, from = "/acceder?modo=entrar") {
  await cooldown(acc);
  await page.goto(from);
  await page.waitForSelector("text=Continuar con correo electrónico");
  await page.check("input[type=checkbox]");
  await page.click("text=Continuar con correo electrónico");
  await page.fill("input[type=email]", acc.email);
  await page.click("text=Enviarme el código");
  await page.waitForSelector("input[aria-label='Código de 6 dígitos']");
  acc.sentAt = Date.now();
  await page.fill("input[aria-label='Código de 6 dígitos']", (await sb("/__state")).codes[acc.email]);
  await page.waitForURL(/\/(parejas|crear|chat)/, { timeout: 15000 });
}
async function loginGoogle(page, acc, from = "/acceder?modo=entrar") {
  await sb(`/__google-email?email=${encodeURIComponent(acc.email)}`);
  await page.goto(from);
  await page.waitForSelector("text=Continuar con Google");
  await page.check("input[type=checkbox]");
  const before = (await sb("/__state")).calls.length;
  await page.click("text=Continuar con Google");
  await page.waitForURL(/\/(parejas|crear|chat)/, { timeout: 15000 });
  return (await sb("/__state")).calls.slice(before).includes("POST /auth/v1/token?grant_type=pkce");
}
/** Destino estable (tras posibles redirecciones del cliente) y si se ha llegado a pintar un chat por el camino. */
async function settle(page) {
  await page.waitForLoadState("load");
  await page.waitForTimeout(1200);
  return path(page);
}
async function logoutFromMenu(page) {
  await page.locator("header:visible button[aria-label='Tu cuenta']").click();
  await page.getByRole("menuitem", { name: "Cerrar sesión" }).click();
  await page.waitForURL(/\/acceder\?sesion=cerrada/, { timeout: 15000 });
}
const lastStored = (page) => page.evaluate((k) => localStorage.getItem(k), LAST);
/** Vigila si en algún momento se pide la conversación de una pareja o se pinta un chat (no debe pasar tras el acceso). */
function watchChat(page) {
  const seen = { companion: 0, chatUrl: 0 };
  page.on("request", (r) => { if (/\/api\/companion(\?|$)/.test(r.url()) && r.method() === "GET") seen.companion++; });
  page.on("framenavigated", (f) => { if (f === page.mainFrame() && /\/chat(\?|$)/.test(f.url())) seen.chatUrl++; });
  return seen;
}

(async () => {
  const b = await chromium.launch();

  // 1. Correo: entrar → «Mis parejas»; abrir el chat de Bea, recargar (sigue en Bea), cerrar sesión, volver a entrar →
  //    «Mis parejas» (no el chat de Bea), con el historial intacto. En iPhone y en escritorio.
  for (const [label, dev] of [["iPhone", IPHONE], ["escritorio", DESKTOP]]) {
    const acc = await account(`mail-${label}`, ["Ana", "Bea"]);
    await sb("/__seed-messages", { character: acc.ids.Bea, start: new Date(Date.now() - 3600_000).toISOString(), count: 2, texts: ["¿Qué tal el viaje a Lisboa?", "Precioso, te traje un recuerdo"] });
    const before = await history(acc, acc.ids.Bea);
    const { ctx, page, errs } = await browser(b, acc, { dev });
    await loginEmail(page, acc);
    check(`${label} correo: el primer acceso abre «Mis parejas»`, await settle(page) === "/parejas", path(page));
    await page.locator("main:visible ul > li", { hasText: "Bea" }).getByRole("link", { name: "Chatear" }).click();
    await page.waitForURL(new RegExp(`/chat\\?p=${acc.ids.Bea}`), { timeout: 15000 });
    await page.getByText("¿Qué tal el viaje a Lisboa?").first().waitFor({ timeout: 15000 });
    await page.reload();
    await page.getByText("¿Qué tal el viaje a Lisboa?").first().waitFor({ timeout: 15000 }).catch(() => {});
    check(`${label}: recargar un chat abierto mantiene ese chat (Bea, con su conversación)`, path(page) === `/chat?p=${acc.ids.Bea}` && (await page.getByText("¿Qué tal el viaje a Lisboa?").count()) > 0, path(page));
    check(`${label}: el navegador había recordado la última pareja (Bea) antes de cerrar sesión`, (await lastStored(page)) === acc.ids.Bea);
    await logoutFromMenu(page);
    check(`${label}: cerrar sesión olvida la última pareja del navegador`, (await lastStored(page)) === null);
    const seen = watchChat(page);
    await loginEmail(page, acc);
    const dest = await settle(page);
    check(`${label} correo: cerrar sesión → volver a entrar → «Mis parejas», no el último chat`, dest === "/parejas" && seen.chatUrl === 0 && seen.companion === 0, `${dest} · chat ${seen.chatUrl} · companion ${seen.companion}`);
    await page.getByTestId("partners-count").waitFor({ timeout: 15000 });
    check(`${label}: «Mis parejas» muestra las dos parejas con el contador`, (await page.getByTestId("partners-count").innerText()).trim() === "· 2 de 2" && (await page.locator("main:visible ul > li").count()) === 2);
    check(`${label}: el historial de Bea se conserva íntegro`, JSON.stringify(await history(acc, acc.ids.Bea)) === JSON.stringify(before) && before.length === 2, JSON.stringify(before));
    check(`${label}: sin errores de JavaScript`, errs.length === 0, errs.slice(0, 2).join(" | "));
    await ctx.close();
  }

  // 2. Google: el mismo recorrido con OAuth (PKCE simulado) en la misma cuenta.
  {
    const acc = await account("google", ["Ana", "Bea"]);
    await sb("/__seed-messages", { character: acc.ids.Ana, start: new Date(Date.now() - 3600_000).toISOString(), count: 2, texts: ["Hola Ana", "Hola, ¿qué tal?"] });
    const before = await history(acc, acc.ids.Ana);
    const { ctx, page, errs } = await browser(b, acc);
    const pkce1 = await loginGoogle(page, acc);
    check("Google: el primer acceso (PKCE) abre «Mis parejas»", pkce1 && await settle(page) === "/parejas", path(page));
    await page.locator("main:visible ul > li", { hasText: "Ana" }).getByRole("link", { name: "Chatear" }).click();
    await page.waitForURL(new RegExp(`/chat\\?p=${acc.ids.Ana}`), { timeout: 15000 });
    await page.getByText("Hola Ana").first().waitFor({ timeout: 15000 });
    await logoutFromMenu(page);
    const seen = watchChat(page);
    const pkce2 = await loginGoogle(page, acc);
    const dest = await settle(page);
    check("Google: cerrar sesión → volver a entrar → «Mis parejas», no el último chat", pkce2 && dest === "/parejas" && seen.chatUrl === 0 && seen.companion === 0, `${dest} · chat ${seen.chatUrl} · companion ${seen.companion}`);
    const users = (await sb("/__state")).users.filter((u) => u.email === acc.email);
    check("Google: misma cuenta (sin duplicado) y el historial de Ana intacto", users.length === 1 && JSON.stringify(await history(acc, acc.ids.Ana)) === JSON.stringify(before));
    // Google desde «Registrarse» con la cuenta ya existente: mismo destino.
    await logoutFromMenu(page);
    await loginGoogle(page, acc, "/acceder?modo=registro");
    check("Google desde «Registrarse» con cuenta existente → «Mis parejas»", await settle(page) === "/parejas", path(page));
    check("Google: sin errores de JavaScript", errs.length === 0, errs.slice(0, 2).join(" | "));
    await ctx.close();
  }

  // 3. Sin parejas: correo y Google → /crear (también al recuperar la sesión).
  {
    const acc = await account("zero", [], null);
    const { ctx, page } = await browser(b, acc);
    await loginEmail(page, acc);
    check("sin parejas, correo → /crear", await settle(page) === "/crear", path(page));
    await logoutFromMenu(page);
    await loginGoogle(page, acc);
    check("sin parejas, Google → /crear", await settle(page) === "/crear", path(page));
    for (const from of ["/chat", "/acceder", "/auth/continue", "/parejas"]) {
      await page.goto(from);
      check(`sin parejas, con sesión: ${from} → /crear`, await settle(page) === "/crear", path(page));
    }
    await ctx.close();
  }

  // 4. Sesión recuperada, Kascai abierto desde cero y app instalada (navegador nuevo con la sesión guardada).
  const acc = await account("reopen", ["Ana", "Bea"]);
  const other = await account("ajena", ["Zoe"]);
  {
    const { ctx, page, errs } = await browser(b, acc, { session: true });
    // Restos de la sesión anterior: última pareja en localStorage (Bea).
    await page.goto("/");
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [LAST, acc.ids.Bea]);
    const cases = [
      ["/chat", "/parejas", "«/chat» sin pareja (enlace o marcador antiguo, app reabierta)"],
      ["/chat?p=", "/parejas", "«/chat?p=» vacío"],
      ["/acceder", "/parejas", "/acceder con sesión válida"],
      ["/acceder?modo=entrar", "/parejas", "«Iniciar sesión» con sesión válida"],
      ["/acceder?next=/chat", "/parejas", "parámetro de retorno antiguo next=/chat"],
      ["/auth/continue", "/parejas", "/auth/continue"],
      ["/parejas", "/parejas", "inicio de la app instalada (start_url)"],
    ];
    for (const [from, to, label] of cases) {
      const seen = watchChat(page);
      await page.goto(from);
      const dest = await settle(page);
      check(`sesión recuperada: ${label} → ${to}, sin cargar ninguna conversación`, dest === to && seen.companion === 0, `${dest} · companion ${seen.companion}`);
    }
    await page.goto("/");
    await page.waitForTimeout(800);
    check("sesión recuperada: «/» sigue siendo la portada con «Mis parejas» (sin saltar a un chat)", path(page) === "/" && (await page.locator("header:visible a", { hasText: "Mis parejas" }).count()) === 1);

    // 5. Enlace directo a una conversación concreta: se respeta si es suya; si no, «Mis parejas» sin datos ajenos.
    await page.goto(`/chat?p=${acc.ids.Ana}`);
    await page.getByLabel("Mensaje para Ana").waitFor({ timeout: 15000 }).catch(() => {});
    check("enlace directo a su pareja (Ana): abre esa conversación", path(page) === `/chat?p=${acc.ids.Ana}` && (await page.getByLabel("Mensaje para Ana").count()) === 1, path(page));
    await page.reload();
    await page.getByLabel("Mensaje para Ana").waitFor({ timeout: 15000 }).catch(() => {});
    check("recargar el enlace directo: sigue en Ana", path(page) === `/chat?p=${acc.ids.Ana}` && (await page.getByLabel("Mensaje para Ana").count()) === 1);
    await page.goto(`/chat?p=${other.ids.Zoe}`);
    const destOther = await settle(page);
    check("enlace a una pareja de otra cuenta: «Mis parejas», sin mostrar la pareja ajena", destOther === "/parejas" && (await page.getByText("Zoe").count()) === 0, destOther);
    await sb("/__character-set", { id: acc.ids.Bea, patch: { deleted_at: new Date().toISOString() } });
    await page.goto(`/chat?p=${acc.ids.Bea}`);
    const destDeleted = await settle(page);
    check("enlace a una pareja eliminada: «Mis parejas» (no abre otra conversación)", destDeleted === "/parejas", destDeleted);
    await sb("/__character-set", { id: acc.ids.Bea, patch: { deleted_at: null } });
    await page.goto("/chat?p=no-es-una-pareja");
    const destBad = await settle(page);
    check("enlace con un identificador inválido: «Mis parejas» (no abre la conversación más reciente)", destBad === "/parejas", destBad);
    check("sin errores de JavaScript (sesión recuperada y enlaces)", errs.length === 0, errs.slice(0, 2).join(" | "));
    await ctx.close();
  }

  // 6. Kascai desde cero sin la cookie de edad: la puerta de edad con next=/chat tampoco lleva al último chat.
  {
    const ctx = await b.newContext({ ...IPHONE, baseURL: BASE });
    await ctx.addCookies((await acc.api.storageState()).cookies.filter((c) => /^sb-/.test(c.name)));
    const page = await ctx.newPage();
    await page.goto("/chat");
    await page.waitForURL(/verificar-edad/);
    check("sin edad: /chat pasa por la puerta de edad (next=/chat)", path(page).startsWith("/verificar-edad?next=%2Fchat"), path(page));
    for (const [l, v] of [["Día", "1"], ["Mes", "5"], ["Año", "1990"]]) await page.selectOption(`select[aria-label=${l}]`, v);
    for (const c of await page.$$("input[type=checkbox]")) await c.check();
    await page.click("button[type=submit]");
    await page.waitForURL((u) => !u.pathname.startsWith("/verificar-edad"), { timeout: 15000 });
    check("tras la edad con sesión, next=/chat termina en «Mis parejas»", await settle(page) === "/parejas", path(page));
    await ctx.close();
  }

  // 7. Manifiesto de la app instalada: empieza siempre en «Mis parejas», en el navegador habitual (misma sesión).
  {
    const r = await fetch(BASE + "/manifest.webmanifest");
    const m = r.ok ? await r.json() : {};
    check("manifiesto: start_url «/parejas», display «browser», alcance «/»", r.ok && m.start_url === "/parejas" && m.display === "browser" && m.scope === "/", JSON.stringify(m).slice(0, 160));
    const html = await (await fetch(BASE + "/acceder", { redirect: "manual" })).text();
    check("las páginas enlazan el manifiesto", /rel="manifest" href="\/manifest\.webmanifest"/.test(html) || (await (await fetch(BASE + "/")).text()).includes('rel="manifest"'));
    // Inicio de la app instalada (start_url) según quién la abra: los controles de acceso siguen intactos.
    const start = BASE + m.start_url;
    const visitor = await b.newContext({ ...IPHONE });
    const vp = await visitor.newPage();
    await vp.goto(start);
    await vp.waitForURL(/verificar-edad/, { timeout: 15000 }).catch(() => {});
    check("app instalada, visitante sin edad: puerta de edad (next=/parejas), sin datos de parejas", path(vp).startsWith("/verificar-edad?next=%2Fparejas") && (await vp.getByTestId("partners-count").count()) === 0, path(vp));
    await visitor.close();
    const aged = await b.newContext({ ...IPHONE });
    await aged.addCookies((await acc.api.storageState()).cookies.filter((c) => !/^sb-/.test(c.name)));
    const ap = await aged.newPage();
    await ap.goto(start);
    await ap.waitForURL(/\/acceder/, { timeout: 15000 }).catch(() => {});
    check("app instalada, visitante con edad pero sin sesión: pide iniciar sesión", path(ap).startsWith("/acceder") && (await ap.getByTestId("partners-count").count()) === 0, path(ap));
    const api = await (await aged.request.get(BASE + "/api/partners")).status();
    check("app instalada sin sesión: la API de parejas sigue cerrada (401)", api === 401, String(api));
    await aged.close();
    const authed = await b.newContext({ ...IPHONE });
    await authed.addCookies((await acc.api.storageState()).cookies);
    const up = await authed.newPage();
    await up.goto(start);
    await up.getByTestId("partners-count").waitFor({ timeout: 15000 }).catch(() => {});
    check("app instalada con sesión: abre «Mis parejas» con sus parejas", await settle(up) === "/parejas" && (await up.getByTestId("partners-count").count()) === 1, path(up));
    await authed.close();
  }

  // 8. El servidor decide el destino tras el acceso: /parejas con parejas, /crear sin ellas (nunca /chat).
  {
    const r = await acc.api.get("/auth/continue", { maxRedirects: 0 });
    check("/auth/continue con parejas → /parejas", r.status() === 307 && r.headers().location.endsWith("/parejas"), `${r.status()} ${r.headers().location}`);
    await cooldown(acc);
    await acc.api.post("/api/auth/otp", { data: { email: acc.email, acceptTerms: true } });
    acc.sentAt = Date.now();
    const v = await (await acc.api.post("/api/auth/verify", { data: { email: acc.email, code: (await sb("/__state")).codes[acc.email], acceptTerms: true } })).json();
    check("verificación por correo con parejas: next «/parejas»", v.next === "/parejas", JSON.stringify(v));
  }

  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log("FAIL excepción:", String(e.message).split("\n")[0], String(e.stack).split("\n")[1]); process.exit(1); });
