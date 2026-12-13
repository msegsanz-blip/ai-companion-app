// E2E (SIMULADO) del bloque B: cabeceras de seguridad, origen de las peticiones (CSRF), errores sin detalles internos,
// límite por IP de auth/verify y separación entre usuarios. App real + Supabase simulado + Venice simulado. Sin coste.
// Uso: node tests/e2e/http-security-e2e.js <appLog> [app] [supabase-fake] [venice-fake]
const { request } = require("playwright");
const fs = require("fs");
const crypto = require("crypto");
const APPLOG = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const VEN = process.argv[5] ?? "http://127.0.0.1:3903/api/v1";
const ORIGIN = new URL(BASE).origin;
const get = async (base, path, body) => (await fetch(base + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined)).json();
const sb = (path, body) => get(SB, path, body);
const ven = (path) => get(VEN, path);
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const venCalls = (s) => s.chat.length + s.classifier.length + s.composer.length + s.plans.length + s.edits.length + s.generates.length + s.queue.length + s.speech.length + s.transcriptions + s.ageChecks;

async function login(label) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.88.0.${label}` } });
  const email = `sec-${label}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  return { api, uid, email };
}

(async () => {
  // 1. Cabeceras de seguridad en páginas, APIs y redirecciones.
  for (const path of ["/", "/verificar-edad", "/legal/terminos", "/api/status"]) {
    const r = await fetch(BASE + path, { redirect: "manual" });
    const hd = r.headers;
    const ok = hd.get("x-frame-options") === "DENY" && /frame-ancestors 'none'/.test(hd.get("content-security-policy") ?? "") &&
      hd.get("x-content-type-options") === "nosniff" && hd.get("referrer-policy") === "strict-origin-when-cross-origin" &&
      /max-age=\d+/.test(hd.get("strict-transport-security") ?? "") && /microphone=\(self\)/.test(hd.get("permissions-policy") ?? "") &&
      /default-src 'self'/.test(hd.get("content-security-policy-report-only") ?? "");
    check(`cabeceras de seguridad en ${path}`, ok, `${r.status} xfo=${hd.get("x-frame-options")}`);
  }
  const csp = (await fetch(BASE + "/")).headers.get("content-security-policy-report-only") ?? "";
  check("CSP (solo informe) permite el Storage de Supabase para imágenes y vídeo", csp.includes(`img-src 'self' data: blob: ${new URL(SB).origin}`) && csp.includes(`media-src 'self' data: blob: ${new URL(SB).origin}`), csp.slice(0, 120));

  // 2. Origen: cada ruta que modifica datos o gasta, sin Origin, con otro origen o desde otro sitio → 403, sin llamadas a Venice.
  const A = await login(1);
  const cookie = (await A.api.storageState()).cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const routes = [
    ["POST", "/api/chat", { message: "hola" }], ["POST", "/api/chat/photo", { request: "una foto", confirmCredits: true }],
    ["POST", "/api/chat/video", { request: "sonríe", confirmCredits: true }], ["POST", "/api/chat/video/status", { job: "x" }],
    ["POST", "/api/media/unlock", { itemId: crypto.randomUUID() }], ["POST", "/api/companion", {}], ["DELETE", "/api/companion", {}],
    ["POST", "/api/companion/portrait", { name: "Ana", appearance: "Mujer de pelo largo y castaño", age: 30, identity: "woman" }],
    ["POST", "/api/billing/checkout", { product: "pack_10" }], ["POST", "/api/billing/confirm", { sessionId: "cs_test" }],
    ["POST", "/api/billing/portal", {}], ["POST", "/api/billing/sync", {}], ["PUT", "/api/partners", { id: crypto.randomUUID() }],
    ["PATCH", `/api/partners/${crypto.randomUUID()}`, {}], ["DELETE", `/api/partners/${crypto.randomUUID()}`, {}],
    ["POST", "/api/account/delete", { confirm: "ELIMINAR" }], ["POST", "/api/auth/otp", { email: "x@test.local", acceptTerms: true }],
    ["POST", "/api/auth/verify", { email: "x@test.local", code: "123456" }], ["POST", "/api/auth/logout", {}],
    ["POST", "/api/verificar-edad", { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true }],
  ];
  const s0 = await ven("/__state");
  const bill0 = await sb(`/__billing?user=${A.uid}`);
  const variants = [["sin Origin", {}], ["con otro origen", { Origin: "https://evil.example" }], ["Origin null", { Origin: "null" }], ["formulario de otro sitio (Sec-Fetch-Site: cross-site)", { "Sec-Fetch-Site": "cross-site", "Content-Type": "application/x-www-form-urlencoded" }]];
  for (const [vlabel, headers] of variants) {
    const bad = [];
    for (const [method, path, body] of routes) {
      const r = await fetch(BASE + path, { method, headers: { "Content-Type": "application/json", Cookie: cookie, ...headers }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (r.status !== 403 || j.code !== "origin") bad.push(`${method} ${path} → ${r.status}`);
    }
    check(`${routes.length} rutas mutantes ${vlabel}: 403 origin`, bad.length === 0, bad.slice(0, 4).join(", "));
  }
  const s1 = await ven("/__state");
  const bill1 = await sb(`/__billing?user=${A.uid}`);
  check("peticiones rechazadas por origen: 0 llamadas a Venice y sin reservas ni cobros", venCalls(s1) === venCalls(s0) && bill1.holds.length === bill0.holds.length && bill1.balance === bill0.balance);
  const me = await A.api.get("/api/auth/me");
  check("tras los intentos de otro origen la sesión sigue activa (logout cruzado bloqueado)", me.status() === 200 && (await me.json()).email === A.email);
  const same = await fetch(BASE + "/api/chat", { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, "Sec-Fetch-Site": "same-origin" }, body: "{}" });
  check("sin Origin pero Sec-Fetch-Site: same-origin → no se bloquea por origen", same.status !== 403 || (await same.json()).code !== "origin", String(same.status));
  const gets = await Promise.all(["/api/auth/me", "/api/partners", "/api/billing/summary"].map((p) => fetch(BASE + p, { headers: { Cookie: cookie } })));
  check("lecturas GET sin Origin siguen funcionando", gets.every((r) => r.status === 200), gets.map((r) => r.status).join("/"));
  const hook = await fetch(BASE + "/api/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  check("webhook de Stripe sin Origin: no se bloquea por origen (lo protege su firma)", hook.status !== 403, String(hook.status));
  const cron = await fetch(BASE + "/api/billing/expire-holds", { headers: { Authorization: "Bearer x" } });
  check("tarea programada (GET con secreto): sin cambios", cron.status === 401 || cron.status === 404, String(cron.status));
  const blockedLogs = fs.readFileSync(APPLOG, "utf8").split("\n").filter((l) => l.includes('"op":"origin_check"')).length;
  check("los bloqueos por origen quedan registrados (sin datos personales)", blockedLogs >= routes.length * variants.length && !fs.readFileSync(APPLOG, "utf8").includes("evil.example"), String(blockedLogs));

  // 3. Flujo legítimo completo con Origin del propio sitio (lo que envía el navegador): pareja, chat, foto, vídeo.
  const character = { name: "Lucy", appearance: "Mujer morena de pelo ondulado y ojos verdes, complexión atlética", age: 30, identity: "woman" };
  const gen = await (await A.api.post("/api/companion/portrait", { data: character })).json();
  const cj = await (await A.api.post("/api/companion", { data: { ...character, portrait: gen.image, token: gen.token, voiceId: gen.voice?.id } })).json();
  const PID = cj.partnerId;
  const chat = await A.api.post("/api/chat", { data: { partnerId: PID, message: { id: crypto.randomUUID(), content: "hola, ¿qué tal?" } } });
  await sb(`/__credits?user=${A.uid}&n=30`);
  const photo = await A.api.post("/api/chat/photo", { data: { partnerId: PID, request: "una foto en la cocina", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: true } });
  const pj = await photo.json();
  const photoMsg = pj.messages?.find((m) => m.kind === "image");
  const video = await A.api.post("/api/chat/video", { data: { partnerId: PID, request: "sonríe y saluda", fromChat: true, idempotencyKey: crypto.randomUUID(), confirmCredits: true } });
  const vj = await video.json();
  const job = vj.messages?.find((m) => m.kind === "video")?.job;
  check("flujo legítimo del mismo sitio: pareja, chat, foto y vídeo funcionan", !!PID && chat.status() === 200 && photo.status() === 200 && !!photoMsg?.mediaUrl && video.status() === 200 && !!job, `${chat.status()}/${photo.status()}/${video.status()} pid=${!!PID} media=${photoMsg?.mediaPath ?? JSON.stringify(photoMsg ?? pj).slice(0, 160)} job=${!!job} ${video.status() !== 200 ? JSON.stringify(vj).slice(0, 120) : ""}`);

  // 4. Separación entre usuarios: B no puede usar nada de A.
  const B = await login(2);
  const bChat = await B.api.post("/api/chat", { data: { partnerId: PID, message: { id: crypto.randomUUID(), content: "hola" } } });
  const bPatch = await B.api.patch(`/api/partners/${PID}`, { data: { name: "Robada" } });
  const bDel = await B.api.delete(`/api/partners/${PID}`, { data: { confirmName: "Lucy" } });
  const bMedia = await B.api.get(photoMsg.mediaUrl, { maxRedirects: 0 });
  const bStatus = await B.api.post("/api/chat/video/status", { data: { job } });
  const bVideo = await B.api.post("/api/chat/video", { data: { partnerId: PID, request: "sonríe", fromChat: true, idempotencyKey: crypto.randomUUID(), confirmCredits: true } });
  const denied = [bChat, bPatch, bDel, bMedia, bStatus, bVideo].map((r) => r.status());
  check("usuario B con la pareja, archivos y vídeo de A: todo 403/404", denied.every((s) => s === 403 || s === 404), denied.join("/"));
  const still = await A.api.get("/api/partners");
  const pl = await still.json();
  check("la pareja de A sigue intacta tras los intentos de B", pl.partners?.some((p) => p.id === PID && p.name === "Lucy"));

  // 5. Errores internos: sin texto de Postgres ni detalles; con referencia para soporte.
  await sb("/__fail?op=table:messages");
  await sb("/__fail?op=table:conversations");
  await sb("/__fail?op=table:characters");
  const errs = [];
  for (const [m, p, body] of [["POST", "/api/chat", { partnerId: PID, message: { id: crypto.randomUUID(), content: "hola" } }], ["GET", "/api/companion"], ["POST", "/api/chat/photo", { partnerId: PID, request: "una foto", idempotencyKey: crypto.randomUUID(), confirmCredits: true }]]) {
    const r = m === "GET" ? await A.api.get(p) : await A.api.post(p, { data: body });
    errs.push({ p, status: r.status(), text: await r.text() });
  }
  for (const op of ["table:messages", "table:conversations", "table:characters"]) await sb(`/__fail?op=${op}&on=0`);
  const e500 = errs.filter((e) => e.status >= 500);
  check("errores de base de datos: respuesta sin texto interno (relation, secreto, pg)", e500.length > 0 && errs.every((e) => !/relation|_secreto|pg internal|42P01|does not exist/i.test(e.text)), errs.map((e) => `${e.p}:${e.status}`).join(" "));
  check("errores 500: mensaje genérico, referencia aparte (código de soporte), detalle solo en el registro", e500.every((e) => { const j = JSON.parse(e.text); return /^[0-9a-f]{8}$/.test(j.ref) && !j.error.includes(j.ref) && !/Error \d{3}/.test(j.error); }) && fs.readFileSync(APPLOG, "utf8").includes("_secreto"), e500.map((e) => e.text.slice(0, 80)).join(" | "));

  // 6. Límite por IP de auth/verify (30 cada 15 min), con correos distintos para no tocar el límite por correo.
  const ipApi = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": "10.99.0.7" } });
  await ipApi.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  const statuses = [];
  for (let i = 0; i < 32; i++) statuses.push((await ipApi.post("/api/auth/verify", { data: { email: `ip${i}-${Date.now()}@test.local`, code: "000000", acceptTerms: true } })).status());
  check("auth/verify: 30 intentos por IP y después 429", statuses.slice(0, 30).every((s) => s === 400) && statuses.slice(30).every((s) => s === 429), statuses.slice(28).join(","));
  const other = await A.api.post("/api/auth/verify", { data: { email: `otra-${Date.now()}@test.local`, code: "000000", acceptTerms: true } });
  check("el límite es por IP: otra IP no queda bloqueada", other.status() === 400, String(other.status()));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log("FAIL excepción:", String(e.message).split("\n")[0]); process.exit(1); });
