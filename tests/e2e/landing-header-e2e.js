// E2E de la cabecera de inicio para visitantes (SIMULADO: app real + Supabase simulado).
// Solo logotipo, «Iniciar sesión» y «Registrarse»; sin navegación superior; las secciones siguen en la página.
// Uso: node tests/e2e/landing-header-e2e.js [http://localhost:3100] [directorio de capturas]
const { chromium, devices } = require("playwright");
const BASE = process.argv[2] ?? "http://localhost:3100";
const SHOTS = process.argv[3];
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };

const VIEWPORTS = [
  ["320", { viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
  ["iPhone", devices["iPhone 13"]],
  ["tablet", { viewport: { width: 768, height: 1024 } }],
  ["escritorio", { viewport: { width: 1280, height: 900 } }],
];

(async () => {
  const b = await chromium.launch();
  for (const [name, dev] of VIEWPORTS) {
    const ctx = await b.newContext({ ...dev, baseURL: BASE });
    const p = await ctx.newPage();
    const errs = [];
    p.on("pageerror", (e) => errs.push(e.message));
    await p.goto("/");
    await p.waitForTimeout(600);
    const h = await p.evaluate(() => {
      const header = document.querySelector("header");
      const r = header.getBoundingClientRect();
      const links = [...header.querySelectorAll("a")].map((a) => ({ text: a.textContent.trim(), href: a.getAttribute("href"), label: a.getAttribute("aria-label"), r: a.getBoundingClientRect().toJSON() }));
      return { height: r.height, links, navs: header.querySelectorAll("nav").length, docW: document.documentElement.scrollWidth, vw: window.innerWidth, pos: getComputedStyle(header).position };
    });
    const texts = h.links.map((l) => l.label ?? l.text);
    check(`${name}: cabecera con solo logotipo, «Iniciar sesión» y «Registrarse»`, JSON.stringify(texts) === JSON.stringify(["Kascai, inicio", "Iniciar sesión", "Registrarse"]), texts.join(" | "));
    check(`${name}: sin navegación superior (Planes, FAQ, Características, Cómo funciona)`, h.navs === 0 && !h.links.some((l) => (l.href ?? "").startsWith("#")));
    const login = h.links.find((l) => l.text === "Iniciar sesión"), signup = h.links.find((l) => l.text === "Registrarse"), logo = h.links[0];
    check(`${name}: destinos distintos (entrar / registro)`, login?.href === "/acceder?modo=entrar" && signup?.href === "/acceder?modo=registro");
    const inside = (r) => r.left >= 0 && r.right <= h.vw && r.width > 0;
    check(`${name}: ambos botones visibles dentro de la pantalla, sin desbordamiento`, inside(login.r) && inside(signup.r) && h.docW <= h.vw, `doc ${h.docW} / vw ${h.vw}; registro hasta ${signup.r.right.toFixed(1)}`);
    const rightGap = h.vw - signup.r.right, leftGap = logo.r.left;
    check(`${name}: margen derecho igual o mayor que el izquierdo del logotipo (alineación)`, rightGap >= Math.min(leftGap, 20) - 0.5, `izq ${leftGap.toFixed(1)} / der ${rightGap.toFixed(1)}`);
    check(`${name}: botones de una línea, sin solaparse con el logotipo`, login.r.left >= logo.r.right && signup.r.left >= login.r.right && login.r.height <= 44 && signup.r.height <= 44);
    check(`${name}: cabecera de una sola fila (${Math.round(h.height)} px) y sticky`, h.height <= 66 && h.pos === "sticky");
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/inicio-cabecera-${name}.png` });

    // Secciones accesibles con scroll y la cabecera se mantiene arriba
    for (const id of ["como-funciona", "caracteristicas", "planes", "faq"]) {
      const sec = p.locator(`#${id}`);
      const ok = (await sec.count()) === 1;
      if (ok) await sec.scrollIntoViewIfNeeded();
      check(`${name}: sección #${id} presente y visible con scroll`, ok && (await sec.isVisible()));
    }
    const top = await p.evaluate(() => document.querySelector("header").getBoundingClientRect().top);
    check(`${name}: tras el scroll la cabecera sigue fija arriba`, Math.abs(top) < 1 && (await p.locator("header >> text=Registrarse").isVisible()));
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/inicio-faq-${name}.png` });
    check(`${name}: sin errores de JavaScript`, errs.length === 0, errs.join(" | "));
    await ctx.close();
  }

  // Sin parpadeo: con cookie de sesión el proxy sirve la variante estática con la cabecera de usuario. Se registra en el
  // navegador cada estado pintado de la cabecera desde el primer fotograma: nunca debe verse la variante equivocada.
  const paintedHeaders = async (dev, cookie, blockJs) => {
    const ctx = await b.newContext({ ...dev, baseURL: BASE });
    if (cookie) await ctx.addCookies([{ name: cookie, value: "base64-eyJ4IjoxfQ", url: BASE }]);
    const p = await ctx.newPage();
    if (blockJs) await p.route(/\/_next\/static\/chunks\/.*\.js/, (route) => route.abort());
    await p.addInitScript(() => {
      window.__seen = [];
      const tick = () => {
        const h = document.querySelector("header");
        if (h) {
          // Enlaces visibles (sin el logotipo) y, si está, el icono de perfil: todo lo que se pinta a la derecha.
          const t = [...h.querySelectorAll("a, button[aria-label='Tu cuenta']")]
            .filter((a) => a.offsetParent !== null && (a.tagName === "BUTTON" || !a.getAttribute("aria-label")))
            .map((a) => (a.tagName === "BUTTON" ? "[perfil]" : a.textContent.trim()))
            .join(" | ");
          if (t && window.__seen[window.__seen.length - 1] !== t) window.__seen.push(t);
        }
        if (performance.now() < 2500) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await p.goto("/", { waitUntil: "load" });
    await p.waitForTimeout(1200);
    const seen = await p.evaluate(() => window.__seen);
    const path = new URL(p.url()).pathname;
    await ctx.close();
    return { seen: seen.join(" → "), path };
  };
  for (const [dname, dev] of [["iPhone", devices["iPhone 13"]], ["escritorio", { viewport: { width: 1280, height: 900 } }]]) {
    for (const blockJs of [false, true]) {
      const tag = `${dname}${blockJs ? ", sin JS de la app" : ""}`;
      const anon = await paintedHeaders(dev, null, blockJs);
      check(`${tag}: sin sesión, solo se pinta «Iniciar sesión | Registrarse»`, anon.seen === "Iniciar sesión | Registrarse", anon.seen);
      const user = await paintedHeaders(dev, "sb-127-auth-token", blockJs);
      check(`${tag}: con sesión, solo se pinta «Mis parejas | [perfil]» desde el primer fotograma (sin parpadeo ni salto del icono) y la dirección sigue siendo «/»`, user.seen === "Mis parejas | [perfil]" && user.path === "/", `${user.seen} · ${user.path}`);
    }
  }
  const chunked = await paintedHeaders(devices["iPhone 13"], "sb-127-auth-token.0", false);
  check("cookie de sesión troceada (.0): cabecera de usuario", chunked.seen === "Mis parejas | [perfil]", chunked.seen);
  const verifierOnly = await paintedHeaders(devices["iPhone 13"], "sb-127-auth-token-code-verifier", false);
  check("solo el verificador PKCE (acceso a medias): cabecera de visitante", verifierOnly.seen === "Iniciar sesión | Registrarse", verifierOnly.seen);
  const variant = await (await fetch(BASE + "/inicio-con-sesion")).text();
  check("la variante con sesión no se indexa y su canónica es «/»", /<meta name="robots" content="noindex/.test(variant) && /rel="canonical" href="[^"]*\/"/.test(variant));

  // Puerta de edad en un móvil lento: el formulario está inactivo hasta hidratar, así que no se pierde nada
  {
    const ctx = await b.newContext({ ...devices["iPhone 13"], baseURL: BASE });
    const p = await ctx.newPage();
    let release;
    const gate = new Promise((r) => (release = r));
    await p.route(/\/_next\/static\/chunks\/.*\.js/, async (route) => { await gate; await route.continue(); });
    await p.goto("/verificar-edad?next=%2Facceder%3Fmodo%3Dregistro", { waitUntil: "domcontentloaded" });
    const pre = await p.evaluate(() => ({ fs: document.querySelector("form > fieldset")?.disabled, day: document.querySelector("select")?.matches(":disabled"), box: document.querySelector("input[type=checkbox]")?.matches(":disabled"), send: document.querySelector("button[type=submit]")?.matches(":disabled") }));
    check("edad sin hidratar: controles inactivos (no se puede rellenar algo que se perdería)", pre.fs === true && pre.day === true && pre.box === true && pre.send === true, JSON.stringify(pre));
    release();
    for (const [l, v] of [["Día", "1"], ["Mes", "5"], ["Año", "1990"]]) await p.selectOption(`select[aria-label=${l}]`, v);
    for (const c of await p.$$("input[type=checkbox]")) await c.check();
    await p.click("button[type=submit]");
    await p.waitForURL(/\/acceder\?modo=registro/, { timeout: 15000 });
    check("edad tras hidratar: se completa y vuelve a la acción elegida (registro)", (await p.locator("h1").innerText()) === "Crea tu cuenta");
    await ctx.close();
  }

  // Cada botón abre su acción (tras la puerta de edad, que conserva el modo elegido)
  for (const [btnText, title, other] of [["Iniciar sesión", "Inicia sesión", "/acceder?modo=registro"], ["Registrarse", "Crea tu cuenta", "/acceder?modo=entrar"]]) {
    const ctx = await b.newContext({ ...devices["iPhone 13"], baseURL: BASE });
    const p = await ctx.newPage();
    await p.goto("/");
    await p.click(`header >> text=${btnText}`);
    await p.waitForURL(/verificar-edad/);
    for (const [l, v] of [["Día", "1"], ["Mes", "5"], ["Año", "1990"]]) await p.selectOption(`select[aria-label=${l}]`, v);
    for (const c of await p.$$("input[type=checkbox]")) await c.check();
    await p.click("button[type=submit]");
    await p.waitForURL(/\/acceder\?modo=/);
    const h1 = await p.locator("h1").innerText();
    check(`«${btnText}» → puerta de edad → /acceder con «${title}»`, h1 === title && (await p.locator(`a[href='${other}']`).count()) === 1, `${p.url()} · ${h1}`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/acceder-${btnText.replace(/\W+/g, "-")}.png` });
    await ctx.close();
  }
  // Sin modo, /acceder sigue igual (enlaces internos, «sesión cerrada», etc.)
  const ctx = await b.newContext({ baseURL: BASE });
  const p = await ctx.newPage();
  await p.goto("/");
  await p.goto("/acceder");
  if (p.url().includes("verificar-edad")) {
    for (const [l, v] of [["Día", "1"], ["Mes", "5"], ["Año", "1990"]]) await p.selectOption(`select[aria-label=${l}]`, v);
    for (const c of await p.$$("input[type=checkbox]")) await c.check();
    await p.click("button[type=submit]");
    await p.waitForURL(/\/acceder/);
  }
  check("/acceder sin modo: textos generales de siempre", (await p.locator("h1").innerText()) === "Entra o crea tu cuenta");
  console.log(`\n${pass} pass, ${fail} fail`);
  await b.close();
  process.exit(fail ? 1 : 0);
})();
