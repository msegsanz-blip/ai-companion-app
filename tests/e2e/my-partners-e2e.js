// E2E (SIMULADO) de la navegación de usuarios con sesión: cabecera «Mis parejas» + perfil (portada y páginas internas),
// acceso directo a «Mis parejas» con el contador «N de M», límites solo al crear, continuar un chat, cerrar sesión y
// sesión caducada. Supabase, Venice y Stripe simulados: ninguna llamada de pago (no se genera ningún retrato).
// Uso: PORTRAIT=<webp> node tests/e2e/my-partners-e2e.js [capturas]
const { request, chromium, devices } = require("playwright");
const fs = require("fs");
const SHOTS = process.argv[2];
const BASE = process.env.BASE ?? "http://localhost:3100";
const SB = "http://127.0.0.1:3904";
const ORIGIN = new URL(BASE).origin;
const PORTRAIT = fs.readFileSync(process.env.PORTRAIT).toString("base64");
const IPHONE = devices["iPhone 13"];
const W320 = { viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
let pass = 0, fail = 0, ip = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})).json();
const LIMIT_WARNING = /Has alcanzado|Tu plan permite|elimina una|Con Basic puedes|límite/;

/** Cuenta con sesión (código por correo simulado), plan y parejas sembradas sin llamar a Venice. */
async function account(tag, plan, names) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.88.0.${++ip}` } });
  const email = `mp-${tag}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  await api.post("/api/auth/verify", { data: { email, code: (await sb("/__state")).codes[email], acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  if (plan) await sb(`/__plan?user=${uid}&id=${plan}`);
  const ids = {};
  for (const name of names) ids[name] = (await sb(`/__seed?user=${uid}`, { user: uid, name, portrait: PORTRAIT })).character;
  return { api, uid, ids, tag };
}

/** Contexto de navegador con las cookies de la cuenta (edad + sesión). */
async function browserFor(b, acc, dev = IPHONE) {
  const ctx = await b.newContext({ ...dev, baseURL: BASE });
  await ctx.addCookies((await acc.api.storageState()).cookies);
  return ctx;
}

/** Cabecera: logotipo, «Mis parejas» y perfil en una fila, sin solaparse ni salirse de la pantalla. */
async function headerGeometry(page) {
  return page.evaluate(() => {
    const h = [...document.querySelectorAll("header")].find((x) => x.offsetParent !== null);
    const r = (el) => el?.getBoundingClientRect().toJSON();
    const logo = r(h.querySelector("a[aria-label='Kascai, inicio']"));
    const mine = r([...h.querySelectorAll("a")].find((a) => a.textContent.trim() === "Mis parejas"));
    const prof = r(h.querySelector("button[aria-label='Tu cuenta']"));
    const vw = document.documentElement.clientWidth;
    const texts = [...h.querySelectorAll("a, button")].filter((e) => e.offsetParent !== null && !e.getAttribute("aria-label")).map((e) => e.textContent.trim());
    return { logo, mine, prof, vw, docW: document.documentElement.scrollWidth, height: h.getBoundingClientRect().height, texts };
  });
}
function rowOk(g) {
  if (!g.logo || !g.mine || !g.prof) return false;
  const mid = (x) => x.top + x.height / 2;
  return g.logo.right <= g.mine.left && g.mine.right <= g.prof.left && g.prof.right <= g.vw && g.logo.left >= 0 && g.docW <= g.vw &&
    Math.abs(mid(g.mine) - mid(g.prof)) < 3 && Math.abs(mid(g.logo) - mid(g.mine)) < 4 && g.height <= 66;
}

/** Estado de «Mis parejas» tal como lo ve el usuario. */
async function partnersView(page) {
  await page.getByTestId("partners-count").waitFor({ timeout: 15000 });
  await page.waitForTimeout(300);
  const main = await page.locator("main:visible").innerText();
  return {
    count: (await page.getByTestId("partners-count").innerText()).trim(),
    cards: await page.locator("main:visible ul > li").count(),
    chat: await page.locator("main:visible ul > li").getByRole("link", { name: "Chatear" }).count(),
    create: await page.getByRole("link", { name: "Crear pareja" }).count(),
    warning: LIMIT_WARNING.test(main),
    names: await page.locator("main ul > li p.font-display").allInnerTexts(),
  };
}

(async () => {
  const b = await chromium.launch();

  // 1. Visitante sin sesión: cabecera de visitante; «Mis parejas» no es accesible sin edad ni sesión
  {
    const ctx = await b.newContext({ ...IPHONE, baseURL: BASE });
    const p = await ctx.newPage();
    await p.goto("/");
    const g = await headerGeometry(p);
    check("visitante: cabecera «Iniciar sesión | Registrarse», sin «Mis parejas» ni perfil", JSON.stringify(g.texts) === JSON.stringify(["Iniciar sesión", "Registrarse"]) && !g.prof, g.texts.join(" | "));
    const res = await p.goto("/parejas");
    check("visitante: /parejas pide antes la verificación de edad", new URL(p.url()).pathname === "/verificar-edad" && res.ok(), p.url());
    const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN } });
    await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
    await ctx.addCookies((await api.storageState()).cookies);
    await p.goto("/parejas");
    check("visitante con edad y sin sesión: /parejas lleva a iniciar sesión", new URL(p.url()).pathname === "/acceder", p.url());
    await ctx.close();
  }

  // 2. Escenarios de plan: contador, tarjetas, «Chatear», «Crear pareja» solo con hueco y sin avisos de límite
  const scenarios = [
    ["1de1", null, ["Gala"], "· 1 de 1", false],
    ["1de2", "basic", ["Dani"], "· 1 de 2", true],
    ["2de2", "basic", ["Dani", "Eva"], "· 2 de 2", false],
    ["2de3", "premium", ["Ana", "Bea"], "· 2 de 3", true],
    ["3de3", "premium", ["Ana", "Bea", "Carla"], "· 3 de 3", false],
  ];
  const accounts = {};
  for (const [tag, plan, names, expected, canCreate] of scenarios) {
    const acc = (accounts[tag] = await account(tag, plan, names));
    const ctx = await browserFor(b, acc);
    const p = await ctx.newPage();
    const errs = [];
    p.on("pageerror", (e) => errs.push(e.message));
    // Desde la portada: cabecera de usuario y «Mis parejas» directamente
    await p.goto("/");
    const g = await headerGeometry(p);
    check(`${tag}: portada con sesión → cabecera «Mis parejas» + perfil en una fila (iPhone)`, JSON.stringify(g.texts) === JSON.stringify(["Mis parejas"]) && rowOk(g), `${g.texts.join(" | ")} · alto ${Math.round(g.height)}`);
    if (SHOTS && tag === "2de3") await p.screenshot({ path: `${SHOTS}/portada-con-sesion-iphone.png` });
    await p.locator("header:visible").getByRole("link", { name: "Mis parejas" }).click();
    await p.waitForURL(/\/parejas$/, { timeout: 15000 });
    const v = await partnersView(p);
    check(`${tag}: «Mis parejas» abre /parejas con el contador «${expected}», ${names.length} tarjeta(s) con «Chatear»`, v.count === expected && v.cards === names.length && v.chat === names.length, JSON.stringify(v));
    check(`${tag}: sin avisos de límite en «Mis parejas»; «Crear pareja» ${canCreate ? "disponible" : "oculto (plan completo)"}`, !v.warning && v.create === (canCreate ? 1 : 0), JSON.stringify({ warning: v.warning, create: v.create }));
    if (SHOTS && (tag === "2de3" || tag === "3de3")) await p.screenshot({ path: `${SHOTS}/mis-parejas-${tag}-iphone.png` });
    // Recarga directa de la URL
    await p.reload();
    const v2 = await partnersView(p);
    check(`${tag}: recargar /parejas mantiene el contador y las parejas`, v2.count === expected && v2.cards === names.length);
    check(`${tag}: sin errores de JavaScript`, errs.length === 0, errs.join(" | "));
    await ctx.close();
  }

  // 3. Sin parejas: «Mis parejas» abre directamente el formulario de creación (sin avisos)
  {
    const acc = await account("0", null, []);
    const ctx = await browserFor(b, acc);
    const p = await ctx.newPage();
    await p.goto("/");
    await p.locator("header:visible").getByRole("link", { name: "Mis parejas" }).click();
    await p.waitForURL(/\/crear$/, { timeout: 15000 });
    await p.getByPlaceholder("Ej. Nora").waitFor({ timeout: 10000 });
    const main = await p.locator("main:visible").innerText();
    check("sin parejas: «Mis parejas» lleva al formulario /crear, sin avisos de límite", (await p.getByPlaceholder("Ej. Nora").isVisible()) && !LIMIT_WARNING.test(main) && !/Ya tienes/.test(main));
    const back = await p.evaluate(() => history.length);
    check("sin parejas: /parejas no queda como pantalla intermedia en el historial", back <= 3, String(back));
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/sin-parejas-crear-iphone.png` });
    await ctx.close();
  }

  // 4. Parejas eliminadas: no cuentan ni aparecen
  {
    const acc = await account("borradas", "premium", ["Ana", "Bea", "Carla"]);
    await sb("/__character-set", { id: acc.ids.Carla, patch: { deleted_at: new Date().toISOString() } });
    const ctx = await browserFor(b, acc);
    const p = await ctx.newPage();
    await p.goto("/parejas");
    const v = await partnersView(p);
    check("con 1 pareja eliminada: contador «· 2 de 3», sin la eliminada y con «Crear pareja»", v.count === "· 2 de 3" && v.cards === 2 && !v.names.some((n) => n.startsWith("Carla")) && v.create === 1, JSON.stringify(v));
    await ctx.close();
  }

  // 5. Eliminar una pareja desde «Mis parejas» actualiza el contador y vuelve a permitir crear
  {
    const acc = await account("borrar-ui", "basic", ["Dani", "Eva"]);
    const ctx = await browserFor(b, acc);
    const p = await ctx.newPage();
    await p.goto("/parejas");
    const before = await partnersView(p);
    const card = p.locator("main:visible ul > li", { hasText: "Eva" });
    await card.getByRole("button", { name: "Eliminar" }).click();
    await card.locator("input").last().fill("Eva");
    await card.getByRole("button", { name: "Eliminar a Eva" }).click();
    await p.getByText("Eva se ha eliminado").waitFor({ timeout: 10000 });
    const after = await partnersView(p);
    check("eliminar una pareja: el contador pasa de «· 2 de 2» a «· 1 de 2» y aparece «Crear pareja»", before.count === "· 2 de 2" && before.create === 0 && after.count === "· 1 de 2" && after.cards === 1 && after.create === 1, `${before.count} → ${after.count}`);
    await ctx.close();
  }

  // 6. Plan completo: /crear muestra el aviso contextual con «Ir a Mis parejas» y «Ver planes»; nada se bloquea
  for (const [tag, heading] of [["3de3", "Ya tienes 3 parejas"], ["2de2", "Ya tienes 2 parejas"], ["1de1", "Tu plan no permite más parejas activas"]]) {
    const ctx = await browserFor(b, accounts[tag]);
    const p = await ctx.newPage();
    await p.goto("/crear");
    await p.getByRole("heading", { name: heading }).waitFor({ timeout: 10000 }).catch(() => {});
    const ok = (await p.getByRole("heading", { name: heading }).count()) === 1 && (await p.getByRole("link", { name: "Ir a Mis parejas" }).count()) === 1 && (await p.getByRole("link", { name: "Ver planes" }).count()) === 1 && (await p.getByPlaceholder("Ej. Nora").count()) === 0;
    check(`${tag}: /crear con el plan completo → «${heading}» con «Ir a Mis parejas» y «Ver planes» (sin formulario)`, ok);
    if (SHOTS && tag === "3de3") { await p.waitForTimeout(800); await p.screenshot({ path: `${SHOTS}/crear-plan-completo-iphone.png` }); }
    await p.getByRole("link", { name: "Ir a Mis parejas" }).click();
    await p.waitForURL(/\/parejas$/);
    const v = await partnersView(p);
    check(`${tag}: desde el aviso, «Ir a Mis parejas» muestra todas sus parejas para chatear`, v.cards === v.chat && v.cards > 0 && !v.warning, v.count);
    await ctx.close();
  }

  // 7. Continuar un chat existente desde «Mis parejas» (historial anterior; recarga directa de /chat?p=)
  {
    const acc = accounts["2de3"];
    await sb("/__seed-messages", { character: acc.ids.Bea, start: new Date(Date.now() - 3600_000).toISOString(), count: 2, texts: ["¿Qué tal el viaje a Lisboa?", "Precioso, te traje un recuerdo"] });
    const ctx = await browserFor(b, acc);
    const p = await ctx.newPage();
    await p.goto("/parejas");
    await partnersView(p);
    await p.locator("main:visible ul > li", { hasText: "Bea" }).getByRole("link", { name: "Chatear" }).click();
    await p.waitForURL(new RegExp(`/chat\\?p=${acc.ids.Bea}`), { timeout: 15000 });
    await p.getByText("¿Qué tal el viaje a Lisboa?").waitFor({ timeout: 15000 }).catch(() => {});
    check("«Chatear» abre el chat de esa pareja con la conversación anterior", (await p.getByText("¿Qué tal el viaje a Lisboa?").count()) > 0 && (await p.getByText("Precioso, te traje un recuerdo").count()) > 0);
    await p.reload();
    await p.getByText("Precioso, te traje un recuerdo").waitFor({ timeout: 15000 }).catch(() => {});
    check("recargar /chat?p= mantiene la pareja y su conversación", (await p.getByText("Precioso, te traje un recuerdo").count()) > 0);
    // Desde el chat se vuelve a «Mis parejas» con la flecha
    await p.locator("header:visible a[aria-label='Mis parejas']").click();
    await p.waitForURL(/\/parejas$/);
    check("desde el chat, la flecha vuelve a «Mis parejas»", (await partnersView(p)).count === "· 2 de 3");
    await ctx.close();
  }

  // 8. Desde páginas internas (/cuenta, /planes): cabecera «Mis parejas» + perfil; 320 px en una fila; menú por encima
  {
    const acc = accounts["3de3"];
    for (const [w, dev] of [["iPhone", IPHONE], ["320", W320]]) {
      const ctx = await browserFor(b, acc, dev);
      const p = await ctx.newPage();
      for (const path of ["/", "/cuenta", "/planes", "/crear"]) {
        await p.goto(path);
        await p.locator("header:visible button[aria-label='Tu cuenta']").waitFor({ timeout: 10000 });
        await p.waitForTimeout(400);
        const g = await headerGeometry(p);
        check(`${w} ${path}: «Mis parejas» y perfil caben en una fila, sin solaparse ni desbordar`, rowOk(g) && g.texts.includes("Mis parejas") && !g.texts.some((t) => /Entrar|Crear mi pareja|Ir al chat/.test(t)), `${g.texts.join(" | ")} · doc ${g.docW}/${g.vw} · alto ${Math.round(g.height)}`);
        if (SHOTS && w === "320" && path === "/") await p.screenshot({ path: `${SHOTS}/portada-con-sesion-320.png` });
      }
      for (const path of ["/cuenta", "/planes"]) {
        await p.goto(path);
        await p.locator("header:visible").getByRole("link", { name: "Mis parejas" }).click();
        await p.waitForURL(/\/parejas$/, { timeout: 15000 });
        check(`${w}: «Mis parejas» desde ${path} abre /parejas con todas sus parejas`, (await partnersView(p)).cards === 3);
      }
      // Menú de perfil en «Mis parejas»: por encima de las fotos; su «Mis parejas» y el logotipo funcionan
      await p.getByRole("button", { name: "Tu cuenta" }).click();
      const menu = p.getByRole("menu", { name: "Tu cuenta" });
      await menu.waitFor();
      await p.waitForTimeout(300);
      const covered = await menu.evaluate((m) => [...m.querySelectorAll('[role="menuitem"]')].filter((el) => { const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !(t && el.contains(t)); }).map((el) => el.textContent.trim()));
      const box = await menu.boundingBox();
      check(`${w}: el menú de perfil se abre por encima del contenido y dentro de la pantalla`, covered.length === 0 && box.x >= 0 && box.x + box.width <= (dev.viewport.width + 0.5), covered.join(", "));
      if (SHOTS && w === "iPhone") await p.screenshot({ path: `${SHOTS}/mis-parejas-menu-iphone.png` });
      await menu.getByRole("menuitem", { name: "Perfil y configuración" }).click();
      await p.waitForURL(/\/cuenta$/);
      await p.locator("header:visible a[aria-label='Kascai, inicio']").click();
      await p.waitForURL(BASE + "/");
      await p.waitForTimeout(500);
      const g = await headerGeometry(p);
      const me = await p.request.get(BASE + "/api/auth/me");
      check(`${w}: el logotipo lleva a la portada sin cerrar la sesión (cabecera de usuario y sesión válida)`, g.texts.includes("Mis parejas") && me.status() === 200);
      await ctx.close();
    }
  }

  // 9. Sin parpadeo: con sesión real, la portada pinta «Mis parejas | [perfil]» desde el primer fotograma
  for (const [w, dev] of [["iPhone", IPHONE], ["escritorio", { viewport: { width: 1280, height: 900 } }]]) {
    const ctx = await browserFor(b, accounts["2de3"], dev);
    const p = await ctx.newPage();
    await p.addInitScript(() => {
      window.__seen = [];
      const tick = () => {
        const h = document.querySelector("header");
        if (h) {
          const t = [...h.querySelectorAll("a, button[aria-label='Tu cuenta']")].filter((a) => a.offsetParent !== null && (a.tagName === "BUTTON" || !a.getAttribute("aria-label"))).map((a) => (a.tagName === "BUTTON" ? "[perfil]" : a.textContent.trim())).join(" | ");
          if (t && window.__seen[window.__seen.length - 1] !== t) window.__seen.push(t);
        }
        if (performance.now() < 2500) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await p.goto("/", { waitUntil: "load" });
    await p.waitForTimeout(1200);
    const seen = (await p.evaluate(() => window.__seen)).join(" → ");
    check(`${w}: portada con sesión sin parpadeo ni salto (solo «Mis parejas | [perfil]» desde el primer fotograma)`, seen === "Mis parejas | [perfil]", seen);
    await ctx.close();
  }

  // 10. Cerrar sesión: vuelve a la cabecera de visitante y «Mis parejas» pide iniciar sesión
  {
    const acc = await account("logout", null, ["Gala"]);
    const ctx = await browserFor(b, acc);
    const p = await ctx.newPage();
    await p.goto("/parejas");
    await partnersView(p);
    await p.getByRole("button", { name: "Tu cuenta" }).click();
    await p.getByRole("menuitem", { name: "Cerrar sesión" }).click();
    await p.waitForURL(/\/acceder\?sesion=cerrada/, { timeout: 15000 });
    await p.goto("/");
    const g = await headerGeometry(p);
    check("tras cerrar sesión: cabecera de visitante en la portada", JSON.stringify(g.texts) === JSON.stringify(["Iniciar sesión", "Registrarse"]) && !g.prof, g.texts.join(" | "));
    await p.goto("/parejas");
    check("tras cerrar sesión: /parejas lleva a iniciar sesión", new URL(p.url()).pathname === "/acceder", p.url());
    await ctx.close();
  }

  // 11. Sesión caducada (cookie de sesión que Supabase ya no acepta): el menú lo explica y «Mis parejas» lleva a iniciar sesión
  {
    const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN } });
    await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
    const ctx = await b.newContext({ ...IPHONE, baseURL: BASE });
    await ctx.addCookies([...(await api.storageState()).cookies, { name: "sb-127-auth-token", value: "base64-eyJ4IjoxfQ", url: BASE }]);
    const p = await ctx.newPage();
    await p.goto("/");
    await p.waitForTimeout(800);
    await p.getByRole("button", { name: "Tu cuenta" }).click();
    const menuText = await p.getByRole("menu", { name: "Tu cuenta" }).innerText();
    check("sesión caducada: el menú de perfil dice que la sesión ha caducado y ofrece «Iniciar sesión»", /Tu sesión ha caducado/.test(menuText) && (await p.getByRole("menuitem", { name: "Iniciar sesión" }).count()) === 1 && !/Cerrar sesión/.test(menuText), menuText.replace(/\n/g, " | "));
    await p.keyboard.press("Escape");
    await p.locator("header:visible").getByRole("link", { name: "Mis parejas" }).click();
    await p.waitForURL(/\/acceder/, { timeout: 15000 });
    check("sesión caducada: «Mis parejas» lleva a iniciar sesión (sin mostrar datos)", new URL(p.url()).pathname === "/acceder" && (await p.locator("main:visible ul > li").count()) === 0, p.url());
    const api2 = await p.request.get(BASE + "/api/partners");
    check("sesión caducada: la API de parejas responde 401", api2.status() === 401, String(api2.status()));
    await ctx.close();
  }

  // 12. Límites sin cambios en el servidor (API): prueba 1, Basic 2, Premium 3
  {
    const st = await Promise.all(["1de1", "2de2", "3de3"].map(async (t) => (await accounts[t].api.get("/api/partners")).json()));
    check("API: límites del plan sin cambios (prueba 1, Basic 2, Premium 3) y crear solo con hueco", st[0].planLimit === 1 && st[1].planLimit === 2 && st[2].planLimit === 3 && st.every((s) => s.canCreate !== "allowed"), st.map((s) => `${s.planLimit}/${s.canCreate}`).join(", "));
  }

  await b.close();
  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
