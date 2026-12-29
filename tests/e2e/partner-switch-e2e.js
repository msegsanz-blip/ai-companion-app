// Selector de pareja del chat en navegador (Supabase REAL + Venice SIMULADO, sin créditos).
// Dos parejas (Pati y Susan): abrir la primera, cambiar a la segunda desde el corazón con TOQUES de pantalla táctil,
// comprobar cabecera, historial, memoria y destinatario de los mensajes nuevos, volver y repetir sin recargar.
// Motores: Chromium con emulación de iPhone (táctil) y, si está instalado, WebKit (motor de Safari).
// Uso: node tests/e2e/partner-switch-e2e.js [http://localhost:3100] [carpeta de capturas]
const { request, chromium, webkit, devices } = require("playwright");
const crypto = require("crypto");
const BASE = process.argv[2] ?? "http://localhost:3100";
const SHOTS = process.argv[3];
const SB = process.env.SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SB || !SERVICE) throw new Error("faltan variables de Supabase");
const admin = (path, init = {}) => fetch(SB + path, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const users = [];

async function signup() {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin } });
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  const email = `kascai-e2e+switch-${crypto.randomBytes(4).toString("hex")}@example.com`;
  const d = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  await api.post("/api/auth/verify", { data: { email, code: d.email_otp ?? d.properties?.email_otp, acceptTerms: true } });
  const id = (await (await admin(`/rest/v1/profiles?email=eq.${encodeURIComponent(email)}&select=id`)).json())[0]?.id;
  users.push(id);
  // Basic (2 parejas activas) con la misma función que usa el webhook de Stripe.
  await admin("/rest/v1/rpc/billing_sync_subscription", {
    method: "POST",
    body: JSON.stringify({ p_user: id, p_provider: "stripe", p_ref: `sub_e2e_sw_${id.slice(0, 8)}`, p_plan: "basic", p_status: "active", p_start: new Date(Date.now() - 86400e3).toISOString(), p_end: new Date(Date.now() + 29 * 86400e3).toISOString(), p_cancel_at_period_end: false }),
  });
  return { api, id };
}
async function create(api, name, appearance) {
  const p = await (await api.post("/api/companion/portrait", { data: { name, appearance, age: 30, identity: "woman" } })).json();
  const r = await api.post("/api/companion", { data: { name, appearance, age: 30, identity: "woman", portrait: p.image, token: p.token, voiceId: p.voice?.id } });
  return (await r.json()).partnerId;
}
const say = (api, partnerId, content) => api.post("/api/chat", { data: { partnerId, message: { id: crypto.randomUUID(), content } } });

/** Mensajes visibles en el chat (burbujas). */
const bubbles = (page) => page.locator("main").getByText(/^(Hola|Soy|Aquí|Segundo|Vuelta)/).allTextContents();
const header = (page) => page.locator("header").first();

async function run(engineName, browserType, device) {
  let browser;
  try {
    browser = await browserType.launch();
  } catch (e) {
    console.log(`SKIP ${engineName}: no disponible (${String(e.message).split("\n")[0].slice(0, 90)})`);
    return;
  }
  try {
    const U = await signup();
    const pati = await create(U.api, "Pati", "Mujer morena de pelo largo y ojos marrones, sonrisa cálida");
    const susan = await create(U.api, "Susan", "Mujer rubia de pelo corto y ojos azules, pecas y mirada tranquila");
    await say(U.api, pati, "Hola Pati, soy Pablo");
    // 4 mensajes a Pati: se guarda su memoria (cada 4 mensajes). Susan no tiene ninguna.
    for (const t of ["Me gusta el cine", "Vivo en Madrid", "Trabajo de profesor"]) await say(U.api, pati, t);
    await say(U.api, susan, "Hola Susan, aquí Pablo");
    const ctx = await browser.newContext({ ...device, baseURL: BASE, storageState: await U.api.storageState() });
    const page = await ctx.newPage();
    const T = `[${engineName}]`;

    // 1. Chat de Pati.
    await page.goto(`/chat?p=${pati}`);
    await page.getByPlaceholder("Escribe a Pati…").waitFor({ timeout: 20000 });
    check(`${T} abre el chat de Pati con su historial`, (await header(page).textContent()).includes("Pati") && (await page.getByText("Hola Pati, soy Pablo").count()) === 1 && (await page.getByText("Hola Susan, aquí Pablo").count()) === 0);

    for (let round = 1; round <= 3; round++) {
      // 2. Cambiar a Susan con un toque en el corazón y otro en su nombre.
      await page.getByRole("button", { name: "Cambiar de pareja" }).tap();
      const menu = page.getByRole("menu", { name: "Tus parejas" });
      await menu.waitFor();
      await page.waitForTimeout(400);
      const opt = menu.getByRole("menuitem", { name: "Susan" });
      const box = await opt.boundingBox();
      // ¿Qué elemento recibe realmente el toque en el centro de la opción? (capas superpuestas)
      const hit = await page.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return el?.closest("[role=menuitem]")?.textContent ?? el?.tagName; }, [box.x + box.width / 2, box.y + box.height / 2]);
      if (round === 1 && SHOTS) await page.screenshot({ path: `${SHOTS}/${engineName}-menu.png` });
      check(`${T} vuelta ${round}: el toque en «Susan» llega a la opción (sin capas encima)`, /Susan/.test(hit ?? ""), String(hit));
      await opt.tap();
      const switched = await page.getByPlaceholder("Escribe a Susan…").waitFor({ timeout: 15000 }).then(() => true, () => false);
      const menuClosed = (await page.getByRole("menu", { name: "Tus parejas" }).count()) === 0;
      check(`${T} vuelta ${round}: cambia a Susan (cabecera, campo de escritura, URL) y cierra el desplegable`,
        switched && (await header(page).textContent()).includes("Susan") && page.url().includes(`p=${susan}`) && menuClosed, page.url());
      check(`${T} vuelta ${round}: solo el historial de Susan`, (await page.getByText("Hola Susan, aquí Pablo").count()) === 1 && (await page.getByText("Hola Pati, soy Pablo").count()) === 0);
      if (round === 1) {
        const loaded = await page.waitForFunction(() => {
          const imgs = [...document.querySelectorAll("header img")];
          return imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0);
        }, null, { timeout: 15000 }).then(() => true, () => false);
        check(`${T} la cabecera muestra el retrato de Susan`, loaded && (await page.locator("header img").first().getAttribute("src")).includes(susan));
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/${engineName}-susan.png` });
      }

      // 3. Mensaje nuevo: va a Susan.
      if (round === 1) {
        await page.getByPlaceholder("Escribe a Susan…").fill("Segundo mensaje para Susan");
        await page.getByRole("button", { name: /Enviar/ }).tap();
        await page.getByText("Segundo mensaje para Susan").waitFor();
        await page.waitForFunction(() => !document.querySelector("header")?.textContent?.includes("escribiendo"), null, { timeout: 15000 });
        const sus = await (await U.api.get(`/api/companion?partner=${susan}`)).json();
        const pat = await (await U.api.get(`/api/companion?partner=${pati}`)).json();
        check(`${T} el mensaje nuevo se guarda en la conversación de Susan y no en la de Pati`,
          sus.state.messages.some((m) => m.content === "Segundo mensaje para Susan") && !pat.state.messages.some((m) => m.content === "Segundo mensaje para Susan"));
      }

      // 4. Volver a Pati: su conversación original.
      await page.getByRole("button", { name: "Cambiar de pareja" }).tap();
      await page.getByRole("menu", { name: "Tus parejas" }).waitFor();
      const check1 = await page.getByRole("menuitem", { name: "Susan" }).getAttribute("aria-current");
      check(`${T} vuelta ${round}: el desplegable marca la pareja actual (Susan)`, check1 === "true");
      await page.getByRole("menu", { name: "Tus parejas" }).getByRole("menuitem", { name: "Pati" }).tap();
      const back = await page.getByPlaceholder("Escribe a Pati…").waitFor({ timeout: 15000 }).then(() => true, () => false);
      check(`${T} vuelta ${round}: vuelve a Pati con su conversación original`,
        back && (await page.getByText("Hola Pati, soy Pablo").count()) === 1 && (await page.getByText("Segundo mensaje para Susan").count()) === 0);
    }

    // 5. Al volver a entrar sin ?p= se abre «Mis parejas» (nunca la última conversación); con ?p= se abre esa pareja.
    await page.goto("/chat");
    const toList = await page.waitForURL(/\/parejas$/, { timeout: 15000 }).then(() => true, () => false);
    check(`${T} al volver a entrar sin enlace directo se abre «Mis parejas», no el último chat`, toList);
    await page.goto(`/chat?p=${pati}`);
    const remembered = await page.getByPlaceholder("Escribe a Pati…").waitFor({ timeout: 15000 }).then(() => true, () => false);
    check(`${T} el enlace directo a Pati abre su conversación`, remembered);

    // 6. Respuesta en curso: no aparece en el chat de otra pareja.
    await page.route("**/api/chat", async (route) => { await new Promise((r) => setTimeout(r, 2500)); await route.continue(); });
    await page.getByPlaceholder("Escribe a Pati…").fill("Vuelta lenta para Pati");
    await page.getByRole("button", { name: /Enviar/ }).tap();
    const lockedWhileBusy = await page.getByRole("button", { name: "Cambiar de pareja" }).isDisabled();
    check(`${T} con una respuesta en curso no se puede cambiar de pareja`, lockedWhileBusy);
    await page.waitForFunction(() => !document.querySelector("header")?.textContent?.includes("escribiendo"), null, { timeout: 20000 });
    await page.unroute("**/api/chat");
    await page.getByRole("button", { name: "Cambiar de pareja" }).tap();
    await page.getByRole("menu", { name: "Tus parejas" }).getByRole("menuitem", { name: "Susan" }).tap();
    await page.getByPlaceholder("Escribe a Susan…").waitFor({ timeout: 15000 });
    check(`${T} la respuesta de Pati no aparece en el chat de Susan`, (await page.getByText("Vuelta lenta para Pati").count()) === 0);

    // 7. Panel de información de cada pareja (sin recuerdos: la ficha solo muestra su identidad) y memorias separadas
    //    (comprobadas en el estado de la conversación, que es lo que usa el chat).
    await page.getByRole("button", { name: "Información de Susan" }).tap();
    const infoSusan = await page.locator("#partner-info").textContent();
    await page.getByRole("button", { name: "Cambiar de pareja" }).tap();
    await page.getByRole("menu", { name: "Tus parejas" }).getByRole("menuitem", { name: "Pati" }).tap();
    await page.getByPlaceholder("Escribe a Pati…").waitFor({ timeout: 15000 });
    check(`${T} al cambiar se cierra el panel de la pareja anterior`, (await page.locator("#partner-info").count()) === 0);
    await page.getByRole("button", { name: "Información de Pati" }).tap();
    const infoPati = await page.locator("#partner-info").textContent();
    check(`${T} cada panel muestra su pareja y ningún recuerdo`, /Sobre Pati/.test(infoPati) && /Sobre Susan/.test(infoSusan) && !/recuerda/.test(infoPati + infoSusan) && !infoPati.includes("cine"));
    const memPati = ((await (await U.api.get(`/api/companion?partner=${pati}`)).json()).state?.memory ?? []).join(" | ");
    const memSusan = ((await (await U.api.get(`/api/companion?partner=${susan}`)).json()).state?.memory ?? []).join(" | ");
    check(`${T} memorias separadas: Pati recuerda lo que le contaste y Susan no`, /cine/i.test(memPati) && !/cine/i.test(memSusan), `${memPati} // ${memSusan}`);

    // 8. Pareja bloqueada: no se entra en su chat y se explica.
    await admin(`/rest/v1/rpc/billing_sync_subscription`, {
      method: "POST",
      body: JSON.stringify({ p_user: U.id, p_provider: "stripe", p_ref: `sub_e2e_sw_${U.id.slice(0, 8)}`, p_plan: "basic", p_status: "canceled", p_start: new Date(Date.now() - 86400e3).toISOString(), p_end: new Date(Date.now() + 29 * 86400e3).toISOString(), p_cancel_at_period_end: false }),
    });
    await page.goto(`/chat?p=${pati}`);
    await page.getByRole("button", { name: "Cambiar de pareja" }).tap();
    const blockedItem = page.getByRole("menu", { name: "Tus parejas" }).getByRole("menuitem", { name: /Bloqueada/ });
    await blockedItem.waitFor();
    await blockedItem.tap();
    const explained = await page.getByText(/está bloqueada/).waitFor({ timeout: 15000 }).then(() => true, () => false);
    check(`${T} pareja bloqueada: no abre su chat y explica el motivo`, explained && (await page.getByPlaceholder(/Escribe a/).count()) === 0 && (await page.getByText(/Tu plan actual permite menos parejas activas/).count()) === 1, page.url());
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${engineName}-bloqueada.png` });
    await page.getByRole("button", { name: /Volver con/ }).tap();
    const backToActive = await page.getByPlaceholder(/Escribe a (Pati|Susan)…/).waitFor({ timeout: 15000 }).then(() => true, () => false);
    check(`${T} desde el aviso se vuelve al chat de la pareja activa`, backToActive);
    await ctx.close();
  } catch (e) {
    fail++;
    console.log(`FAIL ${engineName} excepción:`, String(e.message).split("\n")[0].slice(0, 220));
  } finally {
    await browser.close();
  }
}

(async () => {
  const iphone = { ...devices["iPhone 13"] };
  delete iphone.defaultBrowserType;
  try {
    await run("chromium-iphone", chromium, iphone);
    await run("webkit-iphone", webkit, devices["iPhone 13"]);
  } finally {
    for (const id of users) {
      if (!id) continue;
      for (const bucket of ["media", "locked"]) {
        const list = await (await admin(`/storage/v1/object/list/${bucket}`, { method: "POST", body: JSON.stringify({ prefix: id, limit: 1000 }) })).json().catch(() => []);
        const paths = [];
        for (const entry of Array.isArray(list) ? list : []) {
          if (entry.id) paths.push(`${id}/${entry.name}`);
          else for (const s of await (await admin(`/storage/v1/object/list/${bucket}`, { method: "POST", body: JSON.stringify({ prefix: `${id}/${entry.name}`, limit: 1000 }) })).json().catch(() => [])) paths.push(`${id}/${entry.name}/${s.name}`);
        }
        if (paths.length) await admin(`/storage/v1/object/${bucket}`, { method: "DELETE", body: JSON.stringify({ prefixes: paths }) });
      }
      await admin(`/auth/v1/admin/users/${id}`, { method: "DELETE" });
    }
    console.log(`limpieza: ${users.length} usuarios de prueba`);
    console.log(`\n${pass} passed, ${fail} failed`);
  }
})();
