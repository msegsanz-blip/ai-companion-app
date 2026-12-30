// E2E (SIMULADO) del diseño de la portada pública: CTA «Crear mi pareja gratis» centrado y a todo el ancho en móvil
// (con «Ver cómo funciona» debajo, mismo ancho), segundo CTA justo después de la conversación de ejemplo, tarjetas
// informativas centradas, tarjetas de planes sin cambios y portada con sesión con «Ir a Mis parejas».
// Uso: node tests/e2e/landing-cta-e2e.js [capturas] [prefijo]   (servidor en :3100, Supabase simulado en :3904)
const { request, chromium, devices } = require("playwright");
const SHOTS = process.argv[2];
const PREFIX = process.argv[3] ?? "despues";
const BASE = process.env.BASE ?? "http://localhost:3100";
const SB = "http://127.0.0.1:3904";
const ORIGIN = new URL(BASE).origin;
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const mobile = (w, h) => ({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const SIZES = [
  ["320", mobile(320, 640)],
  ["360", mobile(360, 740)],
  ["375", devices["iPhone 8"]],
  ["390", devices["iPhone 13"]],
  ["430", devices["iPhone 14 Pro Max"]],
  ["Pixel 7", devices["Pixel 7"]],
  ["tableta 768", devices["iPad Mini"]],
  ["escritorio 1280", { viewport: { width: 1280, height: 900 } }],
  ["escritorio 1440", { viewport: { width: 1440, height: 900 } }],
];

/** Geometría de la portada: CTA, orden respecto a la conversación, tarjetas y planes. */
const measure = (page) =>
  page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const main = document.querySelector("main");
    const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, w: r.width, h: r.height, t: r.top + scrollY, cx: r.left + r.width / 2 }; };
    const ctas = [...main.querySelectorAll("a")].filter((a) => /Crear mi pareja gratis|Ir a Mis parejas|Ver cómo funciona|^Crear mi pareja$/.test(a.textContent.trim()));
    const hero = main.querySelector("section");
    const heroLinks = [...hero.querySelectorAll("a")].map((a) => ({ text: a.textContent.trim(), href: a.getAttribute("href"), ...box(a), radius: getComputedStyle(a).borderRadius, bg: getComputedStyle(a).backgroundColor }));
    const chat = main.querySelector("[aria-label='Ejemplo de conversación en lofyou']");
    const chatBox = box(chat);
    // Elemento siguiente a la caja de conversación en el orden del documento.
    const all = [...main.querySelectorAll("a, section, [aria-label='Ejemplo de conversación en lofyou']")];
    const afterChat = all.slice(all.indexOf(chat) + 1).find((e) => !chat.contains(e));
    const cards = (sel) => [...document.querySelectorAll(sel)].map((li) => {
      const kids = [...li.children].filter((k) => k.getClientRects().length);
      const r = li.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(li).paddingLeft);
      return {
        align: kids.map((k) => getComputedStyle(k).textAlign),
        centers: kids.map((k) => { const kr = k.getBoundingClientRect(); return Math.round(kr.left + kr.width / 2 - (r.left + r.width / 2)); }),
        gaps: kids.slice(1).map((k, i) => Math.round(k.getBoundingClientRect().top - kids[i].getBoundingClientRect().bottom)),
        pad,
        style: [getComputedStyle(li).backgroundColor, getComputedStyle(li).borderRadius, getComputedStyle(li).borderTopColor].join(" "),
      };
    });
    const plans = [...document.querySelectorAll("[data-testid^=plan-]")].map((c) => ({ id: c.dataset.testid, align: getComputedStyle(c).textAlign, html: c.innerHTML.length, w: Math.round(c.getBoundingClientRect().width), h: Math.round(c.getBoundingClientRect().height) }));
    return {
      vw, sw: document.documentElement.scrollWidth, scale: visualViewport.scale,
      heroLinks, chatBox, afterChat: afterChat ? { tag: afterChat.tagName, text: afterChat.textContent.trim().slice(0, 40), href: afterChat.getAttribute("href"), ...box(afterChat) } : null,
      ctaCount: ctas.length, ctas: ctas.map((a) => a.textContent.trim()),
      // Hero: etiqueta, título y descripción centrados sobre el mismo eje que los botones.
      heroText: (() => {
        const col = hero.querySelector("h1").parentElement;
        const r = col.getBoundingClientRect(); const axis = r.left + r.width / 2;
        const c = (el) => { const q = el.getBoundingClientRect(); return Math.round((q.left + q.width / 2 - axis) * 10) / 10; };
        const pill = [...col.children].find((k) => /Solo \+18/.test(k.textContent));
        const h1 = col.querySelector("h1"); const desc = [...col.querySelectorAll("p")].find((x) => /Crea tu pareja ideal/.test(x.textContent));
        const btn = col.querySelector("a");
        return { pill: c(pill), h1: c(h1), desc: c(desc), btn: c(btn), h1Align: getComputedStyle(h1).textAlign, descAlign: getComputedStyle(desc).textAlign, pink: getComputedStyle(h1.querySelector(".text-brand")).color !== getComputedStyle(h1).color,
          // Dos líneas: «Tu pareja virtual.» y «Fantasías sin filtros.», cada una en una sola línea y la segunda no más ancha.
          lines: [...h1.querySelectorAll("span.block")].map((el) => { const rg = document.createRange(); rg.selectNodeContents(el); const rs = [...rg.getClientRects()]; return { w: Math.max(...rs.map((x) => x.width)), n: new Set(rs.map((x) => Math.round(x.top))).size }; }),
          start: (() => { const e = desc.querySelector(".text-brand"); return e ? { text: e.textContent, pink: getComputedStyle(e).color !== getComputedStyle(desc).color } : null; })() };
      })(),
      commonFeatures: /Todos incluyen su memoria/.test(main.innerText),
      // Pie: logotipo, texto y enlaces legales centrados respecto a la página.
      footer: (() => {
        const f = document.querySelector("footer"); if (!f) return null;
        const c = (el) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2 - vw / 2; };
        const logo = f.querySelector("a[aria-label='lofyou, inicio'] > span") || f.querySelector("a[aria-label='lofyou, inicio']");
        const text = [...f.querySelectorAll("p")].find((p) => /mayores de 18/.test(p.textContent));
        const nav = f.querySelector("nav[aria-label='Legal']");
        const links = [...nav.querySelectorAll("a")].map((a) => a.getBoundingClientRect());
        const navC = (Math.min(...links.map((r) => r.left)) + Math.max(...links.map((r) => r.right))) / 2 - vw / 2;
        return { logo: c(logo), text: c(text), textAlign: getComputedStyle(text).textAlign, nav: navC };
      })(),
      // Llamadas de captación (a /crear o «Crear mi pareja…») de la portada, salvo los botones de las tarjetas de
      // planes («Empezar gratis»…), que se mantienen exactamente como estaban.
      capture: [...main.querySelectorAll("a")].filter((a) => !a.closest("[data-testid^='plan-']") && (a.getAttribute("href") === "/crear" || /Crear mi pareja/.test(a.textContent))).map((a) => ({ text: a.textContent.trim(), href: a.getAttribute("href") })),
      freeText: /Gratis para empezar\. Sin tarjeta\./.test(main.innerText),
      steps: cards("#como-funciona li"), features: cards("#caracteristicas li"), plans,
      brandBg: getComputedStyle(document.querySelector("[data-testid=plan-basic] a")).backgroundColor,
      pagePad: parseFloat(getComputedStyle(hero.querySelector("div.relative")).paddingLeft),
    };
  });

(async () => {
  const b = await chromium.launch();
  const planBaseline = {};
  for (const [label, dev] of SIZES) {
    const ctx = await b.newContext({ ...dev, baseURL: BASE });
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(e.message));
    await page.goto("/");
    await page.waitForTimeout(900);
    const g = await measure(page);
    const desktop = g.vw >= 768;
    const [primary, secondary] = g.heroLinks;
    // 1. CTA principal y secundario
    check(`${label} visitante: CTA principal «Crear mi pareja gratis» → /crear, color de marca`, primary?.text === "Crear mi pareja gratis" && primary.href === "/crear" && primary.bg === g.brandBg, JSON.stringify(primary && { t: primary.text, h: primary.href, bg: primary.bg }));
    check(`${label} visitante: debajo «Ver cómo funciona» (→ #como-funciona), mismo ancho y centrados`, secondary?.text === "Ver cómo funciona" && secondary.href === "#como-funciona" && secondary.t > primary.t + primary.h - 1 && Math.abs(secondary.w - primary.w) < 1 && Math.abs(secondary.cx - primary.cx) < 1, JSON.stringify(secondary && { w: [primary.w, secondary.w], cx: [primary.cx, secondary.cx] }));
    const gap = secondary ? secondary.t - (primary.t + primary.h) : -1;
    check(`${label} separación equilibrada entre ambos botones (8–20 px) y altura cómoda (≥ 48 px)`, gap >= 8 && gap <= 20 && primary.h >= 48 && secondary.h >= 48, `hueco ${Math.round(gap)} · alto ${Math.round(primary?.h)}`);
    if (!desktop) check(`${label} móvil: el CTA ocupa todo el ancho útil (márgenes de la página: ${g.pagePad}px)`, Math.abs(primary.l - g.pagePad) <= 1 && Math.abs(g.vw - primary.r - g.pagePad) <= 1, `${Math.round(primary.l)}→${Math.round(primary.r)} de ${g.vw}`);
    else check(`${label} escritorio: ancho máximo razonable (≤ 400 px)`, primary.w <= 400 && primary.w >= 280, `${Math.round(primary.w)} px`);
    check(`${label} sin «Gratis para empezar. Sin tarjeta.»`, !g.freeText);
    check(`${label} los 3 CTA de captación (portada, tras Nora y llamada final) dicen «Crear mi pareja gratis» y llevan a /crear`, g.capture.length === 3 && g.capture.every((c) => c.text === "Crear mi pareja gratis" && c.href === "/crear"), JSON.stringify(g.capture));
    // 2. Segundo CTA inmediatamente después de la conversación de ejemplo
    const a = g.afterChat;
    check(`${label} segundo CTA justo después de la conversación con Nora: «Crear mi pareja gratis» → /crear`, a?.tag === "A" && a.text === "Crear mi pareja gratis" && a.href === "/crear" && a.t >= g.chatBox.t + g.chatBox.h - 1, JSON.stringify(a));
    check(`${label} segundo CTA: mismo diseño que el principal (ancho, alto) y centrado bajo la conversación`, a && Math.abs(a.w - primary.w) < 1 && Math.abs(a.h - primary.h) < 1 && Math.abs(a.cx - (g.chatBox.l + g.chatBox.w / 2)) < 1.5, a && `${Math.round(a.w)}×${Math.round(a.h)} vs ${Math.round(primary.w)}×${Math.round(primary.h)}`);
    // 3. Tarjetas informativas centradas
    for (const [name, list] of [["Cómo funciona", g.steps], ["Características", g.features]]) {
      // Separación vertical uniforme: la misma entre icono, título y texto en todas las tarjetas de la sección.
      const ok = list.length >= 3 && list.every((c) => c.align.every((x) => x === "center") && c.centers.every((d) => Math.abs(d) <= 1) && JSON.stringify(c.gaps) === JSON.stringify(list[0].gaps) && c.pad >= 24);
      check(`${label} tarjetas «${name}»: icono o número, título y texto centrados, con márgenes`, ok, JSON.stringify(list[0]));
    }
    // Planes: sin cambios (alineación y estructura; el tamaño se compara con la referencia de esta anchura).
    planBaseline[label] = g.plans;
    check(`${label} tarjetas de planes: alineación a la izquierda sin cambios`, g.plans.length >= 1 && g.plans.every((p) => p.align === "left" || p.align === "start"), JSON.stringify(g.plans.map((p) => p.align)));
    check(`${label} hero: etiqueta, título y descripción centrados en el eje de los botones (text-align: center, «Fantasías sin filtros» en rosa)`, g.heroText && [g.heroText.pill, g.heroText.h1, g.heroText.desc, g.heroText.btn].every((d) => Math.abs(d) <= 1) && g.heroText.h1Align === "center" && g.heroText.descAlign === "center" && g.heroText.pink, JSON.stringify(g.heroText));
    const [l1, l2] = g.heroText?.lines ?? [];
    check(`${label} hero: «Tu pareja virtual.» y «Fantasías sin filtros.» en una línea cada una, la segunda no más ancha`, l1 && l2 && l1.n === 1 && l2.n === 1 && l2.w <= l1.w, JSON.stringify(g.heroText?.lines));
    check(`${label} hero: «Empieza en un minuto.» resaltado en el color de lofyou`, g.heroText?.start?.text === "Empieza en un minuto." && g.heroText.start.pink, JSON.stringify(g.heroText?.start));
    check(`${label} planes: sin el párrafo «Todos incluyen su memoria…»`, !g.commonFeatures);
    check(`${label} pie: logotipo, texto y enlaces legales centrados`, g.footer && Math.abs(g.footer.logo) <= 1.5 && Math.abs(g.footer.text) <= 1.5 && g.footer.textAlign === "center" && Math.abs(g.footer.nav) <= 1.5, JSON.stringify(g.footer));
    check(`${label} sin desplazamiento horizontal ni zoom`, g.sw <= g.vw && g.scale === 1, `${g.sw}/${g.vw} · ${g.scale}`);
    check(`${label} sin errores de JavaScript`, errs.length === 0, errs.join(" | "));
    if (SHOTS && ["320", "390", "tableta 768", "escritorio 1440"].includes(label)) {
      await page.screenshot({ path: `${SHOTS}/${PREFIX}-visitante-${label.replace(/\s/g, "-")}.png`, fullPage: true });
    }
    await ctx.close();
  }

  // 4. Con sesión: «Ir a Mis parejas», nunca «Crear mi pareja gratis» ni el segundo CTA.
  {
    const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN } });
    const email = `landing-cta-${Date.now()}@test.local`;
    await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
    await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
    const code = (await (await fetch(`${SB}/__state`)).json()).codes[email];
    await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
    for (const [label, dev] of [["390", devices["iPhone 13"]], ["escritorio 1440", { viewport: { width: 1440, height: 900 } }]]) {
      const ctx = await b.newContext({ ...dev, baseURL: BASE });
      await ctx.addCookies((await api.storageState()).cookies);
      const page = await ctx.newPage();
      await page.goto("/");
      await page.waitForTimeout(900);
      const g = await measure(page);
      const texts = (await page.locator("main a").allInnerTexts()).map((t) => t.trim());
      check(`con sesión ${label}: la llamada principal es «Ir a Mis parejas» → /parejas`, g.heroLinks[0]?.text === "Ir a Mis parejas" && g.heroLinks[0].href === "/parejas", JSON.stringify(g.heroLinks[0]));
      check(`con sesión ${label}: sin «Crear mi pareja gratis» ni segundo CTA tras la conversación`, !texts.some((t) => /Crear mi pareja gratis/.test(t)) && g.afterChat?.tag !== "A", JSON.stringify(g.afterChat));
      check(`con sesión ${label}: llamada final «Ir a Mis parejas»`, texts.filter((t) => t === "Ir a Mis parejas").length === 2, texts.join(" | "));
      check(`con sesión ${label}: hero centrado igual que sin sesión`, g.heroText && [g.heroText.pill, g.heroText.h1, g.heroText.desc, g.heroText.btn].every((d) => Math.abs(d) <= 1) && g.heroText.h1Align === "center" && g.heroText.descAlign === "center", JSON.stringify(g.heroText));
      check(`con sesión ${label}: sin el párrafo «Todos incluyen su memoria…»`, !g.commonFeatures);
      check(`con sesión ${label}: sin desplazamiento horizontal`, g.sw <= g.vw);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${PREFIX}-con-sesion-${label.replace(/\s/g, "-")}.png`, fullPage: true });
      await ctx.close();
    }
  }
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log("FAIL excepción:", String(e.message).split("\n")[0]); process.exit(1); });
