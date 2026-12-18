// E2E (SIMULADO) de los textos legales: las seis páginas, su lectura en móvil y escritorio, los enlaces desde la
// portada, la verificación de edad, el acceso, la cuenta y Planes, y la aceptación obligatoria de las condiciones antes
// de pagar (interfaz y servidor), que queda registrada con su versión. Supabase y Stripe simulados; ningún pago real.
// Uso: node tests/e2e/legal-e2e.js [directorio de capturas]
const { request, chromium, devices } = require("playwright");
const SHOTS = process.argv[2];
const BASE = process.env.BASE ?? "http://localhost:3100";
const SB = "http://127.0.0.1:3904";
const ST = "http://127.0.0.1:3905";
const ORIGIN = new URL(BASE).origin;
const DOCS = { "aviso-legal": "Aviso legal", terminos: "Términos de uso", contratacion: "Condiciones de contratación", privacidad: "Política de privacidad", cookies: "Política de cookies", contenido: "Normas de contenido" };
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path) => (await fetch(SB + path)).json();

async function account() {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": "10.88.0.1" } });
  const email = `legal-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  await api.post("/api/auth/verify", { data: { email, code: (await sb("/__state")).codes[email], acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  await fetch(`${SB}/__customer?user=${uid}&ref=cus_fake_legal_${Date.now()}`);
  return { api, uid };
}

(async () => {
  const b = await chromium.launch();
  try {
    // 1) Páginas públicas (sin verificación de edad ni sesión), en tres anchos.
    for (const [w, dev] of [["320", { ...devices["iPhone SE"], viewport: { width: 320, height: 640 } }], ["iPhone", devices["iPhone 13"]], ["escritorio", { viewport: { width: 1280, height: 900 } }]]) {
      const ctx = await b.newContext({ ...dev, baseURL: BASE });
      const page = await ctx.newPage();
      for (const [key, title] of Object.entries(DOCS)) {
        const res = await page.goto(`/legal/${key}`);
        const r = await page.evaluate(() => ({
          h1: document.querySelector("h1")?.textContent,
          text: document.body.innerText,
          overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
          sections: [...document.querySelectorAll("main section[id]")].map((s) => s.id),
          toc: [...document.querySelectorAll('nav[aria-label="Índice"] a')].map((a) => a.getAttribute("href")),
          tablesVisible: [...document.querySelectorAll("table")].filter((t) => t.offsetParent).length,
          cardsVisible: [...document.querySelectorAll("dl")].filter((d) => d.offsetParent).length,
          marks: document.querySelectorAll("main mark").length,
          fontPx: parseFloat(getComputedStyle(document.querySelector("main section p, main section li") ?? document.body).fontSize),
        }));
        check(`${w} ${key}: responde 200, título correcto, sin «en preparación» ni Rolkyn`, res.status() === 200 && r.h1 === title && !/en preparación|rolkyn/i.test(r.text), `${res.status()} ${r.h1}`);
        check(`${w} ${key}: sin campos vacíos, textos provisionales ni datos pendientes`, r.marks === 0 && !/pendiente:|pendientes de confirmación|por confirmar|\bundefined\b|\bnull\b|Registro Mercantil/i.test(r.text));
        check(`${w} ${key}: sin desbordamiento horizontal y letra legible (≥ 15 px)`, !r.overflow && r.fontPx >= 15, `${r.fontPx}px`);
        check(`${w} ${key}: el índice enlaza con todos los apartados`, r.toc.length === r.sections.length && r.toc.every((h, i) => h === `#${r.sections[i]}`));
        if (w === "escritorio") check(`${w} ${key}: tablas como tabla (no fichas)`, r.cardsVisible === 0);
        else check(`${w} ${key}: tablas como fichas en móvil (sin tablas anchas)`, r.tablesVisible === 0);
        if (SHOTS && (key === "contratacion" || key === "privacidad" || w === "iPhone")) await page.screenshot({ path: `${SHOTS}/legal-${key}-${w}.png`, fullPage: key !== "privacidad" });
      }
      await ctx.close();
    }

    // 2) Contenido: catálogo real en contratación y datos confirmados del titular.
    {
      const ctx = await b.newContext({ baseURL: BASE });
      const page = await ctx.newPage();
      await page.goto("/legal/contratacion");
      const t = (await page.locator("main").innerText()).replace(/\u00a0/g, " ");
      check("contratación: precios y prestaciones del catálogo (9,99 € / 19,99 €, 20 h / 50 h, packs 10/20/50 €)", ["9,99 € al mes", "19,99 € al mes", "20 horas de conversación al mes", "50 horas de conversación al mes", "50 créditos", "110 créditos", "300 créditos", "30 minutos de conversación"].every((s) => t.includes(s)));
      check("contratación: desistimiento de 14 días y formulario modelo", t.includes("14 días naturales") && t.includes("desisto de mi contrato"));
      await page.goto("/legal/aviso-legal");
      const a = await page.locator("main").innerText();
      check("aviso legal: titular y domicilio verificados, sin datos de inscripción registral", a.includes("GAMINGDO, S.L.") && a.includes("Calle Rosa Leveroni 10, Planta Baja") && !/Registro Mercantil|Datos registrales|tomo|folio/i.test(a));
      check("aviso legal: NIF y código postal confirmados", a.includes("B16937187") && a.includes("08960 Sant Just Desvern"));
      await page.goto("/legal/cookies");
      check("cookies: sin marcas ni avisos de datos pendientes", (await page.locator("mark").count()) === 0 && !/pendiente/i.test(await page.locator("main").innerText()));
      await ctx.close();
    }

    // 3) Enlaces desde la portada, la verificación de edad y el acceso: todos llevan a páginas que existen.
    {
      const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": "10.88.0.2" } });
      await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
      const ctx = await b.newContext({ baseURL: BASE, storageState: await api.storageState() });
      const page = await ctx.newPage();
      await page.goto("/");
      const footer = await page.locator('footer nav[aria-label="Legal"] a').evaluateAll((as) => as.map((a) => a.getAttribute("href")));
      check("portada: el pie enlaza los seis documentos", Object.keys(DOCS).every((k) => footer.includes(`/legal/${k}`)), footer.join(" "));
      const hrefs = new Set(footer);
      for (const path of ["/acceder", "/planes"]) {
        await page.goto(path);
        for (const h of await page.locator('a[href^="/legal/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")))) hrefs.add(h);
      }
      const vctx = await b.newContext({ baseURL: BASE });
      const vpage = await vctx.newPage();
      await vpage.goto("/verificar-edad");
      for (const h of await vpage.locator('a[href^="/legal/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")))) hrefs.add(h);
      await vctx.close();
      const broken = [];
      for (const h of hrefs) if ((await api.get(h.split("#")[0])).status() !== 200) broken.push(h);
      check(`enlaces legales de portada, edad, acceso y planes: ${hrefs.size} distintos, ninguno roto`, hrefs.size >= 6 && broken.length === 0, broken.join(" "));
      await ctx.close();
    }

    // 4) Cuenta y Planes con sesión: enlaces y aceptación obligatoria antes de pagar.
    {
      const { api, uid } = await account();
      const ctx = await b.newContext({ ...devices["iPhone 13"], baseURL: BASE, storageState: await api.storageState() });
      const page = await ctx.newPage();
      await page.route("https://checkout.stripe.com/**", (route) => route.fulfill({ status: 200, body: "stripe" }));
      await page.goto("/cuenta");
      const acc = await page.getByTestId("account-legal").locator("a").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
      check("cuenta: sección «Información legal» con los seis documentos", Object.keys(DOCS).every((k) => acc.includes(`/legal/${k}`)), acc.join(" "));

      await page.goto("/planes");
      await page.getByTestId("consent-plan").waitFor({ timeout: 15000 });
      const subBtn = page.getByRole("button", { name: "Suscribirme a Basic" });
      const packBtn = page.getByRole("button", { name: /Comprar 50 créditos/ });
      check("planes: casillas sin marcar y botones de pago desactivados hasta aceptar", !(await page.getByTestId("consent-plan").locator("input").isChecked()) && !(await page.getByTestId("consent-pack").locator("input").isChecked()) && (await subBtn.isDisabled()) && (await packBtn.isDisabled()));
      check("planes: la casilla de créditos advierte de la pérdida del desistimiento y enlaza las condiciones", (await page.getByTestId("consent-pack").innerText()).includes("pierdo el derecho de desistimiento") && (await page.getByTestId("consent-pack").locator('a[href="/legal/contratacion"]').count()) === 1);
      if (SHOTS) await page.getByTestId("consent-pack").scrollIntoViewIfNeeded().then(() => page.screenshot({ path: `${SHOTS}/planes-consentimiento.png` }));
      await page.getByTestId("consent-pack").locator("input").check();
      check("planes: al aceptar se activan solo los botones de créditos", (await packBtn.isEnabled()) && (await subBtn.isDisabled()));
      await Promise.all([page.waitForURL(/checkout\.stripe\.com/, { timeout: 15000 }), packBtn.click()]);
      const co = (await (await fetch(`${ST}/__state`)).json()).checkouts.at(-1);
      check("pago de créditos: Stripe recibe la versión aceptada y la fecha del consentimiento", co?.mode === "payment" && co.metadata.legal_version === "2026-12-18-borrador" && !Number.isNaN(Date.parse(co.metadata.consent_at)), JSON.stringify(co?.metadata ?? {}));

      // Servidor: sin aceptación no hay sesión de pago (aunque se salte la interfaz).
      const before = (await (await fetch(`${ST}/__state`)).json()).checkouts.length;
      const r1 = await api.post("/api/billing/checkout", { data: { type: "plan", id: "basic" } });
      const r2 = await api.post("/api/billing/checkout", { data: { type: "pack", id: "pack_10", accept: "true" } });
      const after = (await (await fetch(`${ST}/__state`)).json()).checkouts.length;
      check("servidor: sin aceptación expresa (o con un valor que no es true) responde 400 y no crea pago", r1.status() === 400 && r2.status() === 400 && after === before && (await r1.json()).error.includes("condiciones de contratación"));
      const r3 = await api.post("/api/billing/checkout", { data: { type: "plan", id: "basic", accept: true } });
      const co2 = (await (await fetch(`${ST}/__state`)).json()).checkouts.at(-1);
      check("servidor: con aceptación crea la suscripción con versión y fecha en los metadatos", r3.status() === 200 && co2.mode === "subscription" && co2.metadata.legal_version === "2026-12-18-borrador");
      const acc2 = await sb(`/__acceptances?user=${uid}`);
      const docs = acc2.map((a) => `${a.document}@${a.version}`).sort();
      check("registro: términos, privacidad y normas al registrarse; contratación y créditos al pagar, con la versión vigente", ["adult_policy", "contract", "credits", "privacy", "terms"].every((d) => docs.includes(`${d}@2026-12-18-borrador`)), docs.join(" "));
      await ctx.close();
    }
  } catch (e) {
    console.log("FAIL excepción:", String(e.message).split("\n")[0].slice(0, 300));
    fail++;
  } finally {
    await b.close();
  }
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})();
