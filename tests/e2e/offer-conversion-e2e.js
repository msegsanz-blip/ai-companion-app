// E2E de la fase 2 UX (SIMULADO): coherencia de la oferta y conversión de la prueba gratuita.
// App real (next build + next start) con Supabase y Venice simulados; el catálogo del simulador usa los valores de las
// migraciones 0008/0019. No toca Supabase real ni Stripe (los planes se activan con el control del simulador).
// Uso: node tests/e2e/offer-conversion-e2e.js <retrato.webp> [app] [supabase-simulado] [carpeta de capturas]
const fs = require("fs");
const { chromium, devices } = require("playwright");
const PORTRAIT = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const SHOTS = process.argv[5] ?? null;
const ORIGIN = { Origin: new URL(BASE).origin };
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path) => (await fetch(SB + path)).json();
const VIEWPORTS = [[320, 568], [375, 667], [390, 844], [430, 932], [768, 1024], [1440, 900]];
const FORBIDDEN = /Próximamente|provisional|no están disponibles|Muy pronto|Más elegido|Recomendado|Escúchala|Memoria completa/i;

async function signup(ctx, email) {
  const api = ctx.request;
  await api.post(`${BASE}/api/verificar-edad`, { headers: ORIGIN, data: { birthdate: "1990-05-01", declareAdult: true, acceptRules: true } });
  await api.post(`${BASE}/api/auth/otp`, { headers: ORIGIN, data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post(`${BASE}/api/auth/verify`, { headers: ORIGIN, data: { email, code, acceptTerms: true } });
  return (await sb("/__state")).users.find((u) => u.email === email).id;
}

/** Desbordamiento, CTA y etiqueta «Popular» dentro de su tarjeta y sin tapar el título. */
async function layout(page, scope) {
  return page.evaluate((scope) => {
    const root = document.querySelector(scope) ?? document.body;
    const r = (el) => el.getBoundingClientRect();
    const cards = [...root.querySelectorAll("[data-testid^=plan-]")].filter((c) => c.tagName === "ARTICLE");
    const badges = cards.flatMap((c) => [...c.querySelectorAll("span.absolute")].map((b) => ({ card: r(c), b: r(b), h3: r(c.querySelector("h3")), text: b.textContent })));
    const ctas = cards.map((c) => r(c.querySelector("a,button")));
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      cards: cards.map((c) => ({ id: c.dataset.testid, top: Math.round(r(c).top), h: Math.round(r(c).height), left: Math.round(r(c).left), right: Math.round(r(c).right) })),
      badgeOk: badges.every((x) => x.b.left >= x.card.left && x.b.right <= x.card.right && x.b.bottom <= x.h3.top + 1),
      badges: badges.map((x) => x.text),
      ctaMin: Math.min(...ctas.map((c) => c.height)),
      ctaInside: cards.every((c) => { const a = r(c.querySelector("a,button")); return a.left >= r(c).left && a.right <= r(c).right; }),
      vw: window.innerWidth,
    };
  }, scope);
}
const features = (page, id) => page.locator(`[data-testid=${id}] li`).allInnerTexts();

const chatPath = async (req, base = "") => `/chat?p=${(await (await req.get(base + "/api/partners")).json()).partners[0].id}`; // con cuenta, el chat se abre con su enlace directo
(async () => {
  const b = await chromium.launch();
  const errs = [];

  // 1. Landing: oferta desde el catálogo, sin textos de pagos «no disponibles» ni promesas falsas
  const anon = await b.newContext({ ...devices["iPhone SE"] });
  const lp = await anon.newPage();
  lp.on("pageerror", (e) => errs.push(e.message));
  await lp.goto(BASE + "/");
  const landingText = await lp.locator("body").innerText();
  check("landing: sin «Próximamente», «provisional», «no disponibles», «Más elegido», «Escúchala» ni «Memoria completa»", !FORBIDDEN.test(landingText), (landingText.match(FORBIDDEN) ?? [""])[0]);
  check("landing: tarjetas de prueba, Basic y Premium", (await lp.locator("[data-testid=plan-trial]").count()) === 1 && (await lp.locator("[data-testid=plan-basic]").count()) === 1 && (await lp.locator("[data-testid=plan-premium]").count()) === 1);
  check("landing: «Popular» una sola vez y en Basic", (await lp.locator("#planes >> text=Popular").count()) === 1 && (await lp.locator("[data-testid=plan-basic] >> text=Popular").count()) === 1);
  check("landing: precios del catálogo (9,99 € y 19,99 €)", /9,99\s€/.test(await lp.locator("[data-testid=plan-basic]").innerText()) && /19,99\s€/.test(await lp.locator("[data-testid=plan-premium]").innerText()));
  check("landing: sin el párrafo «Todos incluyen su memoria…» antes de las tarjetas de planes (retirado del diseño)", !/Todos incluyen su memoria/.test(landingText));
  check("landing: créditos explicados (horas, fotos, notas y vídeos; solo se gastan cuando tú lo eliges)", /añadir horas de conversación/.test(await lp.locator("[data-testid=credits-box]").innerText()) && /solo se\s+gastan cuando tú lo eliges/.test(await lp.locator("[data-testid=credits-box]").innerText()));
  check("landing: «Elegir Basic» lleva a /planes", (await lp.locator("[data-testid=plan-basic] a").getAttribute("href")) === "/planes");
  check("landing: la edad se declara (no «verificar»)", !/exigimos verificar la edad/.test(landingText));
  const landingBasic = await features(lp, "plan-basic");
  const landingPremium = await features(lp, "plan-premium");
  await lp.locator("summary:has-text('¿Cómo funcionan los planes')").click();
  const faqPlans = await lp.locator("details[open] p").innerText();
  check("FAQ de planes generada con el catálogo", /30 minutos de conversación/.test(faqPlans) && /las pausas no/.test(faqPlans) && /Basic \(9,99\s€ al mes, 20 horas de conversación\)/.test(faqPlans) && /Premium \(19,99\s€ al mes, 50 horas de conversación\)/.test(faqPlans), faqPlans.slice(0, 120));
  await anon.close();

  // 2. Usuario de prueba con pareja
  const ctx = await b.newContext({ ...devices["Pixel 7"], extraHTTPHeaders: ORIGIN });
  const uid = await signup(ctx, `fase2-${Date.now()}@test.local`);
  const seeded = await fetch(`${SB}/__seed`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user: uid, portrait: fs.readFileSync(PORTRAIT).toString("base64") }) });
  check("usuario de prueba con pareja", seeded.ok);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errs.push(e.message));

  // 3. /planes con prueba activa: contador y mismas prestaciones que la landing
  await p.goto(BASE + "/planes");
  await p.waitForSelector("[data-testid=usage-panel]");
  check("/planes: tiempo de la prueba (30 min disponibles de 30 min)", /30 min disponibles[\s\S]*de 30 min incluidas en tu prueba gratuita/.test(await p.locator("[data-usage=chat]").innerText()), await p.locator("[data-usage=chat]").innerText());
  check("/planes: «Popular» en Basic", (await p.locator("[data-testid=plan-basic] >> text=Popular").count()) === 1);
  check("/planes: prestaciones de Basic idénticas a la landing", JSON.stringify(await features(p, "plan-basic")) === JSON.stringify(landingBasic), (await features(p, "plan-basic")).join(" | "));
  check("/planes: prestaciones de Premium idénticas a la landing", JSON.stringify(await features(p, "plan-premium")) === JSON.stringify(landingPremium));
  const planesText = await p.locator("main").innerText();
  check("/planes: sin textos prohibidos", !FORBIDDEN.test(planesText), (planesText.match(FORBIDDEN) ?? [""])[0]);
  check("/planes: créditos para añadir horas, fotos, notas y vídeos", /añadir horas de conversación/.test(await p.locator("main").innerText()));

  // 4. Chat (rediseño): aviso solo con ≈10 % restante (3 min de 30), cerrable, con datos del servidor
  await sb(`/__time?user=${uid}&trial=1100`);
  await p.goto(BASE + (await chatPath(p.request, BASE)));
  const box = p.locator("textarea[aria-label^='Mensaje para']");
  await box.waitFor();
  check("chat con 11 min 40 s por delante: sin contador", (await p.locator("[data-testid=time-counter]").count()) === 0);
  const send = async (text) => {
    await box.fill(text);
    await p.click("[aria-label=Enviar]");
    await p.waitForFunction(() => { const h = document.querySelector("header"); return h?.dataset.state ? h.dataset.state === "idle" : /en línea/.test(h?.innerText ?? ""); }, null, { timeout: 20000 });
    await p.waitForTimeout(300);
  };
  await sb(`/__time?user=${uid}&trial=1250`);
  await send("Hola, ¿qué tal?");
  check("tras un mensaje con 9 min por delante: todavía sin aviso (no interrumpe)", (await p.locator("[data-testid=time-counter]").count()) === 0);
  await sb(`/__time?user=${uid}&trial=1640`);
  await send("¿Sigues ahí?");
  const counterText = await p.locator("[data-testid=time-counter]").innerText().catch(() => "");
  check("con 2 min 40 s por delante: «Te queda poco tiempo de tu prueba gratuita», cerrable y sin hablar de mensajes", counterText.includes("Te queda poco tiempo de tu prueba gratuita") && (await p.getByTestId("time-low-close").count()) === 1 && !/mensaje/i.test(counterText), counterText);
  if (SHOTS) for (const [w, h] of [[320, 568], [390, 844], [1440, 900]]) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(150); await p.screenshot({ path: `${SHOTS}/chat-contador-${w}.png` }); }
  await p.setViewportSize({ width: 412, height: 839 });

  await sb(`/__time?user=${uid}&trial=1750`);
  await p.reload();
  await box.waitFor();
  check("con 50 s por delante (recarga): el aviso sigue visible", (await p.locator("[data-testid=time-counter]").innerText()).includes("Te queda poco tiempo de tu prueba gratuita"));
  const before = await p.locator("main:visible p.whitespace-pre-wrap").count();
  // El último mensaje se escribe tras 55 s: con él se agota el tiempo; la respuesta llega igualmente.
  await sb(`/__time?user=${uid}&trial=1750&last=55`);
  await send("Último mensaje de la prueba");
  await p.waitForSelector("[data-testid=time-ended]");
  const ended = await p.locator("[data-testid=time-ended]").innerText();
  check("último mensaje: respuesta recibida y prueba terminada", (await p.locator("main:visible p.whitespace-pre-wrap").count()) === before + 2 && /Sigue conversando/.test(ended) && /Has utilizado el tiempo de tu prueba gratuita/.test(ended), ended.replace(/\n/g, " | "));
  check("fin de prueba sin créditos: «Ver planes» primero y «Comprar créditos» (sin cobrar nada al mostrarse)", (await p.getByTestId("time-primary").getAttribute("data-action")) === "plans" && (await p.getByTestId("time-secondary").getAttribute("data-action")) === "buy" && (await p.getByTestId("buy-hour").count()) === 0);
  check("fin de prueba: se explica que la conversación se guarda", /se guarda/.test(ended));
  check("fin de prueba: sin compositor ni aviso de pago apilado", (await box.count()) === 0 && (await p.locator("[data-notice=paywall]").count()) === 0);
  if (SHOTS) for (const [w, h] of VIEWPORTS) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(150); await p.screenshot({ path: `${SHOTS}/chat-fin-prueba-${w}.png` }); }
  await p.setViewportSize({ width: 412, height: 839 });
  const kept = await p.locator("main:visible p.whitespace-pre-wrap").count();
  await p.reload();
  await p.waitForSelector("[data-testid=time-ended]");
  check("tras recargar: conversación conservada y prueba terminada", (await p.locator("main:visible p.whitespace-pre-wrap").count()) === kept);

  // 402 del servidor (el tiempo se agotó en otra pestaña): mismo estado, el mensaje no se da por enviado
  await sb(`/__time?user=${uid}&trial=1500`);
  await p.reload();
  await box.waitFor();
  await sb(`/__time?user=${uid}&trial=1800`);
  await box.fill("Mensaje desde otra pestaña");
  await p.click("[aria-label=Enviar]");
  await p.waitForSelector("[data-testid=time-ended]");
  check("402 time_exhausted: pasa a «Sigue conversando» con la misma salida", (await p.locator("[data-testid=time-ended] [data-testid=time-primary]").count()) === 1);
  check("402: el mensaje no enviado no aparece como enviado", !(await p.locator("main:visible").innerText()).includes("Mensaje desde otra pestaña"));

  await p.goto(BASE + "/planes");
  await p.waitForSelector("[data-testid=usage-panel]");
  const usageEnded = await p.locator("[data-testid=usage-panel]").innerText();
  check("/planes con la prueba agotada: «Sin tiempo disponible», la regla de uso y cómo seguir (planes y créditos)", /Sin tiempo disponible/.test(usageEnded) && (await p.getByTestId("usage-rule").count()) === 1 && (await p.getByTestId("buy-credits").count()) === 1 && (await p.getByTestId("change-plan").count()) === 1, usageEnded.replace(/\n/g, " | ").slice(0, 200));
  if (SHOTS) for (const [w, h] of VIEWPORTS) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(150); await p.screenshot({ path: `${SHOTS}/planes-prueba-agotada-${w}.png`, fullPage: true }); }
  await p.setViewportSize({ width: 412, height: 839 });

  // 5. Basic (activado en el simulador, como tras un pago confirmado): se sigue la misma conversación
  await sb(`/__plan?user=${uid}&id=basic`);
  await p.goto(BASE + (await chatPath(p.request, BASE)));
  await box.waitFor();
  check("Basic: compositor activo, sin contador ni fin de prueba", (await p.locator("[data-testid=time-ended]").count()) === 0 && (await p.locator("[data-testid=time-counter]").count()) === 0);
  check("Basic: misma conversación (contexto conservado)", (await p.locator("main:visible p.whitespace-pre-wrap").count()) === kept);
  await send("Ya tengo Basic");
  check("Basic: el chat responde", (await p.locator("main:visible p.whitespace-pre-wrap").count()) === kept + 2);
  const sum = await (await p.request.get(BASE + "/api/billing/summary")).json();
  check("Basic: el servidor devuelve el tiempo del plan (20 h) y no la prueba", sum.time?.state === "plan" && sum.time.includedTotal === 72000 && sum.trialPhotos == null && sum.activePlan?.id === "basic", JSON.stringify(sum.time));
  await p.goto(BASE + "/planes");
  await p.waitForSelector("[data-testid=current-plan]");
  check("/planes Basic: plan actual, «Tu plan» en Basic y sin contador de prueba", (await p.locator("[data-testid=current-plan]").innerText()) === "Basic" && (await p.locator("[data-testid=plan-basic] >> text=Tu plan").count()) === 1 && /Ya utilizada/.test(await p.locator("article[data-testid=plan-trial]").innerText()));
  check("/planes Basic: botón «Plan actual» deshabilitado", await p.locator("[data-testid=plan-basic] button").isDisabled());

  // 6. Premium
  await sb(`/__plan?user=${uid}&id=premium`);
  await p.reload();
  await p.waitForSelector("[data-testid=current-plan]");
  check("/planes Premium: plan actual Premium y «Popular» sigue en Basic", (await p.locator("[data-testid=current-plan]").innerText()) === "Premium" && (await p.locator("[data-testid=plan-basic] >> text=Popular").count()) === 1);
  check("/planes Premium: muestra 50 h, notas de voz y vídeos incluidos", /de 50 h/.test(await p.locator("[data-usage=chat]").innerText()) && /de 30 incluidas/.test(await p.locator("[data-usage=audio]").innerText()) && /de 5 incluidos/.test(await p.locator("[data-usage=video]").innerText()));
  if (SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(150); await p.screenshot({ path: `${SHOTS}/planes-premium-${w}.png`, fullPage: true }); }
  await sb(`/__plan?user=${uid}&id=none`);
  await ctx.close();

  // 7. Diseño: landing y /planes en las 6 resoluciones
  const ctx2 = await b.newContext({ extraHTTPHeaders: ORIGIN });
  const uid2 = await signup(ctx2, `fase2b-${Date.now()}@test.local`);
  await fetch(`${SB}/__seed`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user: uid2, portrait: fs.readFileSync(PORTRAIT).toString("base64") }) });
  await sb(`/__time?user=${uid2}&trial=1650`); // ≤10 % restante: el contador solo aparece entonces (rediseño 0030)
  const cookies = await ctx2.cookies();
  for (const [w, h] of VIEWPORTS) {
    const c = await b.newContext({ viewport: { width: w, height: h }, isMobile: w < 768, hasTouch: w < 768, extraHTTPHeaders: ORIGIN });
    await c.addCookies(cookies);
    const pg = await c.newPage();
    pg.on("pageerror", (e) => errs.push(e.message));
    await pg.goto(BASE + "/#planes");
    await pg.waitForTimeout(300);
    const L = await layout(pg, "#planes");
    const desktop = w >= 1024;
    const aligned = desktop ? new Set(L.cards.map((c) => c.top)).size === 1 && new Set(L.cards.map((c) => c.h)).size === 1 : L.cards.every((c) => c.left >= 0 && c.right <= w);
    check(`landing ${w}x${h}: sin desbordamiento, tarjetas ${desktop ? "alineadas (misma altura)" : "dentro de pantalla"}, «Popular» bien situada, CTA ≥44 px`, !L.overflow && aligned && L.badgeOk && L.ctaMin >= 44 && L.ctaInside, JSON.stringify({ o: L.overflow, cards: L.cards, b: L.badgeOk, cta: L.ctaMin }));
    if (SHOTS) await pg.locator("#planes").screenshot({ path: `${SHOTS}/landing-planes-${w}.png` });
    await pg.goto(BASE + "/planes");
    await pg.waitForSelector("[data-testid=usage-panel]");
    const P = await layout(pg, "main");
    const pAligned = w >= 768 ? new Set(P.cards.map((c) => c.top)).size === 1 && new Set(P.cards.map((c) => c.h)).size === 1 : true;
    check(`/planes ${w}x${h}: sin desbordamiento, tarjetas alineadas, «Popular» bien situada, CTA ≥44 px`, !P.overflow && pAligned && P.badgeOk && P.ctaMin >= 44 && P.ctaInside, JSON.stringify({ o: P.overflow, cards: P.cards, b: P.badgeOk, cta: P.ctaMin }));
    if (SHOTS) await pg.screenshot({ path: `${SHOTS}/planes-prueba-${w}.png`, fullPage: true });
    await pg.goto(BASE + (await chatPath(pg.request, BASE)));
    await pg.waitForSelector("[data-testid=time-counter]");
    const C = await pg.evaluate(() => {
      const el = document.querySelector("[data-testid=time-counter]");
      const r = el.getBoundingClientRect();
      const t = document.querySelector("textarea").getBoundingClientRect();
      return { overflow: document.documentElement.scrollWidth > window.innerWidth, oneLine: r.height <= 40, above: r.bottom <= t.top, inView: r.right <= window.innerWidth };
    });
    check(`chat ${w}x${h}: contador integrado sobre el compositor, en una línea y sin desbordar`, !C.overflow && C.oneLine && C.above && C.inView, JSON.stringify(C));
    if (SHOTS && ![320, 390, 1440].includes(w)) await pg.screenshot({ path: `${SHOTS}/chat-contador-${w}.png` });
    await c.close();
  }

  check("sin errores de JavaScript", errs.length === 0, errs.join(" | "));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
