// E2E de la fase 5 UX (SIMULADO): errores claros, pantallas con salida, 404 en español, proxy y estados de pago.
// App real (next build + next start) con Supabase y Venice simulados (tests/fakes): sin pagos ni llamadas de pago.
// Stripe no es accesible desde este entorno: la ruta real /api/billing/confirm se prueba con sesiones inexistentes o
// mal formadas (el servidor no puede verificarlas → «no confirmado»); los estados «confirmado» y «pendiente» se
// prueban simulando la respuesta del servidor en el navegador (contrato de la página), y su cálculo en el servidor
// con pruebas unitarias (tests/unit/errors-ux.test.ts).
// Uso: node tests/e2e/errors-e2e.js <retrato.webp> [app] [supabase-simulado] [capturas]
const fs = require("fs");
const crypto = require("crypto");
const { chromium } = require("playwright");
const PORTRAIT = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const SHOTS = process.argv[5] ?? null;
const ORIGIN = { Origin: new URL(BASE).origin };
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined)).json();
const portrait = fs.readFileSync(PORTRAIT).toString("base64");
const tz = "Europe/Madrid";
/** Nada interno a la vista: proveedores, base de datos, fases, sistemas, «Error 500» ni referencias incrustadas. */
const INTERNAL = /venice|supabase|postgres|relation|secreto|stripe|proveedor|error \d{3}|\b(fase|sistema):|\(ref\.?\s|clasificador/i;

async function signup(ctx, email) {
  const api = ctx.request;
  await api.post(`${BASE}/api/verificar-edad`, { headers: ORIGIN, data: { birthdate: "1990-05-01", declareAdult: true, acceptRules: true } });
  await api.post(`${BASE}/api/auth/otp`, { headers: ORIGIN, data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post(`${BASE}/api/auth/verify`, { headers: ORIGIN, data: { email, code, acceptTerms: true } });
  return (await sb("/__state")).users.find((u) => u.email === email).id;
}
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/despues-${name}.png` }); };
const text = (p) => p.evaluate(() => document.body.innerText);
const raw = (path, opts = {}) => fetch(BASE + path, { redirect: "manual", ...opts });

(async () => {
  const b = await chromium.launch();
  const errs = [];

  /* ------------------------------------------------ 1. 404 y proxy (UX-021, UX-031) */
  for (const path of ["/no-existe", "/wp-admin", "/precios/2027"]) {
    const r = await raw(path);
    const html = await r.text();
    check(`404 sin cookie de edad: ${path} → 404 en español, sin puerta de edad`, r.status === 404 && /Esta página no existe/.test(html) && !r.headers.get("location"), `${r.status} ${r.headers.get("location") ?? ""}`);
  }
  for (const path of ["/chat", "/crear", "/parejas", "/cuenta", "/CHAT", "/Planes", "/ch%61t", "/pl%61nes"]) {
    const r = await raw(path);
    check(`ruta privada sin cookie: ${path} → puerta de edad`, r.status === 307 && /\/verificar-edad/.test(r.headers.get("location") ?? ""), `${r.status} ${r.headers.get("location")}`);
  }
  {
    // /planes es pública (decisión 2026-12-14): precios y prestaciones sin registro; la cuenta se carga por APIs protegidas.
    const r = await raw("/planes");
    check("/planes sin cookie: pública (200, sin puerta de edad ni registro)", r.status === 200 && !r.headers.get("location"), `${r.status} ${r.headers.get("location") ?? ""}`);
  }
  for (const path of ["/api/companion", "/api/partners", "/api/no-existe", "/api/billing/summary"]) {
    const r = await raw(path);
    check(`API sin cookie: ${path} → 403 sin datos`, r.status === 403 && !/character|partner|balance/.test(await r.text()), String(r.status));
  }
  {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
    const p = await ctx.newPage();
    p.on("pageerror", (e) => errs.push(e.message));
    const res = await p.goto(`${BASE}/esta-ruta-no-existe`);
    const t = await text(p);
    check("404 (navegador): título, explicación y salida en español", res.status() === 404 && /Esta página no existe/.test(t) && /Volver al inicio/.test(t) && /Ir a Mis parejas/.test(t) && !/Ir a mi chat/.test(t) && !/could not be found/i.test(t));
    check("404: lang=es y título de página en español", (await p.evaluate(() => document.documentElement.lang)) === "es" && /no encontrada/.test(await p.title()), await p.title());
    check("404: sin cookie de edad creada", !(await ctx.cookies()).some((c) => /age/.test(c.name)));
    await shot(p, "404-390");
    await p.setViewportSize({ width: 320, height: 568 });
    await shot(p, "404-320");
    check("404 a 320 px: sin desbordamiento horizontal", await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await p.setViewportSize({ width: 1440, height: 900 });
    await shot(p, "404-1440");
    await p.click("text=Volver al inicio");
    await p.waitForURL(`${BASE}/`);
    check("404: «Volver al inicio» lleva a la portada", new URL(p.url()).pathname === "/");
    await p.goto(`${BASE}/no-existe`);
    await p.click("text=Ir a Mis parejas");
    await p.waitForURL(/verificar-edad/);
    check("404: «Ir a Mis parejas» sin verificar → puerta de edad (no abre ninguna pareja)", /verificar-edad/.test(p.url()));
    await ctx.close();
  }

  /* ------------------------------------------------ 2. Cuenta de prueba */
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const uid = await signup(ctx, `fase5-${Date.now()}@example.test`);
  const lucia = (await sb("/__seed", { user: uid, portrait, name: "Lucía" })).character;
  await sb(`/__credits?user=${uid}&n=10`);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errs.push(e.message));

  {
    const r = await ctx.request.get(`${BASE}/no-existe`);
    check("404 con sesión: sigue siendo 404 en español", r.status() === 404 && /Esta página no existe/.test(await r.text()));
  }

  /* ------------------------------------------------ 3. Respuestas de error del servidor (S-8 / UX-014) */
  await sb("/__fail?op=table:characters");
  {
    const r = await ctx.request.get(`${BASE}/api/partners`);
    const j = await r.json();
    check("500 de la API: mensaje del catálogo, referencia aparte, sin texto de Postgres", r.status() === 500 && /por nuestra parte/.test(j.error) && !INTERNAL.test(j.error) && /^[0-9a-f]{8}$/.test(j.ref ?? ""), JSON.stringify(j));
  }

  /* ------------------------------------------------ 4. Pantallas de error con salida (UX-020) */
  await p.goto(`${BASE}/parejas`);
  await p.waitForSelector("[data-testid=error-screen]", { timeout: 20000 });
  let t = await text(p);
  check("/parejas 500: pantalla con título, mensaje humano, Reintentar y Volver al inicio", /No se han podido cargar tus parejas/.test(t) && /por nuestra parte/.test(t) && /Reintentar/.test(t) && /Volver al inicio/.test(t));
  check("/parejas 500: sin «Error 500» ni datos internos", !INTERNAL.test(t), t.slice(0, 200));
  check("/parejas 500: código de soporte discreto", /Código de soporte: [0-9a-f]{8}/.test(t));
  check("/parejas 500: cabecera con el logotipo (enlace a inicio)", (await p.locator("[data-testid=error-screen] header a[aria-label='Kascai, inicio']").count()) === 1);
  await shot(p, "parejas-error-500-390");
  await p.setViewportSize({ width: 320, height: 568 });
  await shot(p, "parejas-error-500-320");
  check("pantalla de error a 320 px: botones visibles y sin desbordamiento", await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("[data-testid=error-screen] main a, [data-testid=error-screen] main button")].every((x) => { const r = x.getBoundingClientRect(); return r.bottom <= innerHeight && r.height >= 40; })));
  await p.setViewportSize({ width: 390, height: 844 });
  await sb("/__fail?op=table:characters&on=0");
  await p.click("text=Reintentar");
  await p.waitForSelector("text=Lucía", { timeout: 20000 });
  check("/parejas: «Reintentar» recupera la página cuando el servidor vuelve", (await p.locator("[data-testid=error-screen]").count()) === 0);

  await sb("/__fail?op=table:characters");
  await p.goto(`${BASE}/chat?p=${lucia}`);
  await p.waitForSelector("[data-testid=error-screen]", { timeout: 20000 });
  t = await text(p);
  check("/chat 500: pantalla con salida y mensaje humano", /No se ha podido abrir la conversación/.test(t) && /Reintentar/.test(t) && /Volver al inicio/.test(t) && !INTERNAL.test(t), t.slice(0, 200));
  await shot(p, "chat-error-500-390");
  await sb("/__fail?op=table:characters&on=0");
  await p.click("text=Reintentar");
  await p.waitForSelector("textarea", { timeout: 20000 });
  check("/chat: «Reintentar» abre la conversación", (await p.locator("[data-testid=error-screen]").count()) === 0);
  await p.goto(`${BASE}/chat?p=${lucia}`);
  await p.waitForSelector("[data-testid=error-screen], textarea", { timeout: 20000 });

  // Respuestas simuladas en el navegador para cada código de estado.
  const statusCases = [
    { status: 0, re: /Sin conexión/, label: "corte de red" },
    { status: 429, re: /muchas peticiones seguidas/, label: "429" },
    { status: 404, re: /No hemos encontrado/, label: "404 de la API" },
    { status: 503, re: /no está disponible en este momento/, label: "503" },
    { status: 502, body: "<html>Bad gateway</html>", re: /por nuestra parte/, label: "502 sin JSON" },
    { status: 403, body: JSON.stringify({ error: "Petición no permitida.", code: "origin" }), re: /Petición no permitida/, label: "403 con mensaje preparado" },
  ];
  for (const c of statusCases) {
    await p.route("**/api/partners", (route) => (c.status === 0 ? route.abort("internetdisconnected") : route.fulfill({ status: c.status, contentType: c.body?.startsWith("<") ? "text/html" : "application/json", body: c.body ?? "{}" })));
    await p.goto(`${BASE}/parejas`);
    await p.waitForSelector("[data-testid=error-screen]", { timeout: 20000 });
    t = await text(p);
    check(`/parejas ${c.label}: mensaje claro con salida`, c.re.test(t) && /Reintentar/.test(t) && !INTERNAL.test(t), t.slice(0, 160));
    if (c.status === 0) await shot(p, "parejas-sin-conexion-390");
    if (c.status === 429) await shot(p, "parejas-429-390");
    await p.unroute("**/api/partners");
  }
  await p.route("**/api/partners", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "Inicia sesión para continuar.", code: "auth_required" }) }));
  await p.goto(`${BASE}/parejas`);
  await p.waitForURL(/\/acceder/, { timeout: 15000 });
  check("401 de la API: lleva a iniciar sesión", /\/acceder/.test(p.url()));
  await p.unroute("**/api/partners");
  await p.route("**/api/partners", (route) => route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Verificación de edad requerida" }) }));
  await p.goto(`${BASE}/parejas`);
  await p.waitForURL(/\/verificar-edad/, { timeout: 15000 });
  check("403 de edad: lleva a la verificación de edad", /\/verificar-edad/.test(p.url()));
  await p.unroute("**/api/partners");

  /* ------------------------------------------------ 5. Avisos del chat sin datos internos (UX-014, UX-015) */
  for (const [marker, label] of [["[[provider_reject]]", "rechazo del proveedor"], ["[[blur]]", "imagen difuminada"]]) {
    const r = await ctx.request.post(`${BASE}/api/chat/photo`, { headers: ORIGIN, timeout: 60000, data: { partnerId: lucia, timeZone: tz, request: `una foto ${marker}`, fromChat: true, idempotencyKey: crypto.randomUUID(), confirmCredits: true, expectedCredits: 1 } });
    const j = await r.json();
    const shown = [j.error, j.message, j.notice?.content].filter(Boolean).join(" | ");
    check(`foto (${label}): respuesta sin proveedor, fase ni referencia en el texto`, r.status() >= 400 && shown.length > 0 && !INTERNAL.test(shown) && !/difuminad[oa] por su filtro/.test(shown), shown.slice(0, 200));
    check(`foto (${label}): referencia solo como dato aparte`, typeof j.ref === "string" && !shown.includes(j.ref));
  }
  await p.goto(`${BASE}/chat?p=${lucia}`);
  await p.waitForSelector("textarea", { timeout: 20000 });
  await p.waitForTimeout(500);
  const notices = await p.evaluate(() => [...document.querySelectorAll("[role=status]")].map((x) => x.innerText).filter((x) => /Aviso de la app/.test(x)));
  check("chat: avisos de fallo visibles (2)", notices.length >= 2, String(notices.length));
  check("chat: avisos sin «fase», «sistema», proveedor ni referencia incrustada", notices.every((n) => !INTERNAL.test(n)), notices.join(" || ").slice(0, 300));
  check("chat: cada aviso con «Código de soporte» discreto", notices.every((n) => /Código de soporte: [0-9a-f]{8}/.test(n)));
  await p.locator("text=Aviso de la app").last().scrollIntoViewIfNeeded();
  await shot(p, "chat-aviso-fallo-390");

  // Retrato difuminado (crear): texto neutro.
  {
    const r = await ctx.request.post(`${BASE}/api/companion/portrait`, { headers: ORIGIN, timeout: 60000, data: { name: "Marta", appearance: "Mujer de 30 años, pelo castaño y ojos verdes [[blur]]", age: 30, identity: "woman" } });
    const j = await r.json();
    check("retrato difuminado: mensaje sin proveedor", r.status() === 422 && /filtros de contenido/.test(j.error) && !INTERNAL.test(j.error), j.error);
  }

  /* ------------------------------------------------ 6. /planes: vuelta de Stripe (UX-022) */
  const banner = async () => p.evaluate(() => { const x = document.querySelector("[data-testid=payment-state]"); return x ? { state: x.getAttribute("data-state"), text: x.innerText } : null; });
  const waitState = (states, timeout = 40000) => p.waitForFunction((s) => s.includes(document.querySelector("[data-testid=payment-state]")?.getAttribute("data-state")), states, { timeout, polling: 200 });

  // Sesión con formato válido pero inexistente: el servidor intenta verificarla y no puede → nunca «confirmado».
  const confirmCalls = [];
  p.on("request", (r) => { if (new URL(r.url()).pathname === "/api/billing/confirm") confirmCalls.push(r.postData()); });
  await p.goto(`${BASE}/planes?pago=ok&session_id=cs_test_${"a".repeat(24)}`);
  await waitState(["unconfirmed", "confirmed"]);
  let bn = await banner();
  check("pago=ok con sesión inexistente (servidor real): «no hemos podido confirmar», nunca «Pago confirmado»", bn.state === "unconfirmed" && /No hemos podido confirmar el pago/.test(bn.text) && /Si se ha cobrado, se reflejará en unos minutos/.test(bn.text) && !/Pago confirmado|Pago recibido|Listo/.test(await text(p)), JSON.stringify(bn));
  check("no confirmado: «Comprobar de nuevo» disponible", /Comprobar de nuevo/.test(bn.text));
  check("la URL se limpia (sin session_id visible)", new URL(p.url()).search === "");
  await shot(p, "planes-pago-no-confirmado-390");
  check("se pidió la confirmación al servidor (no se confió en la URL)", confirmCalls.length >= 1);

  await p.goto(`${BASE}/planes?pago=ok&session_id=../../etc`);
  await waitState(["unconfirmed", "confirmed"]);
  bn = await banner();
  check("pago=ok con session_id mal formado → no confirmado", bn.state === "unconfirmed");
  await p.goto(`${BASE}/planes?pago=ok`);
  await waitState(["unconfirmed", "confirmed"]);
  check("pago=ok sin session_id → no confirmado", (await banner()).state === "unconfirmed");
  await p.goto(`${BASE}/planes?pago=cancelado`);
  await p.waitForSelector("text=Pago cancelado", { timeout: 20000 });
  check("pago cancelado: sin cargo y sin banner de pago", (await banner()) === null);

  // Respuestas del servidor simuladas en el navegador: confirmado, pendiente → confirmado, error de servidor.
  await p.route("**/api/billing/confirm", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, outcome: "processed", detail: "granted:pack_s", state: "confirmed" }) }));
  await p.goto(`${BASE}/planes?pago=ok&session_id=cs_test_${"b".repeat(24)}`);
  await waitState(["confirmed", "unconfirmed"]);
  bn = await banner();
  check("servidor confirma (simulado): «Pago confirmado» + «Ir a Mis parejas»", bn.state === "confirmed" && /Pago confirmado/.test(bn.text) && /Ir a Mis parejas/.test(bn.text) && !/Seguir conversando/.test(bn.text));
  await shot(p, "planes-pago-confirmado-390");
  await p.unroute("**/api/billing/confirm");

  let n = 0;
  await p.route("**/api/billing/confirm", (route) => { n++; return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, outcome: "ignored", detail: "payment_unpaid", state: "pending" }) }); });
  await p.goto(`${BASE}/planes?pago=ok&session_id=cs_test_${"c".repeat(24)}`);
  await p.waitForSelector("text=Lo estamos confirmando", { timeout: 15000 });
  check("pendiente: mientras se comprueba, «Lo estamos confirmando…»", (await banner()).state === "checking");
  await shot(p, "planes-pago-confirmando-390");
  await waitState(["pending"], 40000);
  bn = await banner();
  check("pendiente tras los reintentos: «se está procesando», sin «Pago confirmado»", /se está procesando/.test(bn.text) && !/Pago confirmado/.test(bn.text) && n === 10, `${n} ${bn.text}`);
  await shot(p, "planes-pago-pendiente-390");
  await p.unroute("**/api/billing/confirm");
  await p.route("**/api/billing/confirm", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, outcome: "processed", detail: "synced:basic:active", state: "confirmed" }) }));
  await p.click("text=Comprobar de nuevo");
  await waitState(["confirmed"]);
  check("«Comprobar de nuevo» → confirmado cuando el servidor lo verifica", (await banner()).state === "confirmed");
  await p.unroute("**/api/billing/confirm");

  n = 0;
  await p.route("**/api/billing/confirm", (route) => { n++; return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Algo ha fallado por nuestra parte.", ref: "abcd1234" }) }); });
  await p.goto(`${BASE}/planes?pago=ok&session_id=cs_test_${"d".repeat(24)}`);
  await waitState(["unconfirmed", "confirmed", "pending"], 40000);
  check("error del servidor al confirmar: «no confirmado» tras reintentar, nunca «confirmado»", (await banner()).state === "unconfirmed" && n === 10, String(n));
  await p.unroute("**/api/billing/confirm");

  // Una respuesta «processed» sin estado verificado (servidor antiguo o manipulado) no basta.
  await p.route("**/api/billing/confirm", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, outcome: "processed", detail: "synced:basic:past_due", state: "unconfirmed" }) }));
  await p.goto(`${BASE}/planes?pago=ok&session_id=cs_test_${"e".repeat(24)}`);
  await waitState(["unconfirmed", "confirmed"]);
  check("suscripción sincronizada pero impagada → no confirmado", (await banner()).state === "unconfirmed");
  await p.unroute("**/api/billing/confirm");

  /* ------------------------------------------------ 7. Impago → «Actualizar método de pago» (UX-023) */
  await sb(`/__plan?user=${uid}&id=basic`);
  const portalBodies = [];
  p.on("request", (r) => { if (new URL(r.url()).pathname === "/api/billing/portal") portalBodies.push(r.postData() ?? ""); });
  await p.route("**/api/billing/summary", async (route) => {
    const res = await route.fetch();
    const j = await res.json();
    if (j.subscription) j.subscription.status = "past_due";
    return route.fulfill({ response: res, json: j });
  });
  await p.goto(`${BASE}/planes`);
  await p.waitForSelector("[data-testid=update-payment-method]", { timeout: 20000 });
  t = await text(p);
  check("impago: aviso y botón principal «Actualizar método de pago»", /problema con el último pago/.test(t) && /Actualizar método de pago/.test(t) && /Cambiar de plan o cancelar/.test(t));
  await shot(p, "planes-impago-390");
  // Servidor real: la cuenta simulada no es cliente de Stripe → error claro, la página sigue.
  await p.click("[data-testid=update-payment-method]");
  // (No vale esperar a cualquier [role=alert]: Next añade el suyo, el anunciador de rutas.)
  await p.waitForSelector("text=Todavía no tienes ninguna suscripción ni compra", { timeout: 20000 });
  await p.waitForFunction(() => !document.querySelector("[data-testid=update-payment-method]")?.disabled, null, { timeout: 10000 });
  check("portal (servidor real, sin cliente de Stripe): pide el flujo de método de pago", portalBodies.some((x) => JSON.parse(x || "{}").flow === "payment_method_update"), portalBodies.join(","));
  check("portal sin cliente: mensaje claro y la página sigue usable", /Todavía no tienes ninguna suscripción ni compra/.test(await text(p)) && (await p.locator("[data-testid=update-payment-method]").isEnabled()));
  // Con el portal disponible (simulado): se navega a la URL que devuelve el servidor.
  await p.route("**/api/billing/portal", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ url: `${BASE}/legal/privacidad?portal=metodo` }) }));
  await p.click("[data-testid=update-payment-method]");
  await p.waitForURL(/portal=metodo/, { timeout: 15000 });
  check("portal (simulado): «Actualizar método de pago» abre la URL del portal", /portal=metodo/.test(p.url()));
  await p.unroute("**/api/billing/portal");
  await p.unroute("**/api/billing/summary");

  /* ------------------------------------------------ 8. /planes: error recuperable y vacíos (UX-038) */
  await sb("/__fail?op=catalog");
  await p.goto(`${BASE}/planes`);
  await p.waitForSelector("[data-testid=planes-load-error]", { timeout: 20000 });
  t = await text(p);
  check("/planes sin catálogo: bloque de error con Reintentar (no en blanco)", /No hemos podido cargar tus planes y créditos/.test(t) && /Reintentar/.test(t) && /Ir a Mis parejas/.test(t) && !/Volver al chat/.test(t) && !INTERNAL.test(t), t.slice(0, 200));
  check("/planes con error: cabecera visible", (await p.locator("header a[aria-label='Kascai, inicio']").count()) === 1);
  await shot(p, "planes-error-carga-390");
  await sb("/__fail?op=catalog&on=0");
  await p.click("[data-testid=planes-load-error] >> text=Reintentar");
  await p.waitForSelector("[data-testid=balance]", { timeout: 20000 });
  check("/planes: «Reintentar» carga la página cuando el servidor vuelve", (await p.locator("[data-testid=planes-load-error]").count()) === 0);

  await p.route("**/api/billing/summary", (route) => route.abort("internetdisconnected"));
  await p.goto(`${BASE}/planes`);
  await p.waitForSelector("[data-testid=planes-load-error]", { timeout: 20000 });
  check("/planes sin conexión: «Sin conexión» con Reintentar", /Sin conexión/.test(await text(p)));
  await p.unroute("**/api/billing/summary");
  await p.route("**/api/billing/summary", (route) => route.fulfill({ status: 429, contentType: "application/json", body: "{}" }));
  await p.goto(`${BASE}/planes`);
  await p.waitForSelector("[data-testid=planes-load-error]", { timeout: 20000 });
  check("/planes 429: mensaje de espera", /muchas peticiones seguidas/.test(await text(p)));
  await p.unroute("**/api/billing/summary");
  await p.route("**/api/billing/summary", async (route) => {
    const res = await route.fetch();
    const j = await res.json();
    return route.fulfill({ response: res, json: { ...j, plans: [], packs: [] } });
  });
  await p.goto(`${BASE}/planes`);
  await p.waitForSelector("[data-testid=empty-catalog]", { timeout: 20000 });
  check("/planes catálogo vacío: las dos secciones lo explican con Reintentar", (await p.locator("[data-testid=empty-catalog]").count()) === 2);
  await shot(p, "planes-catalogo-vacio-390");
  await p.unroute("**/api/billing/summary");

  check("sin errores de JavaScript en las páginas", errs.length === 0, errs.slice(0, 3).join(" | "));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
