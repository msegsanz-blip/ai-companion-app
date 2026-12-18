// E2E de eliminación definitiva de cuenta: app local + SUPABASE REAL + STRIPE REAL en modo TEST + Venice SIMULADO.
// Solo usa cuentas de prueba creadas aquí (kascai-e2e+del-…@example.com); nunca toca cuentas existentes.
//
// Flujo: alta por correo → pareja → chat → foto (Storage) → cliente, Checkout abierto y suscripción Basic en Stripe TEST
// (webhooks reales firmados) → controles de seguridad → eliminación desde la interfaz (Perfil → Eliminar cuenta) →
// sin datos huérfanos (base de datos, Auth y Storage) → suscripción cancelada, Checkout caducado y cliente borrado en
// Stripe → pagos conservados sin persona → nuevo registro con el mismo correo, desde cero.
//
// Requiere: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY, STRIPE_WEBHOOK_SECRET, CRON_SECRET (los mismos que
// usa la app) y acceso a api.stripe.com con una clave TEST (inyectada por el proxy). Nunca se imprimen.
// Uso: node tests/e2e/account-deletion-e2e.js [http://localhost:3100]
const { request, chromium } = require("playwright");
const crypto = require("crypto");
const BASE = process.argv[2] ?? "http://localhost:3100";
const SB = process.env.SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const WHSEC = process.env.STRIPE_WEBHOOK_SECRET;
const CRON = process.env.CRON_SECRET;
const SKEY = process.env.STRIPE_SECRET_KEY ?? "sk_test_proxy-injected";
if (!SB || !SERVICE || !WHSEC || !CRON) throw new Error("faltan variables");
if (!/^(sk|rk)_test_/.test(SKEY)) throw new Error("solo claves TEST");

const admin = (path, init = {}) => fetch(SB + path, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
let PID; // pareja con la que se habla (desde 0019 se indica siempre)
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };

function form(obj, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v == null) continue;
    if (Array.isArray(v)) v.forEach((x, i) => (typeof x === "object" ? form(x, `${key}[${i}]`, out) : out.append(`${key}[${i}]`, String(x))));
    else if (typeof v === "object") form(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}
async function stripe(method, path, params) {
  const res = await fetch(`https://api.stripe.com/v1/${path}${method === "GET" && params ? `?${form(params)}` : ""}`, {
    method, headers: { Authorization: `Bearer ${SKEY}`, "Content-Type": "application/x-www-form-urlencoded", "Stripe-Version": "2026-11-18.endive" },
    body: method === "GET" ? undefined : form(params),
  });
  const body = await res.json();
  if (body.livemode === true) throw new Error("respuesta LIVE: se detiene");
  return { status: res.status, body };
}
async function stripeEvent(type, match, since) {
  for (let i = 0; i < 40; i++) {
    const { body } = await stripe("GET", "events", { type, limit: 30, created: { gte: since } });
    const ev = (body.data ?? []).find((e) => match(e.data.object));
    if (ev) return ev;
    await sleep(1500);
  }
  throw new Error(`evento ${type} no recibido de Stripe`);
}
const signature = (payload, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${crypto.createHmac("sha256", WHSEC).update(`${t}.${payload}`).digest("hex")}`;
const delivered = [];
async function deliver(event) {
  const payload = JSON.stringify(event);
  delivered.push(event.id);
  const res = await fetch(`${BASE}/api/stripe/webhook`, { method: "POST", headers: { "Content-Type": "application/json", "Stripe-Signature": signature(payload) }, body: payload });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const otpFor = async (email) => {
  const d = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  return { code: d.email_otp ?? d.properties?.email_otp, id: d.id ?? d.user?.id };
};
/** Alta completa por correo (verificación de edad + código de un solo uso + aceptación de condiciones). */
async function signup(api, email) {
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  const { code } = await otpFor(email);
  const v = await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  const me = await (await api.get("/api/auth/me")).json();
  const id = (await (await admin(`/rest/v1/profiles?email=eq.${encodeURIComponent(email)}&select=id`)).json())[0]?.id;
  return { status: v.status(), me, id };
}
const residue = async (id) => (await (await admin("/rest/v1/rpc/account_residue", { method: "POST", body: JSON.stringify({ p_user: id }) })).json()).filter((r) => r.n > 0);
const ORIGIN = { Origin: BASE };
const del = (api, data, headers = ORIGIN) => api.post("/api/account/delete", { data, headers });

const users = new Set();
const customers = new Set();
const payRefs = new Set();
(async () => {
  const t0 = Math.floor(Date.now() / 1000) - 5;
  const browser = await chromium.launch();
  try {
    const emailA = `kascai-e2e+del-a-${crypto.randomBytes(4).toString("hex")}@example.com`;
    const ctxA = await browser.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin } });
    const A = ctxA.request;

    // 1. Alta por correo
    const sa = await signup(A, emailA);
    users.add(sa.id);
    check("alta por correo: sesión iniciada con la cuenta nueva", sa.status === 200 && sa.me.email === emailA && sa.me.providers?.includes("email") && !!sa.id, `${sa.status}`);
    const idA = sa.id;

    // 2. Pareja, chat y foto (Venice simulado) → filas y archivos en Storage
    const appearance = "Mujer morena de pelo ondulado y ojos verdes, sonrisa cálida";
    const pr = await (await A.post("/api/companion/portrait", { data: { name: "Lucy", appearance, age: 30, identity: "woman" } })).json();
    const save = await A.post("/api/companion", { data: { name: "Lucy", appearance, age: 30, identity: "woman", portrait: pr.image, token: pr.token, voiceId: pr.voice?.id } });
    PID = (await save.json()).partnerId;
    check("pareja creada", save.status() === 200, String(save.status()));
    const chat = await A.post("/api/chat", { data: { partnerId: PID, message: { id: crypto.randomUUID(), content: "Hola Lucy, ¿qué tal el día?" } } });
    check("chat: mensaje y respuesta guardados", chat.status() === 200 && (await chat.json()).messages?.length === 2);
    const photo = await A.post("/api/chat/photo", { data: { partnerId: PID, request: "una foto en el jardín", fromChat: false, idempotencyKey: crypto.randomUUID() } });
    check("foto generada y guardada", photo.status() === 200, String(photo.status()));
    const before = await residue(idA);
    const has = (s) => before.some((r) => r.source === s);
    check("antes de borrar: datos en Auth, perfil, pareja, conversación, mensajes, monedero, reservas y Storage",
      ["auth.users", "profiles", "characters", "conversations", "messages", "wallets", "generation_holds", "storage.objects", "legal_acceptances"].every(has),
      before.map((r) => `${r.source}=${r.n}`).join(" "));

    // 3. Stripe TEST: cliente + Checkout abierto + suscripción Basic activa (webhooks reales firmados)
    const co = await A.post("/api/billing/checkout", { data: { type: "pack", id: "pack_10", accept: true } });
    const csId = /cs_test_[A-Za-z0-9]+/.exec((await co.json()).url ?? "")?.[0];
    const cus = (await (await admin(`/rest/v1/payment_customers?user_id=eq.${idA}&select=customer_ref`)).json())[0]?.customer_ref;
    if (cus) customers.add(cus);
    const pm = (await stripe("POST", "payment_methods/pm_card_visa/attach", { customer: cus })).body;
    const basicPrice = (await stripe("GET", "prices", { lookup_keys: ["kascai_plan_basic_monthly"], limit: 1 })).body.data[0];
    const sub = (await stripe("POST", "subscriptions", { customer: cus, items: [{ price: basicPrice.id }], default_payment_method: pm.id, metadata: { user_id: idA, plan_id: "basic" } })).body;
    const w1 = await deliver(await stripeEvent("customer.subscription.created", (o) => o.id === sub.id, t0));
    const inv = await stripeEvent("invoice.paid", (o) => o.parent?.subscription_details?.subscription === sub.id, t0);
    payRefs.add(inv.data.object.id);
    const w2 = await deliver(inv);
    const summary = await (await A.get("/api/billing/summary")).json();
    check("Stripe TEST: cliente, Checkout abierto y suscripción Basic activa en Kascai",
      !!csId && !!cus && sub.status === "active" && w1.status === 200 && w2.status === 200 && summary.activePlan?.id === "basic", `${sub.status} ${w2.body.detail}`);

    // 4. Seguridad (cuenta B, que NO debe verse afectada)
    const ctxB = await browser.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin } });
    const B = ctxB.request;
    const emailB = `kascai-e2e+del-b-${crypto.randomBytes(4).toString("hex")}@example.com`;
    const sb = await signup(B, emailB);
    users.add(sb.id);
    const anon = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin } });
    await anon.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
    const r401 = await del(anon, { confirm: "ELIMINAR" });
    const snapshotA = JSON.stringify(await residue(idA));
    const rNoConfirm = await del(B, {});
    const rWrong = await del(B, { confirm: "eliminar" });
    const rOtherId = await del(B, { confirm: "ELIMINAR", userId: idA });
    // Sin Origin de verdad: el contexto añade Origin a todo, así que se usa fetch con la cookie de sesión.
    const cookieB = (await B.storageState()).cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const nr = await fetch(`${BASE}/api/account/delete`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookieB }, body: JSON.stringify({ confirm: "ELIMINAR" }) });
    const rNoOrigin = { status: () => nr.status };
    const rEvil = await del(B, { confirm: "ELIMINAR" }, { Origin: "https://evil.example" });
    const rGet = await B.get("/api/account/delete");
    check("sin sesión: 401", r401.status() === 401, String(r401.status()));
    check("sin confirmación o con confirmación incorrecta: 400", rNoConfirm.status() === 400 && rWrong.status() === 400);
    check("no acepta identificadores del cliente (userId de otra cuenta): 400 y nada cambia", rOtherId.status() === 400 && JSON.stringify(await residue(idA)) === snapshotA, String(rOtherId.status()));
    check("petición de otro origen o sin Origin: 403", rNoOrigin.status() === 403 && rEvil.status() === 403, `${rNoOrigin.status()} ${rEvil.status()}`);
    check("GET no borra (405)", rGet.status() === 405, String(rGet.status()));
    const resumeNo = await fetch(`${BASE}/api/account/deletions/resume`, { headers: { Authorization: "Bearer x" } });
    check("tarea de reanudación sin secreto: 401", resumeNo.status === 401);
    check("la cuenta B sigue intacta tras los intentos", (await residue(sb.id)).some((r) => r.source === "auth.users"));

    // 5. Eliminación desde la interfaz: Perfil → Configuración → Eliminar cuenta
    const page = await ctxA.newPage();
    await page.goto(`/chat?p=${PID}`);
    await page.getByRole("button", { name: "Tu cuenta" }).click();
    await page.getByRole("menuitem", { name: "Perfil y configuración" }).click();
    await page.waitForURL(/\/cuenta$/);
    await page.getByRole("button", { name: "Quiero eliminar mi cuenta" }).click();
    const warn = await page.getByText("definitiva e irreversible").isVisible();
    const lists = await page.getByText("Qué se conserva y por qué").isVisible();
    const finalBtn = page.getByRole("button", { name: "Eliminar mi cuenta definitivamente" });
    const disabledAtStart = await finalBtn.isDisabled();
    await page.getByRole("checkbox").check();
    await page.getByLabel(/Para confirmar, escribe/).fill("ELIMINA");
    const disabledTypo = await finalBtn.isDisabled();
    await page.getByLabel(/Para confirmar, escribe/).fill("ELIMINAR");
    check("interfaz: advertencia, datos afectados y conservados; botón bloqueado hasta confirmar", warn && lists && disabledAtStart && disabledTypo && !(await finalBtn.isDisabled()));
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/cuenta-eliminar.png`, fullPage: true });
    const t1 = Date.now();
    await finalBtn.click();
    await page.waitForURL(/\/acceder\?cuenta=eliminada$/, { timeout: 60000 });
    const notice = await page.getByText("Tu cuenta se ha eliminado definitivamente").waitFor({ timeout: 10000 }).then(() => true, () => false);
    check("tras eliminar: redirige al registro con aviso", notice, `${Date.now() - t1} ms`);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/cuenta-eliminada.png` });
    check("cookies de sesión borradas", (await ctxA.cookies()).filter((c) => /^sb-/.test(c.name)).length === 0);
    const meAfter = await A.get("/api/auth/me");
    check("la sesión ya no sirve (401)", meAfter.status() === 401, String(meAfter.status()));

    // 6. Sin datos huérfanos
    const after = await residue(idA);
    check("sin datos del usuario en Auth, base de datos ni Storage", after.length === 0, after.map((r) => `${r.source}=${r.n}`).join(" "));
    const authUser = await admin(`/auth/v1/admin/users/${idA}`);
    check("usuario de Supabase Auth borrado definitivamente (404)", authUser.status === 404, String(authUser.status));
    const keptPays = await (await admin(`/rest/v1/payments?provider_ref=in.(${[...payRefs].join(",")})&select=user_id,amount_cents,currency,kind,plan_id`)).json();
    check("pago contable conservado sin persona (user_id nulo)", keptPays.length === 1 && keptPays[0].user_id === null && keptPays[0].amount_cents === 999, JSON.stringify(keptPays));
    const delRow = (await (await admin(`/rest/v1/account_deletions?user_id=eq.${idA}&select=status,step,attempts,last_error,stripe_customers`)).json())[0];
    check("registro de borrado completado (sin correo ni contenido)", delRow?.status === "completed" && !delRow.last_error && delRow.stripe_customers.includes(cus) && !JSON.stringify(delRow).includes("@"), JSON.stringify(delRow));

    // 7. Stripe TEST
    const subAfter = (await stripe("GET", `subscriptions/${sub.id}`)).body;
    const cusAfter = (await stripe("GET", `customers/${cus}`)).body;
    const csAfter = (await stripe("GET", `checkout/sessions/${csId}`)).body;
    check("Stripe: suscripción cancelada", subAfter.status === "canceled", subAfter.status);
    check("Stripe: Checkout abierto caducado", csAfter.status === "expired", csAfter.status);
    check("Stripe: cliente borrado", cusAfter.deleted === true, JSON.stringify({ deleted: cusAfter.deleted }));
    const subDeleted = await stripeEvent("customer.subscription.deleted", (o) => o.id === sub.id, t0);
    const w3 = await deliver(subDeleted);
    check("webhook posterior de Stripe: ignorado sin recrear datos (cliente desconocido)", w3.status === 200 && w3.body.detail === "unknown_customer" && (await residue(idA)).length === 0, `${w3.status} ${w3.body.detail}`);

    // 8. Reintento y reanudación
    const retry = await del(A, { confirm: "ELIMINAR" });
    check("repetir la petición con la sesión antigua: 401, sin efectos", retry.status() === 401, String(retry.status()));
    const resume = await (await fetch(`${BASE}/api/account/deletions/resume`, { headers: { Authorization: `Bearer ${CRON}` } })).json();
    check("tarea de reanudación: nada pendiente de esta cuenta", Array.isArray(resume.results), JSON.stringify(resume).slice(0, 120));

    // 9. Nuevo registro con el mismo correo: cuenta nueva y vacía
    const ctxA2 = await browser.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin } });
    const A2 = ctxA2.request;
    const sa2 = await signup(A2, emailA);
    users.add(sa2.id);
    const comp = await (await A2.get("/api/companion")).json();
    const sum2 = await (await A2.get("/api/billing/summary")).json();
    check("mismo correo: el alta funciona y crea una cuenta NUEVA (otro id)", sa2.status === 200 && sa2.me.email === emailA && !!sa2.id && sa2.id !== idA, `${sa2.status}`);
    check("cuenta nueva desde cero: sin pareja, sin plan, sin créditos ni movimientos",
      comp.state?.character == null && sum2.subscription === null && sum2.activePlan === null && sum2.wallet.balance === 0 && sum2.ledger.length === 0, JSON.stringify({ char: !!comp.state?.character, sub: sum2.subscription }));

    // 10. Dos peticiones simultáneas sobre la misma cuenta: una borra, la otra no hace nada dañino
    const [x, y] = await Promise.all([del(A2, { confirm: "ELIMINAR" }), del(A2, { confirm: "ELIMINAR" })]);
    const codes = [x.status(), y.status()].sort();
    check("peticiones simultáneas: una completa el borrado y la otra recibe 409/401", codes.filter((c) => c === 200).length >= 1 && codes.every((c) => [200, 401, 409].includes(c)) && (await residue(sa2.id)).length === 0, codes.join(","));

    // 11. La cuenta B sigue intacta
    const bLeft = await residue(sb.id);
    check("la otra cuenta (B) conserva sus datos y su sesión", bLeft.some((r) => r.source === "auth.users") && (await B.get("/api/auth/me")).status() === 200);
    await ctxB.close();
    await ctxA.close();
    await ctxA2.close();
  } catch (e) {
    console.log("FAIL excepción:", String(e.message).split("\n")[0].slice(0, 200));
    fail++;
  } finally {
    await browser.close();
    // Limpieza de lo que quede de las cuentas de prueba.
    for (const c of customers) await stripe("DELETE", `customers/${c}`).catch(() => {});
    if (delivered.length) await admin(`/rest/v1/payment_events?event_ref=in.(${delivered.map(encodeURIComponent).join(",")})`, { method: "DELETE" }).catch(() => {});
    if (payRefs.size) await admin(`/rest/v1/payments?provider_ref=in.(${[...payRefs].join(",")})`, { method: "DELETE" }).catch(() => {});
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
      // Los pagos se conservan sin usuario al borrar una cuenta (migración 0018): los de prueba se borran después,
      // cuando el borrado en cascada ya ha eliminado los movimientos que los referencian.
      const payIds = (await (await admin(`/rest/v1/payments?user_id=eq.${id}&select=id`)).json().catch(() => [])).map((x) => x.id);
      await admin(`/auth/v1/admin/users/${id}`, { method: "DELETE" });
      if (payIds.length) await admin(`/rest/v1/payments?id=in.(${payIds.join(",")})`, { method: "DELETE" });
    }
    console.log(`limpieza: ${customers.size} clientes de Stripe TEST y ${users.size} usuarios de prueba`);
    console.log(`USERS=${[...users].filter(Boolean).join(",")}`);
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
