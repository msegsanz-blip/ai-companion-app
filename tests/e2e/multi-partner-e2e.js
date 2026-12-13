// E2E de varias parejas (migración 0019) contra el SUPABASE REAL de Kascai con la app real en local y Venice SIMULADO
// (tests/fakes/fake-venice-mod.mjs: ningún crédito de Venice). Los cambios de plan pasan por billing_sync_subscription,
// la misma función que usa el webhook de Stripe (la integración real con Stripe TEST se prueba en stripe-e2e.js).
// Crea usuarios kascai-e2e+…@example.com y los elimina al terminar (solo datos creados por esta prueba).
// Requiere SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY y SUPABASE_ANON_KEY (nunca se imprimen).
// Uso: node tests/e2e/multi-partner-e2e.js [http://localhost:3100] [http://127.0.0.1:3903] [carpeta de capturas]
const { request, chromium } = require("playwright");
const crypto = require("crypto");
const BASE = process.argv[2] ?? "http://localhost:3100";
const FAKE = (process.argv[3] ?? "http://127.0.0.1:3903") + "/api/v1";
const SHOTS = process.argv[4];
const SB = process.env.SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SB || !SERVICE) throw new Error("faltan variables de Supabase");
const admin = (path, init = {}) => fetch(SB + path, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const users = new Set();
const ORIGIN = { Origin: BASE };
const fakeState = async () => (await fetch(`${FAKE}/__state`)).json();
const venicePaid = (s) => s.generates.length + s.edits.length + s.queue.length + s.speech.length + s.chat.length;

const otpFor = async (email) => {
  const d = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  return d.email_otp ?? d.properties?.email_otp;
};
async function signup(label) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin } });
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  const email = `kascai-e2e+${label}-${crypto.randomBytes(4).toString("hex")}@example.com`;
  const v = await api.post("/api/auth/verify", { data: { email, code: await otpFor(email), acceptTerms: true } });
  const id = (await (await admin(`/rest/v1/profiles?email=eq.${encodeURIComponent(email)}&select=id`)).json())[0]?.id;
  users.add(id);
  if (v.status() !== 200 || !id) throw new Error(`alta ${label}: ${v.status()}`);
  return { api, id, email };
}
/** Cambia el plan con la misma función que usa el webhook de Stripe (periodo vigente). */
async function setPlan(userId, plan, status = "active") {
  const r = await admin("/rest/v1/rpc/billing_sync_subscription", {
    method: "POST",
    body: JSON.stringify({ p_user: userId, p_provider: "stripe", p_ref: `sub_e2e_mp_${userId.slice(0, 8)}`, p_plan: plan, p_status: status, p_start: new Date(Date.now() - 86400e3).toISOString(), p_end: new Date(Date.now() + 29 * 86400e3).toISOString(), p_cancel_at_period_end: false }),
  });
  if (!r.ok) throw new Error(`setPlan ${plan}/${status}: ${r.status}`);
}
const portrait = async (api, name, appearance) => {
  const r = await api.post("/api/companion/portrait", { data: { name, appearance, age: 30, identity: "woman" } });
  return { status: r.status(), body: await r.json().catch(() => ({})) };
};
async function create(api, name, appearance) {
  const p = await portrait(api, name, appearance);
  if (p.status !== 200) return { status: p.status, code: p.body.code };
  const r = await api.post("/api/companion", { data: { name, appearance, age: 30, identity: "woman", portrait: p.body.image, token: p.body.token, voiceId: p.body.voice?.id } });
  const d = await r.json().catch(() => ({}));
  return { status: r.status(), id: d.partnerId, code: d.code };
}
const chat = (api, partnerId, content) => api.post("/api/chat", { data: { partnerId, message: { id: crypto.randomUUID(), content } } });
const partners = async (api) => (await api.get("/api/partners")).json();
const files = async (bucket, prefix) => {
  const list = await (await admin(`/storage/v1/object/list/${bucket}`, { method: "POST", body: JSON.stringify({ prefix, limit: 1000 }) })).json().catch(() => []);
  return (Array.isArray(list) ? list : []).filter((f) => f.id).map((f) => `${prefix}/${f.name}`);
};
const ana = "Mujer morena de pelo ondulado y ojos verdes, sonrisa cálida";
const bea = "Mujer pelirroja de pelo corto y ojos grises, pecas y mirada tranquila";
const cris = "Hombre de pelo castaño, barba corta y ojos marrones, sonrisa amplia";

(async () => {
  const browser = await chromium.launch();
  try {
    // 1. Prueba gratuita: 1 pareja.
    const A = await signup("mp-a");
    const a1 = await create(A.api, "Ana", ana);
    let pl = await partners(A.api);
    check("prueba gratuita: crea 1 pareja", a1.status === 200 && !!a1.id && pl.planLimit === 1 && pl.partners.length === 1 && pl.canCreate === "plan_limit", `${a1.status} ${pl.planLimit}`);
    const before = venicePaid(await fakeState());
    const blockedPortrait = await portrait(A.api, "Bea", bea);
    check("prueba gratuita: la 2.ª se rechaza ANTES de generar el retrato (sin llamada a Venice)",
      blockedPortrait.status === 409 && blockedPortrait.body.code === "plan_limit" && venicePaid(await fakeState()) === before, `${blockedPortrait.status} ${blockedPortrait.body.code}`);

    // Prueba gratuita: 1.ª foto visible y 2.ª bloqueada (original en el bucket privado `locked`).
    for (const r of ["una foto en la playa", "una foto en casa"]) await A.api.post("/api/chat/photo", { data: { partnerId: a1.id, request: r, fromChat: false, idempotencyKey: crypto.randomUUID() } });
    const lockedItems = await (await admin(`/rest/v1/media_items?user_id=eq.${A.id}&select=id,character_id,original_path,preview_path,locked`)).json();
    check("foto bloqueada registrada con su pareja (character_id)", lockedItems.length === 1 && lockedItems[0].locked && lockedItems[0].character_id === a1.id, JSON.stringify(lockedItems.map((x) => x.character_id === a1.id)));

    // 2. Basic: 2 parejas; Premium: 3; nunca más de 3 conservadas.
    await setPlan(A.id, "basic");
    const a2 = await create(A.api, "Bea", bea);
    const a3basic = await portrait(A.api, "Cris", cris);
    check("Basic: crea la 2.ª y rechaza la 3.ª", a2.status === 200 && a3basic.status === 409 && a3basic.body.code === "plan_limit", `${a2.status}/${a3basic.status}`);
    await setPlan(A.id, "premium");
    const a3 = await create(A.api, "Cris", cris);
    const a4 = await portrait(A.api, "Dani", "Mujer de pelo rizado y ojos negros, sonrisa amable");
    pl = await partners(A.api);
    check("Premium: crea la 3.ª y rechaza la 4.ª (máximo 3 por cuenta)", a3.status === 200 && a4.status === 409 && a4.body.code === "account_limit" && pl.partners.length === 3 && pl.partners.every((p) => p.active), `${a3.status}/${a4.status}`);

    // 3. Conversaciones, memoria e identidad independientes.
    const sBefore = (await fakeState()).chat.length;
    const c1 = await chat(A.api, a1.id, "Hola Ana, soy Pablo y vivo en Madrid");
    const sAfter = (await fakeState()).chat.slice(sBefore);
    check("chat con Ana: el modelo recibe la identidad de Ana (no de otra pareja)", c1.status() === 200 && sAfter.some((c) => c.system.includes("Ana")) && !sAfter.some((c) => /\bBea\b|\bCris\b/.test(c.system)));
    // La memoria se actualiza cada 4 mensajes del usuario (MEMORY_EVERY): 3 más a Ana.
    for (const t of ["Me encanta el cine", "Trabajo de profesor", "¿Qué planes tienes?"]) await chat(A.api, a1.id, t);
    const c2 = await chat(A.api, a2.id, "Hola Bea, ¿qué tal?");
    const convA = await (await A.api.get(`/api/companion?partner=${a1.id}`)).json();
    const convB = await (await A.api.get(`/api/companion?partner=${a2.id}`)).json();
    const convC = await (await A.api.get(`/api/companion?partner=${a3.id}`)).json();
    check("cada pareja tiene su propia conversación (sin mezclar mensajes)",
      c2.status() === 200 && convA.state.character.name === "Ana" && convA.state.messages.some((m) => m.content.includes("Pablo")) && !convB.state.messages.some((m) => m.content.includes("Pablo")) &&
      convB.state.messages.some((m) => m.content.includes("Hola Bea")) && convC.state.messages.length === 0, `${convA.state.messages.length}/${convB.state.messages.length}/${convC.state.messages.length}`);
    check("memoria independiente: Cris no tiene recuerdos de las conversaciones con Ana o Bea", convA.state.memory.length > 0 && convC.state.memory.length === 0, `${convA.state.memory.length}/${convC.state.memory.length}`);

    // 4. Fotos de cada pareja en su carpeta; cambio de pareja.
    const anaBefore = (await files("media", `${A.id}/${a1.id}`)).length;
    const ph = await A.api.post("/api/chat/photo", { data: { partnerId: a2.id, request: "una foto en el parque", fromChat: false, idempotencyKey: crypto.randomUUID() } });
    const beaFiles = await files("media", `${A.id}/${a2.id}`);
    const anaFiles = await files("media", `${A.id}/${a1.id}`);
    check("la foto de Bea se guarda en la carpeta de Bea (y no en la de Ana)", ph.status() === 200 && beaFiles.length >= 2 && anaFiles.length === anaBefore, `${ph.status()} bea=${beaFiles.length} ana=${anaFiles.length}`);
    const last = await (await A.api.get("/api/companion")).json();
    check("sin indicar pareja, el servidor propone la usada más recientemente (Bea)", last.state?.character?.id === a2.id, last.state?.character?.name);
    const noPartner = await A.api.post("/api/chat", { data: { message: { id: crypto.randomUUID(), content: "hola" } } });
    check("el chat exige indicar la pareja (nunca «la conversación más reciente»)", noPartner.status() === 400 && (await noPartner.json()).code === "partner_required");

    // 5. Bajada a Basic: la menos usada queda bloqueada, nada se borra, sin costes.
    await setPlan(A.id, "basic");
    pl = await partners(A.api);
    const blocked = pl.partners.find((p) => !p.active);
    check("bajada a Basic: 2 activas y 1 bloqueada (la menos usada: Cris), sin borrar ninguna", pl.partners.length === 3 && pl.partners.filter((p) => p.active).length === 2 && blocked?.id === a3.id, blocked?.name);
    const usage0 = JSON.stringify(await (await admin(`/rest/v1/usage_counters?user_id=eq.${A.id}&select=kind,used&order=kind`)).json());
    const v0 = venicePaid(await fakeState());
    const bc = await chat(A.api, a3.id, "hola Cris");
    const bp = await A.api.post("/api/chat/photo", { data: { partnerId: a3.id, request: "una foto", fromChat: true, idempotencyKey: crypto.randomUUID() } });
    const bv = await A.api.post("/api/chat/video", { data: { partnerId: a3.id, request: "un vídeo", fromChat: true, idempotencyKey: crypto.randomUUID() } });
    const bs = await A.api.post("/api/chat", { data: { partnerId: a3.id, message: { id: crypto.randomUUID(), content: "mándame un audio" } } });
    const bconv = await A.api.get(`/api/companion?partner=${a3.id}`);
    const bconvJ = await bconv.json();
    const usage1 = JSON.stringify(await (await admin(`/rest/v1/usage_counters?user_id=eq.${A.id}&select=kind,used&order=kind`)).json());
    check("pareja bloqueada: sin chat, fotos, vídeos ni audio (403) y sin abrir su conversación",
      [bc, bp, bv, bs].every((r) => r.status() === 403) && bconvJ.blocked === true && bconvJ.state === null, [bc, bp, bv, bs].map((r) => r.status()).join(","));
    check("pareja bloqueada: ninguna llamada a Venice ni consumo de cupos o créditos", venicePaid(await fakeState()) === v0 && usage0 === usage1);

    // 6. El usuario elige qué parejas quedan activas.
    const tooMany = await A.api.put("/api/partners", { data: { active: [a1.id, a2.id, a3.id] }, headers: ORIGIN });
    const swap = await A.api.put("/api/partners", { data: { active: [a1.id, a3.id] }, headers: ORIGIN });
    pl = await partners(A.api);
    const cOk = await chat(A.api, a3.id, "Hola Cris, ya estás activo");
    const bNow = await chat(A.api, a2.id, "Hola Bea");
    check("elegir activas: no más de las del plan; Cris vuelve a tener chat y Bea queda bloqueada",
      tooMany.status() === 409 && swap.status() === 200 && cOk.status() === 200 && bNow.status() === 403 && !pl.partners.find((p) => p.id === a2.id).active, `${tooMany.status()}/${swap.status()}/${cOk.status()}/${bNow.status()}`);

    // 7. Cancelación: todas conservadas, 1 activa. Subida a Premium: se recuperan.
    await setPlan(A.id, "basic", "canceled");
    pl = await partners(A.api);
    check("cancelación: se conservan las 3 parejas y solo 1 queda activa", pl.partners.length === 3 && pl.partners.filter((p) => p.active).length === 1 && pl.planLimit === 1);
    await setPlan(A.id, "premium");
    pl = await partners(A.api);
    const msgsBea = (await (await A.api.get(`/api/companion?partner=${a2.id}`)).json()).state?.messages?.length ?? 0;
    check("subida a Premium: las 3 vuelven a estar activas con su conversación intacta", pl.partners.every((p) => p.active) && msgsBea >= 2, `${msgsBea} mensajes de Bea`);

    // 8. Editar una pareja.
    const ed = await A.api.patch(`/api/partners/${a2.id}`, { data: { name: "Beatriz", voiceId: "f-calida" }, headers: ORIGIN });
    pl = (await ed.json().catch(() => ({})));
    check("editar: nombre y voz de una pareja cambian sin tocar las demás", ed.status() === 200 && pl.partners?.find((p) => p.id === a2.id)?.name === "Beatriz" && pl.partners?.find((p) => p.id === a1.id)?.name === "Ana");

    // 9. Seguridad entre usuarios.
    const X = await signup("mp-x");
    const xr = [
      (await X.api.get(`/api/companion?partner=${a1.id}`)).status(),
      (await chat(X.api, a1.id, "hola")).status(),
      (await X.api.post("/api/chat/photo", { data: { partnerId: a1.id, request: "una foto", fromChat: false, idempotencyKey: crypto.randomUUID() } })).status(),
      (await X.api.patch(`/api/partners/${a1.id}`, { data: { name: "Hack" }, headers: ORIGIN })).status(),
      (await X.api.delete(`/api/partners/${a1.id}`, { data: { confirm: "Ana" }, headers: ORIGIN })).status(),
      (await X.api.put("/api/partners", { data: { active: [a1.id] }, headers: ORIGIN })).status(),
    ];
    check("otro usuario no puede ver, usar, editar, activar ni borrar parejas ajenas (404)", xr.every((s) => s === 404), xr.join(","));
    // Sin cabecera Origin (como un formulario o script de otro sitio sin ella): fetch directo con la cookie de sesión.
    const cookieA = (await A.api.storageState()).cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const noOrigin = { status: () => 0 };
    const nr = await fetch(`${BASE}/api/partners/${a2.id}`, { method: "DELETE", headers: { "Content-Type": "application/json", Cookie: cookieA }, body: JSON.stringify({ confirm: "Beatriz" }) });
    noOrigin.status = () => nr.status;
    const wrongName = await A.api.delete(`/api/partners/${a2.id}`, { data: { confirm: "Bea" }, headers: ORIGIN });
    check("borrar exige el mismo origen y escribir el nombre exacto", noOrigin.status() === 403 && wrongName.status() === 400);

    // 10. Interfaz: «Mis parejas» y selector en el chat (navegador real).
    const ctx = await browser.newContext({ baseURL: BASE, storageState: await A.api.storageState(), viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1 });
    const page = await ctx.newPage();
    await page.goto("/parejas");
    await page.getByRole("heading", { name: "Mis parejas" }).waitFor({ timeout: 15000 });
    await page.waitForTimeout(800);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/mis-parejas.png`, fullPage: true });
    check("«Mis parejas» muestra las 3 tarjetas con foto, nombre y estado", (await page.getByRole("listitem").count()) === 3 && (await page.getByText("Activa", { exact: true }).count()) === 3);
    await page.getByRole("link", { name: "Chatear" }).first().click();
    await page.waitForURL(/\/chat\?p=/, { timeout: 15000 });
    await page.getByRole("button", { name: /Cambiar de pareja|Parejas/ }).click();
    const menu = page.getByRole("menu", { name: "Tus parejas" });
    await menu.waitFor();
    if (SHOTS) await page.waitForTimeout(700).then(() => page.screenshot({ path: `${SHOTS}/selector-pareja.png` }));
    const firstName = new URL(page.url()).searchParams.get("p");
    const target = [a1.id, a2.id, a3.id].find((id) => id !== firstName);
    const targetName = { [a1.id]: "Ana", [a2.id]: "Beatriz", [a3.id]: "Cris" }[target];
    await menu.getByRole("menuitem", { name: targetName }).click();
    await page.waitForURL(new RegExp(`p=${target}`), { timeout: 15000 });
    check("selector del chat: cambia de pareja y carga su conversación", (await page.locator("header").first().textContent()).includes(targetName), targetName);
    await setPlan(A.id, "basic");
    await page.goto(`/chat?p=${(await partners(A.api)).partners.find((p) => !p.active).id}`);
    const blockedShown = await page.getByText(/está bloqueada/).waitFor({ timeout: 15000 }).then(() => true, () => false);
    if (SHOTS) await page.waitForTimeout(500).then(() => page.screenshot({ path: `${SHOTS}/pareja-bloqueada.png` }));
    check("abrir el chat de una pareja bloqueada muestra el aviso (sin conversación)", blockedShown);
    await page.goto("/parejas");
    await page.getByText("Bloqueada", { exact: true }).waitFor({ timeout: 15000 });
    if (SHOTS) await page.waitForTimeout(500).then(() => page.screenshot({ path: `${SHOTS}/mis-parejas-bajada.png`, fullPage: true }));
    check("«Mis parejas» indica cuáles están activas y cuáles bloqueadas", (await page.getByText("Bloqueada", { exact: true }).count()) === 1 && (await page.getByText("Activa", { exact: true }).count()) === 2);
    await ctx.close();
    await setPlan(A.id, "premium");

    // 11. Eliminar una sola pareja (Beatriz): sus archivos y datos desaparecen; las demás quedan intactas.
    const msgsAna0 = (await (await A.api.get(`/api/companion?partner=${a1.id}`)).json()).state.messages.length;
    const del = await A.api.delete(`/api/partners/${a2.id}`, { data: { confirm: "Beatriz" }, headers: ORIGIN });
    const left = await (await admin(`/rest/v1/characters?user_id=eq.${A.id}&select=id`)).json();
    const convLeft = await (await admin(`/rest/v1/conversations?character_id=eq.${a2.id}&select=id`)).json();
    const mediaLeft = await (await admin(`/rest/v1/media_items?character_id=eq.${a2.id}&select=id`)).json();
    const msgsAna1 = (await (await A.api.get(`/api/companion?partner=${a1.id}`)).json()).state.messages.length;
    check("eliminar una pareja: borra su conversación, multimedia y archivos de Storage",
      del.status() === 200 && convLeft.length === 0 && mediaLeft.length === 0 && (await files("media", `${A.id}/${a2.id}`)).length === 0, `${del.status()}`);
    check("eliminar una pareja: las demás y sus conversaciones siguen intactas", left.length === 2 && msgsAna1 === msgsAna0 && (await files("media", `${A.id}/${a1.id}`)).length >= 1);
    const a4b = await create(A.api, "Dani", "Mujer de pelo rizado y ojos negros, sonrisa amable");
    check("tras eliminar una, se puede crear otra", a4b.status === 200, `${a4b.status}`);

    // 11b. Eliminar a Ana: también su foto bloqueada (original privado y vista previa).
    const delAna = await A.api.delete(`/api/partners/${a1.id}`, { data: { confirm: "Ana" }, headers: ORIGIN });
    const lockedLeft = await files("locked", A.id);
    const previewLeft = await files("media", A.id);
    const itemsLeft = await (await admin(`/rest/v1/media_items?user_id=eq.${A.id}&character_id=eq.${a1.id}&select=id`)).json();
    check("eliminar una pareja borra sus fotos bloqueadas (original privado y vista previa)",
      delAna.status() === 200 && lockedLeft.length === 0 && !previewLeft.includes(lockedItems[0].preview_path) && itemsLeft.length === 0, `${delAna.status()} locked=${lockedLeft.length}`);

    // 12. Creación simultánea: un usuario Basic sin parejas lanza 4 creaciones a la vez → exactamente 2.
    const D = await signup("mp-d");
    await setPlan(D.id, "basic");
    const prepared = [];
    for (let i = 0; i < 4; i++) prepared.push({ name: `P${i}`, appearance: `Mujer de pelo castaño número ${i}, ojos verdes y sonrisa`, p: (await portrait(D.api, `P${i}`, `Mujer de pelo castaño número ${i}, ojos verdes y sonrisa`)).body });
    const results = await Promise.all(prepared.map((x) => D.api.post("/api/companion", { data: { name: x.name, appearance: x.appearance, age: 30, identity: "woman", portrait: x.p.image, token: x.p.token, voiceId: x.p.voice?.id } })));
    const codes = results.map((r) => r.status());
    const held = await (await admin(`/rest/v1/characters?user_id=eq.${D.id}&select=id`)).json();
    const dFolders = await (await admin(`/storage/v1/object/list/media`, { method: "POST", body: JSON.stringify({ prefix: D.id, limit: 100 }) })).json();
    check("4 creaciones simultáneas con Basic: exactamente 2 parejas y sin retratos huérfanos en Storage",
      codes.filter((c) => c === 200).length === 2 && codes.filter((c) => c === 409).length === 2 && held.length === 2 && dFolders.length === 2, `${codes.join(",")} carpetas=${dFolders.length}`);

    // 13. Eliminar la cuenta borra todas sus parejas.
    const delAcc = await A.api.post("/api/account/delete", { data: { confirm: "ELIMINAR" }, headers: ORIGIN });
    const res = (await (await admin("/rest/v1/rpc/account_residue", { method: "POST", body: JSON.stringify({ p_user: A.id }) })).json()).filter((r) => r.n > 0);
    check("eliminar la cuenta borra todas sus parejas, conversaciones y archivos", delAcc.status() === 200 && res.length === 0, res.map((r) => `${r.source}=${r.n}`).join(" "));
    check("las cuentas de otros usuarios no se ven afectadas", (await (await admin(`/rest/v1/characters?user_id=eq.${D.id}&select=id`)).json()).length === 2);
  } catch (e) {
    fail++;
    console.log("FAIL excepción:", String(e.message).split("\n")[0].slice(0, 200));
  } finally {
    await browser.close();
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
    console.log(`limpieza: ${users.size} usuarios de prueba`);
    console.log(`\n${pass} passed, ${fail} failed`);
  }
})();
