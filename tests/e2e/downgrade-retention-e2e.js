// E2E (SIMULADO) de F4: bajada de plan al final del periodo pagado, selección explícita de parejas, confirmación de la
// eliminación DEFINITIVA (sin recuperación para el usuario; retención técnica interna de 7 días), purga diferida e
// idempotente con autenticación interna, y cancelación / impago sin borrar nada.
// Supabase, Venice y STRIPE SIMULADOS (tests/fakes/fake-stripe.mjs): ningún pago ni llamada real.
// Requiere dos instancias de la app sobre los mismos simuladores: BASE (purga desactivada, por defecto) y BASE_PURGE
// (PARTNER_PURGE_ENABLED=true), con STRIPE_API_BASE, STRIPE_WEBHOOK_SECRET=whsec_fake_local y CRON_SECRET=cron-fake-local.
// Uso: PORTRAIT=<webp> node tests/e2e/downgrade-retention-e2e.js [shotsDir]
const { request, chromium, devices } = require("playwright");
const fs = require("fs");
const Stripe = require("stripe");
const SHOTS = process.argv[2];
const BASE = process.env.BASE ?? "http://localhost:3100";
const BASE_PURGE = process.env.BASE_PURGE ?? "http://localhost:3101";
const SB = "http://127.0.0.1:3904";
const ST = "http://127.0.0.1:3905";
const WHSEC = "whsec_fake_local";
const CRON = "cron-fake-local";
const ORIGIN = new URL(BASE).origin;
const PORTRAIT = fs.readFileSync(process.env.PORTRAIT).toString("base64");
const stripeLib = new Stripe("sk_test_signing-only");
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const post = async (base, path, body) => (await fetch(base + path, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
const sb = (path, body) => post(SB, path, body);
const st = (path, body) => post(ST, path, body);
const DAY = 86400000;

let n = 0;
async function account(label, names) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.84.0.${++n}` } });
  const email = `f4-${label}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  const ids = {};
  for (const name of names) ids[name] = (await sb(`/__seed?user=${uid}`, { user: uid, name, portrait: PORTRAIT })).character;
  const customer = `cus_fake_${label}`;
  await sb(`/__customer?user=${uid}&ref=${customer}`);
  const sub = (await st("/__sub", { customer, plan: "premium", daysLeft: 20 })).id;
  const sync = await (await api.post("/api/billing/sync")).json();
  return { api, uid, ids, customer, sub, sync };
}
/** Evento firmado como lo firmaría Stripe (mismo secreto que la app). */
async function webhook(event) {
  const payload = JSON.stringify({ object: "event", livemode: false, created: Math.floor(Date.now() / 1000), api_version: "2025-01-01", ...event });
  const header = stripeLib.webhooks.generateTestHeaderString({ payload, secret: WHSEC });
  const r = await fetch(`${BASE}/api/stripe/webhook`, { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const subUpdated = (sub, id = `evt_${Math.random().toString(36).slice(2)}`) => webhook({ id, type: "customer.subscription.updated", data: { object: { id: sub, object: "subscription" } } });
const chars = async (uid) => (await sb(`/__retention?user=${uid}`)).characters;
const live = async (uid) => (await chars(uid)).filter((c) => !c.deleted_at).map((c) => c.name).sort().join(",");
const requests = async (uid) => (await sb("/__retention")).requests.filter((r) => r.user_id === uid);
const downgrade = async (a, data) => wrap(await a.api.post("/api/billing/downgrade", { data: { targetPlan: "basic", idempotencyKey: `dg-${Math.random().toString(36).slice(2, 12)}`, ...data } }));
/** Respuesta de Playwright con la misma forma que fetch (status como propiedad). */
const wrap = (res) => ({ status: res.status(), json: () => res.json() });

(async () => {
  const b = await chromium.launch();
  const phone = devices["iPhone 13"];
  const pageFor = async (a) => { const c = await b.newContext({ ...phone, baseURL: BASE }); await c.addCookies((await a.api.storageState()).cookies); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.errs = errs; return p; };

  /* ------------------------------------------------ A: bajada programada con selección explícita y confirmación */
  const A = await account("a", ["Ana", "Bea", "Cris"]);
  check("A: sincronización con Stripe (simulado): Premium activo, sin cambio programado", A.sync.outcome === "processed" && A.sync.scheduled === null, JSON.stringify(A.sync));

  let r = await downgrade(A, {});
  let d = await r.json();
  check("API sin elegir parejas → 400 selection_required («Elige 2 parejas…»); nada programado en Stripe", r.status === 400 && d.code === "selection_required" && /Elige 2 parejas/.test(d.error) && (await st("/__state")).schedules.length === 0, JSON.stringify(d));
  r = await downgrade(A, { keepIds: [A.ids.Ana, A.ids.Bea] });
  d = await r.json();
  check("API sin confirmar la retirada → 400 confirm_retire; la petición se anula y Stripe no cambia", r.status === 400 && d.code === "confirm_retire" && (await requests(A.uid)).every((x) => x.status === "canceled") && (await st("/__state")).schedules.length === 0, JSON.stringify(d));
  r = await downgrade(A, { keepIds: [A.ids.Ana, A.ids.Bea, A.ids.Cris], confirmRetire: true });
  check("API conservando 3 con Basic (máx. 2) → 400 selection_required", r.status === 400 && (await r.json()).code === "selection_required");
  r = wrap(await A.api.post("/api/billing/downgrade", { data: { targetPlan: "premium", idempotencyKey: "dg-same-plan-1", keepIds: [], confirmRetire: true } }));
  check("API «bajada» al mismo plan (o a uno más caro) → 400 not_a_downgrade", r.status === 400 && (await r.json()).code === "not_a_downgrade");

  // Interfaz móvil (390 px): diálogo con selección explícita.
  const pa = await pageFor(A);
  await pa.goto("/planes");
  await pa.getByTestId("current-plan").waitFor();
  const basicBtn = pa.getByTestId("plan-basic").getByRole("button");
  check("/planes Premium: la tarjeta Basic ofrece «Cambiar a Basic» (bajada, no portal)", (await basicBtn.innerText()).includes("Cambiar a Basic") && (await basicBtn.getAttribute("data-action")) === "downgrade");
  await basicBtn.click();
  const sheet = pa.getByTestId("downgrade-sheet");
  await sheet.waitFor();
  const sheetText = await sheet.innerText();
  const confirmBtn = pa.getByTestId("downgrade-confirm");
  check("Diálogo: explica que sigue en Premium hasta el fin del periodo y el precio nuevo; no deja confirmar sin elegir",
    /Seguirás con Premium hasta el/.test(sheetText) && /9,99/.test(sheetText) && /Elige las que quieres conservar/.test(sheetText) && (await confirmBtn.isDisabled()), sheetText.slice(0, 220).replace(/\n/g, " | "));
  await pa.locator(`[data-keep="${A.ids.Ana}"]`).check();
  await pa.locator(`[data-keep="${A.ids.Bea}"]`).check();
  const crisDisabled = await pa.locator(`[data-keep="${A.ids.Cris}"]`).isDisabled();
  const retireText = await pa.getByTestId("downgrade-retire").innerText();
  check("Al elegir 2, la tercera no se puede marcar y se advierte que Cris se eliminará definitivamente con conversaciones, recuerdos y archivos, sin recuperación",
    crisDisabled && /se eliminará definitivamente Cris/.test(retireText) && /conversaciones, sus recuerdos y sus archivos/.test(retireText) && /No se podrá recuperar/.test(retireText)
      && /no podré recuperarla/.test(retireText) && !/podrás recuperar|7 días/.test(retireText), retireText.replace(/\n/g, " | "));
  check("Sin marcar «Entiendo…» no se puede confirmar", await confirmBtn.isDisabled());
  await pa.getByTestId("downgrade-understood").check();
  if (SHOTS) await pa.screenshot({ path: `${SHOTS}/f4-downgrade-sheet-390.png` });
  await confirmBtn.click();
  await pa.getByTestId("scheduled-change").waitFor({ timeout: 10000 });
  const sc = (await st("/__state")).schedules.find((x) => x.status === "active");
  check("Stripe (simulado): schedule con fase actual Premium hasta el fin del periodo y después Basic, sin prorrateo, liberación al terminar",
    !!sc && sc.phases.length === 2 && sc.phases[0].items[0].price === "price_fake_premium" && sc.phases[1].items[0].price === "price_fake_basic" && sc.proration_behavior === "none" && sc.end_behavior === "release" && sc.metadata.kascai_downgrade === "basic",
    JSON.stringify(sc?.phases?.map((x) => x.items[0].price)));
  check("Tras programar: las 3 parejas siguen disponibles (nada se retira antes del cambio)", (await live(A.uid)) === "Ana,Bea,Cris");
  const reqA = (await requests(A.uid)).find((x) => x.status === "confirmed");
  check("Petición de retirada confirmada con las parejas elegidas", !!reqA && reqA.keep_ids.length === 2 && reqA.keep_ids.includes(A.ids.Ana) && reqA.keep_ids.includes(A.ids.Bea));
  await pa.reload();
  await pa.getByTestId("scheduled-change").waitFor();
  const banner = await pa.getByTestId("scheduled-change").innerText();
  check("/planes (tras recargar, desde Stripe): «pasarás a Basic» + «Anular el cambio»; Basic marcado como «Cambio programado»",
    /pasarás a Basic/.test(banner) && /Anular el cambio/.test(banner) && (await basicBtn.innerText()).includes("Cambio programado") && (await basicBtn.isDisabled()), banner.replace(/\n/g, " | "));
  if (SHOTS) await pa.screenshot({ path: `${SHOTS}/f4-planes-programado-390.png`, fullPage: false });
  await pa.goto("/parejas");
  await pa.getByTestId("scheduled-retention").waitFor();
  const parejas = await pa.locator("main").innerText();
  check("/parejas: aviso del cambio programado (Cris se eliminará definitivamente, sin recuperación) y etiqueta solo en Cris",
    /se eliminarán definitivamente\s+Cris/.test(parejas) && /No se podrán recuperar/.test(parejas) && !/podrás recuperar/.test(parejas) && (await pa.getByText("Se eliminará definitivamente cuando empiece tu nuevo plan").count()) === 1 && !(await pa.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), parejas.slice(0, 260).replace(/\n/g, " | "));
  if (SHOTS) await pa.screenshot({ path: `${SHOTS}/f4-parejas-programado-390.png` });

  // Webhooks antes de que el cambio sea efectivo: no se retira nada.
  let w = await subUpdated(A.sub);
  check("Webhook antes del fin del periodo (sigue Premium): procesado sin retirar nada", w.status === 200 && (await live(A.uid)) === "Ana,Bea,Cris", JSON.stringify(w.body));
  const bad = await fetch(`${BASE}/api/stripe/webhook`, { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": "t=1,v1=00" }, body: JSON.stringify({ id: "evt_forged", type: "customer.subscription.deleted", data: { object: { id: A.sub } } }) });
  check("Webhook con firma falsa → 400 y nada cambia", bad.status === 400 && (await live(A.uid)) === "Ana,Bea,Cris");

  // Fin del periodo: Stripe aplica la fase Basic y libera el schedule → webhook → retirada.
  await st("/__advance", { sub: A.sub });
  w = await subUpdated(A.sub, "evt_a_effective");
  check("Cambio efectivo (Basic): el webhook retira solo a Cris", w.status === 200 && /retention_applied:1/.test(w.body.detail ?? "") && (await live(A.uid)) === "Ana,Bea", JSON.stringify(w.body));
  const dup = await subUpdated(A.sub, "evt_a_effective");
  const again = await subUpdated(A.sub);
  check("Webhook duplicado (mismo evento) → duplicate; evento nuevo → idempotente (nada más se retira)",
    dup.body.duplicate === true && again.status === 200 && !/retention_applied/.test(again.body.detail ?? "") && (await live(A.uid)) === "Ana,Bea", `${JSON.stringify(dup.body)} ${again.body.detail}`);
  const crisRow = (await chars(A.uid)).find((c) => c.name === "Cris");
  check("Cris se conserva oculta (deleted_at) con su conversación y su retrato: nada se borra", !!crisRow?.deleted_at && (await sb("/__conversations")).some((c) => c.character_id === A.ids.Cris)
    && (await sb("/__objects")).includes(`media/${A.uid}/${A.ids.Cris}/portrait.webp`));
  const pl = await (await A.api.get("/api/partners")).json();
  check("API /api/partners: Cris ya no existe para el usuario (ni lista de retiradas ni plazo de recuperación); las 2 elegidas activas",
    !("retired" in pl) && !("retentionDays" in pl) && !pl.partners.some((x) => x.id === A.ids.Cris) && pl.partners.every((x) => x.active) && pl.held === 2 && !pl.scheduledRetention, JSON.stringify({ keys: Object.keys(pl), held: pl.held }));
  r = wrap(await A.api.get(`/api/companion?partner=${A.ids.Cris}`));
  check("El chat con una pareja retirada no está disponible (404 partner_not_found)", r.status === 404, String(r.status));

  /* ------------------------------------------------ E: purga diferida (desactivada por defecto) e idempotente */
  const E = await account("e", ["Uno", "Dos", "Tres"]);
  r = await downgrade(E, { keepIds: [E.ids.Uno, E.ids.Dos], confirmRetire: true });
  check("E: bajada programada (API)", r.status === 200);
  await st("/__advance", { sub: E.sub });
  await E.api.post("/api/billing/sync"); // también sin webhook: la sincronización al abrir /planes aplica la retirada
  check("E: la sincronización (sin webhook) aplica la retirada de Tres", (await live(E.uid)) === "Dos,Uno");
  await sb("/__character-set", { id: E.ids.Tres, patch: { deleted_at: new Date(Date.now() - 8 * DAY).toISOString() } });
  r = await fetch(`${BASE}/api/partners/purge-retired`);
  check("Purga sin secreto → 401 (no se ejecuta)", r.status === 401, String(r.status));
  r = await fetch(`${BASE}/api/partners/purge-retired`, { headers: { Authorization: `Bearer ${CRON}` } });
  let rep = await r.json();
  check("Purga DESACTIVADA (por defecto): solo informa (1 vencida) y no borra nada",
    r.status === 200 && rep.enabled === false && rep.due === 1 && rep.purged === 0 && (await chars(E.uid)).some((c) => c.name === "Tres") && (await sb("/__objects")).includes(`media/${E.uid}/${E.ids.Tres}/portrait.webp`), JSON.stringify(rep));
  r = await fetch(`${BASE_PURGE}/api/partners/purge-retired`, { headers: { Authorization: `Bearer ${CRON}` } });
  rep = await r.json();
  const objs = await sb("/__objects");
  check("Purga ACTIVADA: elimina solo la vencida (archivos primero, después la fila); Cris (retirada hoy) se conserva",
    rep.enabled === true && rep.due === 1 && rep.purged === 1 && rep.filesRemoved >= 1 && rep.errors === 0 && !(await chars(E.uid)).some((c) => c.name === "Tres")
      && !objs.some((k) => k.includes(E.ids.Tres)) && objs.includes(`media/${A.uid}/${A.ids.Cris}/portrait.webp`) && (await chars(A.uid)).some((c) => c.name === "Cris"), JSON.stringify(rep));
  r = await fetch(`${BASE_PURGE}/api/partners/purge-retired`, { headers: { Authorization: `Bearer ${CRON}` } });
  rep = await r.json();
  check("Purga repetida: idempotente (nada vencido, nada borrado)", rep.due === 0 && rep.purged === 0 && (await live(E.uid)) === "Dos,Uno", JSON.stringify(rep));

  /* ------------------------------------------------ A: sin recuperación para el usuario */
  await pa.goto("/parejas");
  await pa.getByRole("heading", { name: "Mis parejas" }).waitFor();
  await pa.waitForTimeout(500);
  const body = await pa.locator("body").innerText();
  check("/parejas: no hay sección de retiradas, ni botón «Recuperar», ni rastro de Cris",
    (await pa.getByTestId("retired-partners").count()) === 0 && (await pa.getByRole("button", { name: "Recuperar" }).count()) === 0 && !/Cris|Retiradas|recuperar/i.test(body), body.slice(0, 200).replace(/\n/g, " | "));
  if (SHOTS) await pa.screenshot({ path: `${SHOTS}/f4-parejas-tras-bajada-390.png`, fullPage: true });
  r = wrap(await A.api.post(`/api/partners/${A.ids.Cris}/restore`, { data: {} }));
  check("No existe ninguna ruta de usuario para restaurar (404) y Cris sigue eliminada", r.status === 404 && (await live(A.uid)) === "Ana,Bea", String(r.status));
  check("Sin errores de página en el flujo A", pa.errs.length === 0, pa.errs.join(" | "));
  await pa.context().close();

  /* ------------------------------------------------ B: anular el cambio (interfaz) */
  const B = await account("b", ["Bego", "Carmen", "Dora"]);
  r = await downgrade(B, { keepIds: [B.ids.Bego, B.ids.Carmen], confirmRetire: true });
  check("B: bajada programada", r.status === 200);
  const pb = await pageFor(B);
  await pb.goto("/planes");
  await pb.getByTestId("cancel-downgrade").click();
  const cs = pb.getByTestId("confirm-sheet");
  await cs.waitFor();
  check("«Anular el cambio» pide confirmación y explica que no se eliminará ninguna pareja", /No se eliminará ninguna pareja/.test(await cs.innerText()));
  await cs.getByRole("button", { name: "Anular el cambio" }).click();
  await pb.getByText("Has anulado el cambio de plan").waitFor({ timeout: 10000 });
  const schedB = (await st("/__state")).schedules.find((x) => x.released_subscription === B.sub);
  check("Anulado: schedule liberado en Stripe y petición de retirada cancelada", schedB?.status === "released" && (await requests(B.uid)).every((x) => x.status !== "confirmed" && x.status !== "pending") && (await pb.getByTestId("scheduled-change").count()) === 0);
  await st("/__advance", { sub: B.sub });
  w = await subUpdated(B.sub);
  check("B: al terminar el periodo sigue en Premium y no se retira nada", /:premium:active/.test(w.body.detail ?? "") && (await live(B.uid)) === "Bego,Carmen,Dora", w.body.detail);
  const rel = await webhook({ id: "evt_b_released", type: "subscription_schedule.released", data: { object: { id: schedB.id, object: "subscription_schedule", subscription: null, released_subscription: B.sub } } });
  check("Webhook subscription_schedule.released: procesado sin efectos sobre las parejas", rel.status === 200 && (await live(B.uid)) === "Bego,Carmen,Dora", JSON.stringify(rel.body));
  // Eliminación voluntaria (regla 1 y 3): advertencia clara y confirmación expresa; es definitiva.
  await pb.goto("/parejas");
  await pb.getByRole("heading", { name: "Mis parejas" }).waitFor();
  const card = pb.locator("li", { hasText: "Dora" }).first();
  await card.getByRole("button", { name: "Eliminar", exact: true }).click();
  const warn = await card.innerText();
  const delBtn = card.getByRole("button", { name: "Eliminar a Dora" });
  check("Eliminar: advierte que se pierden la pareja, la conversación, los recuerdos y los archivos, sin deshacer; exige escribir el nombre",
    /Se borrarán definitivamente Dora/.test(warn) && /conversación/.test(warn) && /recuerdos/.test(warn) && /fotos, vídeos y notas de voz/.test(warn) && /No se puede deshacer/.test(warn) && (await delBtn.isDisabled()), warn.replace(/\n/g, " | "));
  if (SHOTS) await pb.screenshot({ path: `${SHOTS}/f4-eliminar-pareja-390.png` });
  await card.getByRole("textbox").fill("Dora");
  await delBtn.click();
  await pb.locator("li", { hasText: "Dora · " }).waitFor({ state: "detached", timeout: 10000 });
  const gone = (await chars(B.uid)).every((c) => c.name !== "Dora") && !(await sb("/__objects")).some((k) => k.includes(B.ids.Dora));
  check("Eliminación voluntaria definitiva: sin fila, sin archivos y sin opción de recuperarla", gone && (await pb.getByRole("button", { name: "Recuperar" }).count()) === 0);
  await pb.context().close();

  /* ------------------------------------------------ C: cancelación de la suscripción con una bajada programada */
  const C = await account("c", ["Cora", "Dulce", "Elsa"]);
  await downgrade(C, { keepIds: [C.ids.Cora, C.ids.Dulce], confirmRetire: true });
  await st("/__status", { sub: C.sub, status: "canceled" });
  w = await subUpdated(C.sub);
  const cReq = await requests(C.uid);
  check("C: cancelación → la retirada se anula (subscription_ended) y NO se retira ni borra ninguna pareja",
    w.status === 200 && /retention_canceled/.test(w.body.detail ?? "") && cReq.some((x) => x.status === "canceled" && x.reason === "subscription_ended") && (await live(C.uid)) === "Cora,Dulce,Elsa", w.body.detail);
  const pc = await (await C.api.get("/api/partners")).json();
  check("C: sin suscripción (solo créditos) conserva las 3 parejas; elige con cuál hablar, nada se elimina", pc.state === "credits_only" && pc.partners.length === 3 && (await live(C.uid)) === "Cora,Dulce,Elsa", JSON.stringify({ s: pc.state, n: pc.partners.length }));

  /* ------------------------------------------------ D: impago con una bajada programada */
  const D = await account("d", ["Diana", "Eli", "Fani"]);
  await downgrade(D, { keepIds: [D.ids.Diana, D.ids.Eli], confirmRetire: true });
  await st("/__status", { sub: D.sub, status: "past_due" });
  w = await webhook({ id: "evt_d_failed", type: "invoice.payment_failed", data: { object: { id: "in_fake_d", object: "invoice", parent: { subscription_details: { subscription: D.sub } } } } });
  check("D: impago (invoice.payment_failed) → nada se retira ni se borra; la bajada sigue programada",
    w.status === 200 && /past_due/.test(w.body.detail ?? "") && (await live(D.uid)) === "Diana,Eli,Fani" && (await requests(D.uid)).some((x) => x.status === "confirmed"), w.body.detail);
  const pd = await pageFor(D);
  await pd.goto("/planes");
  await pd.getByTestId("current-plan").waitFor();
  const dText = await pd.locator("main").innerText();
  check("D: /planes avisa del impago («No se elimina nada de tu cuenta») y ofrece actualizar el método de pago",
    /No se elimina nada de tu cuenta/.test(dText) && (await pd.getByTestId("update-payment-method").count()) === 1, dText.slice(0, 300).replace(/\n/g, " | "));
  if (SHOTS) await pd.screenshot({ path: `${SHOTS}/f4-planes-impago-390.png` });
  await pd.context().close();
  // El cambio a Basic llega mientras sigue el impago: no se retira nada hasta que la suscripción vuelva a estar activa.
  await st("/__advance", { sub: D.sub });
  w = await subUpdated(D.sub);
  check("D: cambio efectivo durante el impago → nada se retira (waiting_payment)", /:basic:past_due;retention_waiting_payment/.test(w.body.detail ?? "") && (await live(D.uid)) === "Diana,Eli,Fani", w.body.detail);
  await st("/__status", { sub: D.sub, status: "active" });
  w = await subUpdated(D.sub);
  check("D: al pagar (activa) se aplica la retirada elegida", /retention_applied:1/.test(w.body.detail ?? "") && (await live(D.uid)) === "Diana,Eli", w.body.detail);

  /* ------------------------------------------------ F: Stripe falla al programar */
  const F = await account("f", ["Gema", "Hana", "Iris"]);
  await st("/__fail", { op: "schedule_update" });
  r = await downgrade(F, { keepIds: [F.ids.Gema, F.ids.Hana], confirmRetire: true });
  d = await r.json();
  await st("/__fail", { op: "schedule_update", on: false });
  check("F: si Stripe falla → 502 «No ha cambiado nada»; la petición se anula y no se retira nada",
    r.status === 502 && /No ha cambiado nada/.test(d.error) && (await requests(F.uid)).every((x) => x.status === "canceled") && (await live(F.uid)) === "Gema,Hana,Iris", JSON.stringify(d));
  const s2 = await (await F.api.post("/api/billing/sync")).json();
  check("F: tras el fallo no aparece ningún cambio programado al usuario", !s2.scheduled, JSON.stringify(s2.scheduled));

  /* ------------------------------------------------ G: bajada sin parejas de más (no hace falta elegir) */
  const G = await account("g", ["Julia"]);
  const pg = await pageFor(G);
  await pg.goto("/planes");
  await pg.getByTestId("plan-basic").getByRole("button").click();
  await pg.getByTestId("downgrade-sheet").waitFor();
  check("G: con 1 pareja no hay que elegir: el diálogo permite confirmar directamente", !(await pg.getByTestId("downgrade-confirm").isDisabled()) && (await pg.locator("[data-keep]").count()) === 0);
  await pg.getByTestId("downgrade-confirm").click();
  await pg.getByTestId("scheduled-change").waitFor({ timeout: 10000 });
  check("G: bajada programada sin retirada", (await requests(G.uid)).length === 0 && (await st("/__state")).schedules.some((x) => x.status === "active" && x.subscription === G.sub));
  await pg.context().close();

  await b.close();
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
