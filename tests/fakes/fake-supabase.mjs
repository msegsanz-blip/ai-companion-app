// Supabase SIMULADO para pruebas de acceso sin credenciales reales (Auth + REST mínimos).
// Reproduce el comportamiento documentado de Supabase Auth: OTP de 6 dígitos (mismo resultado para cuentas nuevas y
// existentes), error otp_expired para códigos incorrectos o caducados, límite de reenvío (429), OAuth con PKCE
// (verifica sha256(verifier) == challenge) y vinculación automática de identidades con el mismo correo verificado.
// NO sustituye a la validación contra un proyecto Supabase real.
// Uso: node tests/fakes/fake-supabase.mjs <puerto>
import http from "node:http";
import crypto from "node:crypto";

const PORT = Number(process.argv[2] ?? 3904);
const RESEND_MS = Number(process.env.FAKE_OTP_RESEND_MS ?? 2000);
const S = { users: new Map(), codes: new Map(), sessions: new Map(), pkce: new Map(), partners: new Set(), calls: [], uploads: [], googleEmail: "google.user@test.local" };
const b64u = (b) => Buffer.from(b).toString("base64url");

function userFor(email, provider) {
  let u = S.users.get(email);
  if (!u) {
    u = { id: crypto.randomUUID(), email, providers: [provider], created_at: new Date().toISOString() };
    S.users.set(email, u);
  } else if (!u.providers.includes(provider)) u.providers.push(provider); // vinculación automática (correo verificado)
  return u;
}
function session(u) {
  const now = Math.floor(Date.now() / 1000);
  const access = [b64u(JSON.stringify({ alg: "HS256", typ: "JWT" })), b64u(JSON.stringify({ sub: u.id, email: u.email, role: "authenticated", aud: "authenticated", iat: now, exp: now + 3600, session_id: crypto.randomUUID() })), b64u("sig")].join(".");
  const refresh = crypto.randomUUID();
  S.sessions.set(access, u.id);
  S.sessions.set(`r:${refresh}`, u.id);
  const user = { id: u.id, aud: "authenticated", role: "authenticated", email: u.email, email_confirmed_at: u.created_at, app_metadata: { provider: u.providers[0], providers: u.providers }, user_metadata: {}, identities: [], created_at: u.created_at };
  return { access_token: access, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: refresh, user };
}
const userFromAuth = (req) => {
  const t = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  const id = S.sessions.get(t);
  return [...S.users.values()].find((u) => u.id === id) ?? null;
};
const json = (res, status, body, headers = {}) => { res.writeHead(status, { "Content-Type": "application/json", ...headers }); res.end(body === undefined ? "" : JSON.stringify(body)); };
const authError = (res, status, code, msg) => json(res, status, { code: status, error_code: code, msg });

/* ----------------------------------------------- Tablas, Storage y negocio (simulados) */
const T = { characters: [], conversations: [], messages: [], media_items: [], media_provenance: [], content_offers: [] };
const FAIL = new Set(); // fallos simulados: provenance_insert | provenance_rpc | download
const OBJ = new Map(); // "bucket/path" -> { bytes, mime }
// Como Supabase Storage: Content-Length y peticiones parciales (Range), que el navegador necesita para reproducir un MP4
// con el índice («moov») al final, como los de Venice.
function sendObject(req, res, o) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  const size = o.bytes.length;
  if (!m || (!m[1] && !m[2])) { res.writeHead(200, { "Content-Type": o.mime, "Content-Length": size, "Accept-Ranges": "bytes" }); return res.end(o.bytes); }
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start >= size || start > end) { res.writeHead(416, { "Content-Range": `bytes */${size}` }); return res.end(); }
  res.writeHead(206, { "Content-Type": o.mime, "Content-Length": end - start + 1, "Content-Range": `bytes ${start}-${end}/${size}`, "Accept-Ranges": "bytes" });
  return res.end(o.bytes.subarray(start, end + 1));
}
const B = new Map(); // usuario -> { visible, blurred, balance, reserved, holds: Map }
const bill = (id) => { if (!B.has(id)) B.set(id, { visible: 0, blurred: 0, balance: 0, reserved: 0, holds: new Map(), audioPlan: 0, voiceAuto: false, chatLimit: false, chatCount: 0, chatRefunds: 0, voiceReserves: 0, plan: null }); return B.get(id); };
// Catálogo comercial con los valores de las migraciones 0008/0019 (sin inventar precios): planes, packs, tarifas y ajustes.
const CATALOG = {
  plans: [
    { id: "basic", name: "Basic", price_cents: 999, currency: "EUR", monthly_photos: 30, monthly_audio: 10, monthly_videos: 1, max_partners: 2, monthly_chat_seconds: 72000, active: true },
    { id: "premium", name: "Premium", price_cents: 1999, currency: "EUR", monthly_photos: 60, monthly_audio: 30, monthly_videos: 5, max_partners: 3, monthly_chat_seconds: 180000, active: true },
  ],
  credit_packs: [
    { id: "pack_10", price_cents: 1000, currency: "EUR", credits: 50, active: true, sort: 1 },
    { id: "pack_20", price_cents: 2000, currency: "EUR", credits: 110, active: true, sort: 2 },
    { id: "pack_50", price_cents: 5000, currency: "EUR", credits: 300, active: true, sort: 3 },
  ],
  content_prices: [
    { kind: "photo", credits: 1, active: true }, { kind: "audio", credits: 1, active: true }, { kind: "chat_hour", credits: 2, active: true },
    { kind: "video_5s", credits: 5, active: true }, { kind: "video_10s", credits: 10, active: false }, { kind: "video_15s", credits: 15, active: false },
  ],
  app_settings: [
    { key: "trial.visible_photos", value: 1 }, { key: "trial.blurred_photos", value: 3 }, { key: "trial.chat_messages", value: 50 },
    { key: "partners.trial_max", value: 1 }, { key: "portrait.max_generations", value: 5 }, { key: "trial.chat_seconds", value: 1800 },
    { key: "partners.credits_only_max", value: 1 },
  ],
};
/* ---- 0025: situación de la cuenta, tiempo de conversación, registro de consumo y selección de parejas (emulación;
 * la lógica real y su concurrencia están probadas en PostgreSQL: tests/db/plans-quotas.test.sql). */
const setting = (k) => CATALOG.app_settings.find((x) => x.key === k)?.value;
const planOf = (b) => CATALOG.plans.find((x) => x.id === b.plan) ?? null;
/**
 * 0030 (emulación mínima; la lógica real se prueba en PostgreSQL: tests/db/locked-offers.test.sql): prueba visible →
 * plan → créditos SOLO con confirmación expresa. Sin fotos difuminadas ni permisos automáticos.
 */
function reserveExplicit(b, kind, key, confirm, message = null) {
  const prev = b.holds.get(key);
  if (prev) {
    const outcome = prev.kind !== kind ? "key_conflict" : prev.status === "reserved" ? "in_progress" : prev.status === "captured" ? "completed" : "released";
    return { outcome, hold_id: prev.id, source: prev.source, credits: prev.credits, locked: false };
  }
  if (FAIL.has("reserve")) throw new Error("db down");
  const price = CATALOG.content_prices.find((x) => x.kind === kind && x.active)?.credits;
  if (!price) return { outcome: "unavailable", hold_id: null, source: null, credits: 0, locked: false };
  const counter = kind.startsWith("video") ? "video" : kind;
  const pl = planOf(b);
  const mk = (source, credits) => { const h = { id: crypto.randomUUID(), key, kind, counter, source, credits, status: "reserved", pending_message_id: message }; b.holds.set(key, h); return h; };
  b.used ??= {};
  const units = counter === "video" ? price / 5 : 1;
  const allowance = pl ? (counter === "photo" ? pl.monthly_photos : counter === "video" ? pl.monthly_videos : pl.monthly_audio) : 0;
  let h;
  if (kind === "photo" && !pl && b.visible < 1) { b.visible++; h = mk("trial_visible", 0); }
  else if (kind === "audio" && b.audioPlan > 0) { b.audioPlan--; h = mk("plan", 0); h.counter = null; }
  else if (pl && !(kind === "audio" && b.audioPlanSet === true) && (b.used[counter] ?? 0) + units <= allowance) { b.used[counter] = (b.used[counter] ?? 0) + units; h = mk("plan", 0); }
  else if (b.balance - b.reserved >= price) {
    if (!confirm) return { outcome: "confirmation_required", hold_id: null, source: "credits", credits: price, locked: false };
    b.reserved += price; h = mk("credits", price);
  } else return { outcome: "insufficient_credits", hold_id: null, source: null, credits: price, locked: false };
  return { outcome: "reserved", hold_id: h.id, source: h.source, credits: h.credits, locked: false };
}
function entitlement(user) {
  const b = bill(user);
  const pl = planOf(b);
  if (pl) return { state: "plan", plan: pl, allowance: S.partnerLimit?.[user] ?? pl.max_partners, createMax: pl.max_partners };
  if (!b.trialClosed) { const a = S.partnerLimit?.[user] ?? setting("partners.trial_max"); return { state: "trial", plan: null, allowance: a, createMax: a }; }
  return { state: "credits_only", plan: null, allowance: setting("partners.credits_only_max"), createMax: 0 };
}
const timeOf = (b) => (b.time ??= { trialUsed: 0, planUsed: 0, extra: 0, last: null, busy: null, ticks: 0 });
function timeStatus(user) {
  const b = bill(user);
  const e = entitlement(user);
  const t = timeOf(b);
  const tot = e.state === "plan" ? e.plan.monthly_chat_seconds : e.state === "trial" ? setting("trial.chat_seconds") : 0;
  const used = Math.min(e.state === "plan" ? t.planUsed : e.state === "trial" ? t.trialUsed : 0, tot);
  const rem = Math.max(tot - used, 0);
  return { state: e.state, plan_id: e.plan?.id ?? null, period_end: e.plan ? new Date(Date.now() + 29 * 86400000).toISOString() : null,
    included_total: tot, included_used: used, included_remaining: rem, extra_remaining: t.extra, total_remaining: rem + t.extra };
}
function timeTick(user, event) {
  const b = bill(user);
  const t = timeOf(b);
  t.ticks++;
  const now = Date.now();
  let eff = now;
  if (t.busy !== null) {
    if (t.busy < now - 120000) { t.busy = null; t.last = now; }
    else eff = event === "message" ? Math.min(now, t.busy + 15000) : Math.min(now, t.busy);
  }
  const win = event === "heartbeat" ? 20 : 60;
  const gap = t.last === null ? 0 : (eff - t.last) / 1000;
  const add = gap > 0 && gap <= win ? Math.floor(gap) : 0;
  const st = timeStatus(user);
  t.last = Math.max(t.last ?? eff, eff);
  if (st.total_remaining <= 0) return { outcome: "exhausted", counted: 0, included_remaining: 0, extra_remaining: 0 };
  const fromIncl = Math.min(add, st.included_remaining);
  const fromExtra = Math.min(add - fromIncl, st.extra_remaining);
  if (st.state === "plan") t.planUsed += fromIncl; else t.trialUsed += fromIncl;
  t.extra -= fromExtra;
  return { outcome: add > 0 ? "counted" : "idle", counted: fromIncl + fromExtra, included_remaining: st.included_remaining - fromIncl, extra_remaining: st.extra_remaining - fromExtra };
}
const EVENTS = []; // usage_events
/** Parejas no retiradas (0025: deleted_at marca una pareja retirada en una bajada, recuperable durante 7 días). */
const liveOf = (user) => T.characters.filter((c) => c.user_id === user && !c.deleted_at);
function partnersSelected(user) {
  const mine = liveOf(user);
  const lim = entitlement(user).allowance;
  // Semilla de pruebas anteriores: parejas sembradas con active=false equivalen a una selección de las demás.
  const sel = (S.selection ??= {})[user] ?? (mine.some((c) => c.active === false) ? mine.filter((c) => c.active !== false).map((c) => c.id) : []);
  const valid = sel.filter((id) => mine.some((c) => c.id === id));
  return valid.length === 0 || valid.length > lim ? [] : valid;
}
function partnerInteractive(user, id) {
  const mine = liveOf(user);
  if (!mine.some((c) => c.id === id)) return "not_found";
  if (mine.length <= entitlement(user).allowance) return "active";
  const sel = partnersSelected(user);
  return sel.length === 0 ? "selection_required" : sel.includes(id) ? "active" : "not_selected";
}

const TRIAL_CHAT = () => CATALOG.app_settings.find((x) => x.key === "trial.chat_messages").value;
const ownerOf = (row) => row.user_id ?? T.conversations.find((c) => c.id === row.conversation_id)?.user_id;
function filterRows(rows, url) {
  let out = rows;
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
    if (v.startsWith("eq.")) out = out.filter((r) => String(r[k]) === v.slice(3));
    else if (v === "is.null") out = out.filter((r) => r[k] == null);
    else if (v === "not.is.null") out = out.filter((r) => r[k] != null);
    else if (v.startsWith("in.(")) { const set = v.slice(4, -1).split(",").map((x) => x.replace(/"/g, "")); out = out.filter((r) => set.includes(String(r[k]))); }
    // Comparaciones (fechas ISO y números) como PostgREST: gt. gte. lt. lte. neq.
    else { const m = v.match(/^(gt|gte|lt|lte|neq)\.(.*)$/); if (m) { const cmp = (a) => (typeof a === "number" ? a - Number(m[2]) : String(a ?? "").localeCompare(m[2])); out = out.filter((r) => ({ gt: cmp(r[k]) > 0, gte: cmp(r[k]) >= 0, lt: cmp(r[k]) < 0, lte: cmp(r[k]) <= 0, neq: String(r[k]) !== m[2] })[m[1]]); } }
  }
  const order = url.searchParams.get("order");
  if (order) { const [col, dir] = order.split("."); out = [...out].sort((a, b) => (typeof a[col] === "number" && typeof b[col] === "number" ? a[col] - b[col] : String(a[col] ?? "").localeCompare(String(b[col] ?? ""))) * (dir === "desc" ? -1 : 1)); }
  const limit = Number(url.searchParams.get("limit"));
  return limit ? out.slice(0, limit) : out;
}
const wantsObject = (req) => (req.headers.accept ?? "").includes("vnd.pgrst.object");
async function extended(req, res, url, p, raw, body, u, admin) {
  const uid = u?.id;
  const retiredIds = new Set(T.characters.filter((c) => c.deleted_at).map((c) => c.id));
  const visible = (rows) => (admin ? rows : rows.filter((r) => ownerOf(r) === uid && !retiredIds.has(r.character_id ?? (r.user_id && r.name ? r.id : null))));
  // Controles de la prueba
  // Límite de parejas activas del plan para un usuario (por defecto 1); el máximo por cuenta es 3 (como 0019).
  if (p === "/__partnerlimit") { (S.partnerLimit ??= {})[url.searchParams.get("user")] = Number(url.searchParams.get("limit")); return json(res, 200, S.partnerLimit); }
  if (p === "/__seed") {
    const user = body.user ?? url.searchParams.get("user");
    const portrait = Buffer.from(body.portrait ?? "", "base64");
    const cid = crypto.randomUUID();
    T.characters.push({ id: cid, user_id: user, name: body.name ?? "Lucy", appearance: body.appearance ?? "Mujer morena de pelo ondulado y ojos verdes", age: body.age ?? 30, ...(body.identity ? { identity: body.identity } : {}), portrait_path: `${user}/${cid}/portrait.webp`, voice_id: "f-calida", active: body.active !== false, last_used_at: new Date().toISOString(), created_at: new Date().toISOString() });
    T.conversations.push({ id: crypto.randomUUID(), user_id: user, character_id: cid, memory: [], created_at: new Date().toISOString() });
    OBJ.set(`media/${user}/${cid}/portrait.webp`, { bytes: portrait, mime: "image/webp" });
    S.partners.add(user);
    // Con `provenance`, el retrato queda registrado (0021) como si lo hubiera generado la app (para animarlo en un vídeo).
    if (body.provenance) T.media_provenance.push({ id: crypto.randomUUID(), user_id: user, character_id: cid, source: "portrait", bucket: "media", path: `${user}/${cid}/portrait.webp`, sha256: crypto.createHash("sha256").update(portrait).digest("hex"), mime: "image/webp", validation: body.provenance, checking_until: null, message_id: null, media_item_id: null });
    return json(res, 200, { character: cid });
  }
  if (p === "/__credits") { bill(url.searchParams.get("user")).balance += Number(url.searchParams.get("n")); return json(res, 200, bill(url.searchParams.get("user"))); }
  // Bloque C: notas de voz incluidas (Premium) restantes y límite de mensajes de la prueba.
  if (p === "/__voice") { const b = bill(url.searchParams.get("user")); if (url.searchParams.has("plan")) { b.audioPlan = Number(url.searchParams.get("plan")); b.audioPlanSet = true; } if (url.searchParams.has("auto")) b.voiceAuto = url.searchParams.get("auto") === "1"; if (url.searchParams.has("media")) b.mediaAuto = url.searchParams.get("media") === "1"; return json(res, 200, { ...b, holds: [...b.holds.values()] }); }
  // Reserva de voz huérfana (petición anterior cortada antes de guardar): la clave queda «en curso» hasta caducar.
  if (p === "/__hold") { const b = bill(url.searchParams.get("user")); const h = { id: crypto.randomUUID(), key: url.searchParams.get("key"), kind: "audio", source: "credits", credits: 1, status: "reserved" }; b.holds.set(h.key, h); return json(res, 200, h); }
  // Fase 2 UX: plan activo del usuario (none | basic | premium), mensajes de prueba usados y catálogo caído.
  if (p === "/__usage") { const b = bill(url.searchParams.get("user")); b.used ??= {}; for (const k of ["photo", "audio", "video"]) if (url.searchParams.has(k)) b.used[k] = Number(url.searchParams.get(k)); return json(res, 200, b.used); }
  if (p === "/__plan") {
    // id=none: sin suscripción; closed=1: prueba ya usada (credits_only). Con plan, la prueba queda cerrada (como 0025).
    const b = bill(url.searchParams.get("user")); const id = url.searchParams.get("id");
    b.plan = id === "none" ? null : id;
    if (b.plan || url.searchParams.get("closed") === "1") b.trialClosed = true;
    if (url.searchParams.get("closed") === "0") b.trialClosed = false;
    return json(res, 200, { plan: b.plan, state: entitlement(url.searchParams.get("user")).state });
  }
  // Tiempo de conversación: fija los segundos usados / adicionales y desplaza el último evento hacia atrás (simula que pasó el tiempo).
  if (p === "/__time") {
    const user = url.searchParams.get("user"); const t = timeOf(bill(user));
    for (const [q, k] of [["trial", "trialUsed"], ["plan", "planUsed"], ["extra", "extra"]]) if (url.searchParams.has(q)) t[k] = Number(url.searchParams.get(q));
    if (url.searchParams.has("ago")) { const ms = Number(url.searchParams.get("ago")) * 1000; if (t.last !== null) t.last -= ms; if (t.busy !== null) t.busy -= ms; }
    if (url.searchParams.has("last")) t.last = url.searchParams.get("last") === "null" ? null : Date.now() - Number(url.searchParams.get("last")) * 1000;
    return json(res, 200, { ...t, status: timeStatus(user) });
  }
  // Renovación mensual: contadores del periodo a cero (las horas compradas se conservan).
  if (p === "/__renew") { const b = bill(url.searchParams.get("user")); b.used = {}; timeOf(b).planUsed = 0; b.periodStart = new Date().toISOString(); return json(res, 200, timeStatus(url.searchParams.get("user"))); }
  if (p === "/__rate") { (S.rate ??= {})[`${url.searchParams.get("user")}:${url.searchParams.get("op")}`] = Number(url.searchParams.get("limit")); return json(res, 200, S.rate); }
  if (p === "/__costblock") { bill(url.searchParams.get("user")).costBlocked = url.searchParams.get("on") === "1"; return json(res, 200, {}); }
  // Mensajes y archivos guardados (solo tipos y recuentos, para comprobar que nada intermedio se guarda).
  if (p === "/__offers") return json(res, 200, { offers: T.content_offers, calls: S.offerCalls ?? 0 });
  if (p === "/__messages") return json(res, 200, { messages: T.messages.map((m) => ({ id: m.id, role: m.role, kind: m.kind, status: m.status, content: m.content })), media: T.media_items.length, provenance: T.media_provenance.length, objects: typeof OBJ !== "undefined" ? OBJ.size : null });
  if (p === "/__events") return json(res, 200, EVENTS.filter((e) => !url.searchParams.get("user") || e.user === url.searchParams.get("user")));
  if (p === "/__quota-rpc") return json(res, 200, S.quotaRpc ?? []);
  if (p === "/__trial") { const b = bill(url.searchParams.get("user")); if (url.searchParams.has("chat")) b.chatCount = Number(url.searchParams.get("chat")); if (url.searchParams.has("visible")) b.visible = Number(url.searchParams.get("visible")); return json(res, 200, { chat: b.chatCount, limit: TRIAL_CHAT() }); }
  if (p === "/__chatlimit") { const b = bill(url.searchParams.get("user")); b.chatLimit = url.searchParams.get("on") === "1"; return json(res, 200, { chatLimit: b.chatLimit }); }
  if (p === "/__billing") {
    const user = url.searchParams.get("user"); const b = bill(user);
    // 0025: un turno «cuenta» si se entregó (usage_events ok); «se devuelve» si falló o se bloqueó (no consume tiempo).
    const turns = EVENTS.filter((e) => e.user === user && e.op === "chat_turn");
    return json(res, 200, { ...b, holds: [...b.holds.values()], turnsOk: turns.filter((e) => e.outcome === "ok").length, turnsNotOk: turns.filter((e) => e.outcome === "failed" || e.outcome === "blocked").length });
  }
  if (p === "/__object") { const o = OBJ.get(url.searchParams.get("key")); return o ? json(res, 200, { sha: crypto.createHash("sha256").update(o.bytes).digest("hex"), size: o.bytes.length }) : json(res, 404, {}); }
  if (p === "/__objects") return json(res, 200, [...OBJ.keys()]);
  if (p === "/__uploads") return json(res, 200, S.uploads);
  if (p === "/__provenance") return json(res, 200, T.media_provenance);
  if (p === "/__fail") { const op = url.searchParams.get("op"); if (url.searchParams.get("on") === "0") FAIL.delete(op); else FAIL.add(op); return json(res, 200, [...FAIL]); }
  // Manipulación directa de un archivo (como haría quien saltara Storage): cambia sus bytes.
  if (p === "/__tamper") { const k = url.searchParams.get("key"); const o = OBJ.get(k); if (!o) return json(res, 404, {}); o.bytes = Buffer.concat([o.bytes, Buffer.from("x")]); return json(res, 200, { ok: true }); }
  // Siembra: foto de la pareja SIN registro de procedencia, o registro antiguo (pending) de un archivo existente.
  if (p === "/__seed-photo") {
    const conv = T.conversations.find((c) => c.character_id === body.character);
    const id = crypto.randomUUID();
    // kind "video": un vídeo ya entregado (MP4), para comprobar la reproducción en el chat.
    const video = body.kind === "video";
    const path = `${conv.user_id}/${body.character}/${id}.${video ? "mp4" : "webp"}`;
    OBJ.set(`media/${path}`, { bytes: Buffer.from(body.image, "base64"), mime: video ? "video/mp4" : "image/webp" });
    T.messages.push({ id, conversation_id: conv.id, role: "assistant", kind: video ? "video" : "image", content: body.caption ?? "Foto antigua", media_path: path, status: "ready", created_at: new Date().toISOString() });
    if (body.provenance && !video) T.media_provenance.push({ id: crypto.randomUUID(), user_id: conv.user_id, character_id: body.character, source: "chat_photo", bucket: "media", path, sha256: crypto.createHash("sha256").update(Buffer.from(body.image, "base64")).digest("hex"), mime: "image/webp", validation: body.provenance, checking_until: null, message_id: id, media_item_id: null });
    return json(res, 200, { id, path });
  }
  // Pareja anterior a 0024 (sin identidad) u otros ajustes directos de una pareja: { id, patch }.
  if (p === "/__character-set") { const c = T.characters.find((x) => x.id === body.id); if (!c) return json(res, 404, {}); Object.assign(c, body.patch); return json(res, 200, c); }
  if (p === "/__provenance-set") { const r = T.media_provenance.find((x) => x.id === body.id || (body.source && x.character_id === body.character && x.source === body.source)); if (!r) return json(res, 404, {}); Object.assign(r, body.patch); return json(res, 200, r); }
  // Storage
  const st = p.match(/^\/storage\/v1\/object\/(sign\/|list\/)?([^/]+)\/?(.*)$/);
  if (st) {
    const [, mode, bucket, path] = st;
    const key = `${bucket}/${decodeURIComponent(path)}`;
    const allowed = admin || (bucket === "media" && uid && decodeURIComponent(path).startsWith(uid + "/")); // `locked`: solo servicio
    // Listado de una carpeta (un nivel), con `search` sobre el nombre, como Storage.
    if (mode === "list/") {
      const prefix = `${bucket}/${String(body?.prefix ?? "").replace(/\/$/, "")}/`;
      if (!admin && !(bucket === "media" && uid && prefix.startsWith(`media/${uid}/`))) return json(res, 200, []);
      const names = [...OBJ.keys()].filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes("/")).map((k) => k.slice(prefix.length));
      return json(res, 200, names.filter((n) => !body?.search || n.includes(body.search)).slice(0, body?.limit ?? 100).map((name) => ({ id: name, name })));
    }
    if (mode === "sign/" && req.method === "POST") return allowed && OBJ.has(key) ? json(res, 200, { signedURL: `/object/sign/${bucket}/${path}?token=t` }) : json(res, 400, { error: "not_found" });
    if (mode === "sign/" && req.method === "GET") { const o = OBJ.get(key); if (!o) return json(res, 404, {}); return sendObject(req, res, o); }
    // Borrado como Storage (`remove([...])`: DELETE /object/<bucket> con { prefixes }), solo con la clave de servicio.
    if (req.method === "DELETE" && !path) {
      if (!admin) return json(res, 200, []);
      const gone = (body?.prefixes ?? []).filter((x) => OBJ.delete(`${bucket}/${x}`));
      (S.removed ??= []).push(...gone.map((x) => `${bucket}/${x}`));
      return json(res, 200, gone.map((name) => ({ name })));
    }
    // 0020: solo el servidor (clave de servicio) sube archivos; el usuario conserva la lectura de su carpeta.
    if (req.method === "POST" || req.method === "PUT") { S.uploads.push({ key, admin }); if (!admin) return json(res, 403, { error: "Unauthorized", message: "new row violates row-level security policy" });
      if (OBJ.has(key)) return json(res, 409, { error: "Duplicate", message: "The resource already exists" }); OBJ.set(key, { bytes: Buffer.from(raw, "latin1"), mime: req.headers["content-type"] ?? "application/octet-stream" }); return json(res, 200, { Key: key }); }
    if (req.method === "GET") { if (!allowed) return json(res, 400, { error: "not_found" }); if (FAIL.has("download")) return json(res, 500, { error: "storage down" }); const o = OBJ.get(key); if (!o) return json(res, 400, { error: "not_found" }); res.writeHead(200, { "Content-Type": o.mime }); return res.end(o.bytes); }
  }
  // Memoria (0023, emulación mínima con la misma semántica; la lógica real y su concurrencia están probadas en PostgreSQL).
  if (p === "/__moderation") return json(res, 200, S.moderation ?? []);
  if (p === "/__moderation-clear") { S.moderation = []; return json(res, 200, { ok: true }); }
  if (p === "/__conversations") return json(res, 200, T.conversations.filter((c) => !url.searchParams.get("user") || c.user_id === url.searchParams.get("user")));
  // Vacía la conversación de una pareja (cada caso de mod-e2e empieza sin historial, como en el antiguo modo local).
  if (p === "/__messages-clear") { const c = T.conversations.find((x) => x.character_id === body.character); if (!c) return json(res, 404, {}); T.messages = T.messages.filter((m) => m.conversation_id !== c.id); return json(res, 200, { ok: true }); }
  if (p === "/__memory-set") { const c = T.conversations.find((x) => x.character_id === body.character); if (!c) return json(res, 404, {}); Object.assign(c, body.patch); return json(res, 200, c); }
  // Siembra de cientos de mensajes antiguos (con «RECUERDA: …» en las posiciones indicadas), sin llamar a la app.
  if (p === "/__seed-messages") {
    const conv = T.conversations.find((c) => c.character_id === body.character);
    const start = Date.parse(body.start);
    for (let i = 0; i < body.count; i++) {
      const fact = body.facts?.[String(i)];
      T.messages.push({ id: crypto.randomUUID(), conversation_id: conv.id, role: i % 2 ? "assistant" : "user", kind: "text", content: body.texts ? body.texts[i % body.texts.length] : i % 2 ? `respuesta ${i}` : fact ? `RECUERDA: ${fact}` : `mensaje ${i}`, status: "ready", created_at: new Date(start + i * 60_000).toISOString() });
    }
    return json(res, 200, { count: body.count });
  }
  const mrpc = p.match(/^\/rest\/v1\/rpc\/(memory_claim|memory_save|memory_fail|memory_release)$/);
  if (mrpc) {
    if (!admin) return json(res, 401, { message: "permission denied" });
    S.memoryRpc = [...(S.memoryRpc ?? []), mrpc[1]];
    if (FAIL.has("memory_rpc")) return json(res, 500, { code: "XX000", message: "db down" });
    const c = T.conversations.find((x) => x.id === body.p_conversation && x.user_id === body.p_user);
    const now = Date.now();
    const st = (c) => ({ memory: c.memory ?? [], version: c.memory_version ?? 0, memory_cursor: c.memory_cursor ?? null, failures: c.memory_failures ?? 0, retry_at: c.memory_retry_at ?? null });
    if (mrpc[1] === "memory_claim") {
      if (!c) return json(res, 200, [{ outcome: "not_found", lease: null, memory: null, version: null, memory_cursor: null, failures: null, retry_at: null }]);
      if (c.memory_lease && Date.parse(c.memory_lease_until) > now) return json(res, 200, [{ outcome: "busy", lease: null, ...st(c) }]);
      if (c.memory_retry_at && Date.parse(c.memory_retry_at) > now) return json(res, 200, [{ outcome: "backoff", lease: null, ...st(c) }]);
      c.memory_lease = crypto.randomUUID();
      c.memory_lease_until = new Date(now + Math.min(300, Math.max(10, body.p_lease_seconds ?? 90)) * 1000).toISOString();
      return json(res, 200, [{ outcome: "claimed", lease: c.memory_lease, ...st(c) }]);
    }
    if (mrpc[1] === "memory_save") {
      const m = body.p_memory;
      if (!Array.isArray(m) || m.length > 50 || m.some((f) => typeof f !== "string" || !f.length || f.length > 300) || !body.p_cursor) return json(res, 200, "invalid");
      if (!c) return json(res, 200, "not_found");
      if (!body.p_lease || c.memory_lease !== body.p_lease || (c.memory_version ?? 0) !== body.p_expected_version) return json(res, 200, "conflict");
      Object.assign(c, { memory: m, memory_version: (c.memory_version ?? 0) + 1, memory_cursor: c.memory_cursor && Date.parse(c.memory_cursor) > Date.parse(body.p_cursor) ? c.memory_cursor : body.p_cursor, memory_updated_at: new Date().toISOString(), memory_failures: 0, memory_retry_at: null, memory_lease: null, memory_lease_until: null });
      return json(res, 200, "saved");
    }
    if (mrpc[1] === "memory_fail") {
      if (!c) return json(res, 200, [{ outcome: "not_found", failures: null, retry_at: null }]);
      if (!body.p_lease || c.memory_lease !== body.p_lease) return json(res, 200, [{ outcome: "conflict", failures: c.memory_failures ?? 0, retry_at: c.memory_retry_at ?? null }]);
      c.memory_failures = (c.memory_failures ?? 0) + 1;
      c.memory_retry_at = new Date(now + Math.min(60, 2 ** Math.min(c.memory_failures - 1, 10)) * 60_000).toISOString();
      c.memory_lease = null; c.memory_lease_until = null;
      return json(res, 200, [{ outcome: "recorded", failures: c.memory_failures, retry_at: c.memory_retry_at }]);
    }
    if (c && c.memory_lease === body.p_lease) { c.memory_lease = null; c.memory_lease_until = null; return json(res, 200, true); }
    return json(res, 200, false);
  }
  // 0025: tiempo de conversación, horas adicionales, registro de consumo, situación de la cuenta y selección de parejas.
  const qrpc = p.match(/^\/rest\/v1\/rpc\/(chat_time_status|chat_time_tick|chat_ai_begin|chat_ai_end|chat_ai_abort|chat_buy_hour|usage_begin|usage_finish|account_entitlement|partners_selected|partner_interactive|partners_select)$/);
  if (qrpc) {
    if (!admin) return json(res, 401, { message: "permission denied" });
    const fn = qrpc[1];
    const user = body.p_user;
    const b = bill(user);
    const t = timeOf(b);
    (S.quotaRpc ??= []).push(fn);
    if (FAIL.has(`rpc:${fn}`)) return json(res, 500, { code: "XX000", message: "db down" });
    if (fn === "chat_time_status") return json(res, 200, [timeStatus(user)]);
    if (fn === "chat_time_tick") return json(res, 200, [timeTick(user, body.p_event)]);
    if (fn === "chat_ai_begin") { t.busy ??= Date.now(); return json(res, 200, null); }
    if (fn === "chat_ai_end") { if (t.busy !== null) { if (Date.now() > t.busy + 15000) t.last = Math.max(t.last ?? Date.now(), Date.now()); t.busy = null; } return json(res, 200, null); }
    if (fn === "chat_ai_abort") { if (t.busy !== null) { t.busy = null; t.last = Math.max(t.last ?? Date.now(), Date.now()); } return json(res, 200, null); }
    if (fn === "chat_buy_hour") {
      if (EVENTS.some((e) => e.user === user && e.key === body.p_idempotency_key)) return json(res, 200, [{ outcome: "completed", credits: 0, extra_remaining: t.extra }]);
      const price = CATALOG.content_prices.find((x) => x.kind === "chat_hour" && x.active)?.credits;
      if (!price) return json(res, 200, [{ outcome: "unavailable", credits: 0, extra_remaining: 0 }]);
      if (b.balance - b.reserved < price) return json(res, 200, [{ outcome: "insufficient_credits", credits: price, extra_remaining: 0 }]);
      if (!body.p_confirm_credits) return json(res, 200, [{ outcome: "confirmation_required", credits: price, extra_remaining: 0 }]);
      b.balance -= price; t.extra += 3600; b.hours = (b.hours ?? 0) + 1;
      EVENTS.push({ user, op: "chat_hour", key: body.p_idempotency_key, outcome: "ok", source: "credits", units: 3600, credits: price, at: Date.now() });
      return json(res, 200, [{ outcome: "purchased", credits: price, extra_remaining: t.extra }]);
    }
    if (fn === "usage_begin") {
      if (EVENTS.some((e) => e.user === user && e.key === body.p_idempotency_key)) return json(res, 200, "duplicate");
      const lim = S.rate?.[`${user}:${body.p_op}`];
      if (lim !== undefined && EVENTS.filter((e) => e.user === user && e.op === body.p_op && e.at > Date.now() - 60000).length >= lim) return json(res, 200, "rate_limited");
      if (b.costBlocked) return json(res, 200, "cost_blocked");
      EVENTS.push({ user, op: body.p_op, key: body.p_idempotency_key, character: body.p_character ?? null, outcome: "started", at: Date.now() });
      return json(res, 200, "ok");
    }
    if (fn === "usage_finish") {
      const e = EVENTS.find((x) => x.user === user && x.key === body.p_idempotency_key);
      if (!e) return json(res, 200, "not_found");
      if (e.outcome !== "started") return json(res, 200, "already_final");
      Object.assign(e, { outcome: body.p_outcome, source: body.p_source ?? e.source ?? null, units: body.p_units ?? null, credits: body.p_credits ?? null,
        tokensIn: body.p_tokens_in ?? null, tokensOut: body.p_tokens_out ?? null, cost: body.p_cost_usd ?? null, hold: body.p_hold ?? null });
      return json(res, 200, "updated");
    }
    if (fn === "account_entitlement") {
      const e = entitlement(user);
      return json(res, 200, [{ state: e.state, plan_id: e.plan?.id ?? null, period_start: e.plan ? (b.periodStart ??= new Date(Date.now() - 86400000).toISOString()) : null,
        period_end: null, partner_allowance: e.allowance, partner_create_max: e.createMax }]);
    }
    if (fn === "partners_selected") return json(res, 200, partnersSelected(user));
    if (fn === "partner_interactive") return json(res, 200, partnerInteractive(user, body.p_character));
    // partners_select
    const ids = [...new Set(body.p_ids ?? [])];
    const mine = liveOf(user);
    if (!ids.length) return json(res, 200, "empty");
    if (ids.length > entitlement(user).allowance) return json(res, 200, "too_many");
    if (!ids.every((id) => mine.some((c) => c.id === id))) return json(res, 200, "not_found");
    (S.selection ??= {})[user] = ids;
    for (const c of mine) if (ids.includes(c.id)) c.last_used_at = new Date().toISOString();
    return json(res, 200, "ok");
  }
  // Parejas (0019, emulación mínima: plan de prueba con 1 activa; la lógica real está probada en PostgreSQL: tests/db)
  const prpc = p.match(/^\/rest\/v1\/rpc\/(partners_state|partner_access|partner_can_create|partner_create|partner_update)$/);
  if (prpc) {
    if (!admin) return json(res, 401, { message: "permission denied" });
    const mine = liveOf(body.p_user);
    // Como 0025: sin plan se contrata uno (plan_limit); con plan, el máximo de la cuenta. Nada se bloquea solo.
    const ent = entitlement(body.p_user);
    const planLimit = ent.allowance;
    const verdict = () => (ent.state === "credits_only" ? "plan_limit" : mine.length >= ent.createMax ? (ent.state === "plan" ? "account_limit" : "plan_limit") : "allowed");
    if (prpc[1] === "partner_can_create") return json(res, 200, verdict());
    // Identidad (0024): woman | man | nonbinary | null (código anterior / sin indicar).
    const badIdentity = body.p_identity != null && !["woman", "man", "nonbinary"].includes(body.p_identity);
    if (prpc[1] === "partner_update") {
      if (badIdentity) return json(res, 200, "invalid_identity");
      const c = mine.find((x) => x.id === body.p_character);
      if (!c) return json(res, 200, "not_found");
      for (const [k, v] of [["name", body.p_name], ["appearance", body.p_appearance], ["voice_id", body.p_voice_id], ["identity", body.p_identity]]) if (v != null) c[k] = v;
      (S.partnerUpdates ??= []).push({ id: c.id, voice: body.p_voice_id ?? null, identity: body.p_identity ?? null });
      return json(res, 200, "ok");
    }
    if (prpc[1] === "partner_create") {
      if (badIdentity) return json(res, 200, "invalid_identity");
      if (verdict() !== "allowed") return json(res, 200, verdict());
      const now = new Date().toISOString();
      T.characters.push({ id: body.p_id, user_id: body.p_user, name: body.p_name, appearance: body.p_appearance, age: body.p_age, portrait_path: body.p_portrait_path, voice_id: body.p_voice_id, identity: body.p_identity ?? null, active: true, last_used_at: now, created_at: now });
      T.conversations.push({ id: crypto.randomUUID(), user_id: body.p_user, character_id: body.p_id, memory: [], created_at: now });
      S.partners.add(body.p_user);
      return json(res, 200, "created");
    }
    if (prpc[1] === "partners_state") {
      const sel = mine.length <= planLimit ? null : partnersSelected(body.p_user);
      return json(res, 200, [{ plan_limit: planLimit, account_max: ent.state === "credits_only" ? Math.max(mine.length, 1) : ent.createMax, held: mine.length, active_count: sel === null ? mine.length : sel.length }]);
    }
    // partner_access (código anterior a 0025): active | inactive | not_found
    const c = mine.find((x) => x.id === body.p_character);
    const v = c ? partnerInteractive(body.p_user, c.id) : "not_found";
    if (v === "active" && body.p_touch) c.last_used_at = new Date().toISOString();
    return json(res, 200, v === "not_found" ? "not_found" : v === "active" ? "active" : "inactive");
  }
  // Procedencia (0021, emulación mínima; la lógica real y su concurrencia están probadas en PostgreSQL: tests/db)
  const vrpc = p.match(/^\/rest\/v1\/rpc\/(media_provenance_for_video|media_provenance_claim|media_provenance_settle)$/);
  if (vrpc) {
    if (!admin) return json(res, 401, { message: "permission denied" });
    if (FAIL.has("provenance_rpc")) return json(res, 500, { code: "XX000", message: "db down" });
    S.provenanceRpc = (S.provenanceRpc ?? 0) + 1;
    if (vrpc[1] === "media_provenance_for_video") {
      const rows = T.media_provenance.filter((r) => r.user_id === body.p_user && r.character_id === body.p_character &&
        (r.source === "portrait" || (body.p_messages ?? []).includes(r.message_id) || (body.p_items ?? []).includes(r.media_item_id)));
      return json(res, 200, rows.map((r) => ({ ...r, item_locked: r.media_item_id ? (T.media_items.find((m) => m.id === r.media_item_id && m.user_id === body.p_user)?.locked ?? null) : null })));
    }
    const r = T.media_provenance.find((x) => x.id === body.p_id && x.user_id === body.p_user && x.sha256 === body.p_sha256);
    if (!r) return json(res, 200, "not_found");
    if (vrpc[1] === "media_provenance_claim") {
      if (r.validation !== "pending") return json(res, 200, r.validation);
      if (r.checking_until && r.checking_until > Date.now()) return json(res, 200, "busy");
      r.checking_until = Date.now() + 120000;
      S.claims = (S.claims ?? 0) + 1;
      return json(res, 200, "claimed");
    }
    if (r.validation === "pending") { if (body.p_outcome !== "release") r.validation = body.p_outcome; r.checking_until = null; }
    return json(res, 200, r.validation);
  }
  /* ---- F4: pagos sincronizados con Stripe (simulado) y retirada recuperable de parejas (emulación; la lógica real y
   * su concurrencia están probadas en PostgreSQL: tests/db/plans-quotas.test.sql). */
  if (p === "/__customer") { (S.customers ??= []).push({ user_id: url.searchParams.get("user"), customer_ref: url.searchParams.get("ref"), provider: "stripe", livemode: false }); return json(res, 200, S.customers); }
  if (p === "/__retention") return json(res, 200, { requests: S.retention ?? [], webhook: S.webhook ?? [], characters: T.characters.filter((c) => !url.searchParams.get("user") || c.user_id === url.searchParams.get("user")).map(({ id, name, deleted_at }) => ({ id, name, deleted_at: deleted_at ?? null })) });
  if (p === "/rest/v1/payment_customers" && req.method === "GET") {
    const rows = filterRows((S.customers ?? []).filter((r) => admin || r.user_id === uid), url);
    if (wantsObject(req)) return rows.length === 1 ? json(res, 200, rows[0]) : json(res, 406, { code: "PGRST116", message: "no rows" });
    return json(res, 200, rows);
  }
  if (p === "/rest/v1/partner_retention_requests" && req.method === "GET") {
    if (!admin) return json(res, 200, []);
    return json(res, 200, filterRows(S.retention ?? [], url));
  }
  // ---- Correos transaccionales (0026): misma semántica que las funciones SQL (probadas aparte en tests/db).
  const O = (S.outbox ??= []);
  if (p === "/__outbox") return json(res, 200, O.filter((r) => !url.searchParams.get("user") || r.user_id === url.searchParams.get("user")));
  if (p === "/__outbox-due") { for (const r of O) if (r.status === "pending") r.next_attempt_at = new Date(0).toISOString(); if (url.searchParams.has("expire")) for (const r of O) if (r.status === "processing") r.locked_until = new Date(0).toISOString(); return json(res, 200, O.length); }
  // Cuenta ya existente (registrada y verificada hace `days` días) sin pasar por la app: p. ej. anterior a la activación de los correos.
  if (p === "/__user") { const email = String(url.searchParams.get("email")).toLowerCase(); const usr = userFor(email, url.searchParams.get("provider") ?? "email"); usr.created_at = new Date(Date.now() - Number(url.searchParams.get("days") ?? 0) * 86400000).toISOString(); return json(res, 200, usr); }
  if (p === "/__user-age") { const usr = S.users.get(String(url.searchParams.get("email"))); if (!usr) return json(res, 404, {}); usr.created_at = new Date(Date.now() - Number(url.searchParams.get("days")) * 86400000).toISOString(); return json(res, 200, usr); }
  const erpc = p.match(/^\/rest\/v1\/rpc\/(email_enqueue|email_claim|email_complete|email_provider_event|billing_grant_purchase|account_deletion_begin|account_deletion_step|account_deletion_finish|account_deletion_pending)$/);
  if (erpc) {
    if (!admin) return json(res, 401, { message: "permission denied" });
    const fn = erpc[1];
    if (FAIL.has(`rpc:${fn}`)) return json(res, 500, { code: "XX000", message: "db down" });
    const now = new Date().toISOString();
    if (fn === "email_enqueue") {
      if (!body.p_key) return json(res, 400, { code: "P0001", message: "invalid_key" });
      if (!body.p_user && !body.p_recipient) return json(res, 400, { code: "P0001", message: "no_target" });
      if (O.some((r) => r.dedupe_key === body.p_key)) return json(res, 200, "duplicate");
      O.push({ id: crypto.randomUUID(), kind: body.p_kind, user_id: body.p_user ?? null, dedupe_key: body.p_key, payload: body.p_payload ?? {}, recipient: body.p_recipient ?? null,
        status: "pending", attempts: 0, next_attempt_at: now, locked_until: null, provider_message_id: null, last_error: null, created_at: now, sent_at: null, delivered_at: null });
      return json(res, 200, "queued");
    }
    if (fn === "email_claim") {
      // Un solo proceso Node: la selección y la marca son atómicas (sin await entre ambas), como FOR UPDATE SKIP LOCKED.
      const due = O.filter((r) => (r.status === "pending" && r.next_attempt_at <= now) || (r.status === "processing" && r.locked_until < now))
        .sort((a, c) => (a.next_attempt_at < c.next_attempt_at ? -1 : 1)).slice(0, Math.max(1, Math.min(body.p_limit ?? 10, 50)));
      for (const r of due) Object.assign(r, { status: "processing", attempts: r.attempts + 1, locked_until: new Date(Date.now() + Math.max(body.p_lease_seconds ?? 120, 10) * 1000).toISOString() });
      return json(res, 200, due.map((r) => ({ ...r })));
    }
    if (fn === "email_complete") {
      const r = O.find((x) => x.id === body.p_id && x.status === "processing");
      if (!r) return json(res, 200, "not_processing");
      const fin = ["accepted", "failed", "skipped"].includes(body.p_status);
      Object.assign(r, { status: body.p_status === "retry" ? "pending" : body.p_status, provider_message_id: body.p_message_id ?? r.provider_message_id,
        last_error: body.p_error ?? r.last_error, next_attempt_at: body.p_status === "retry" ? body.p_retry_at ?? now : r.next_attempt_at,
        payload: body.p_payload ?? r.payload, recipient: fin ? null : r.recipient, locked_until: null, sent_at: body.p_status === "accepted" ? now : r.sent_at });
      return json(res, 200, "updated");
    }
    if (fn === "email_provider_event") {
      const rows = O.filter((x) => x.provider_message_id === body.p_message_id && ["accepted", "delivered", "bounced"].includes(x.status) && !(body.p_event === "delivered" && x.status === "bounced"));
      for (const r of rows) Object.assign(r, body.p_event === "delivered" ? { status: "delivered", delivered_at: r.delivered_at ?? now } : { status: "bounced", last_error: body.p_event });
      return json(res, 200, rows.length ? "updated" : "not_found");
    }
    if (fn === "billing_grant_purchase") {
      const pack = CATALOG.credit_packs.find((k) => k.id === body.p_pack && k.active);
      if (!pack || pack.price_cents !== body.p_amount_cents || pack.currency.toLowerCase() !== String(body.p_currency).toLowerCase()) return json(res, 200, "invalid_pack");
      const G = (S.grants ??= new Set());
      if (G.has(body.p_ref)) return json(res, 200, "duplicate");
      G.add(body.p_ref);
      bill(body.p_user).balance += pack.credits;
      return json(res, 200, "granted");
    }
    const D = (S.deletions ??= []);
    if (fn === "account_deletion_begin") {
      let d = D.find((x) => x.user_id === body.p_user && x.status === "in_progress");
      d ??= (D.push({ id: crypto.randomUUID(), user_id: body.p_user, step: "started", stripe_customers: [], attempts: 0, status: "in_progress" }), D.at(-1));
      d.attempts++;
      return json(res, 200, [{ ...d }]);
    }
    if (fn === "account_deletion_step") { const d = D.find((x) => x.id === body.p_id); if (d) { d.step = body.p_step; if (body.p_customers) d.stripe_customers = [...new Set([...d.stripe_customers, ...body.p_customers])]; } return json(res, 200, null); }
    if (fn === "account_deletion_finish") {
      const d = D.find((x) => x.id === body.p_id);
      if (d) Object.assign(d, { status: "completed", step: "completed" });
      return json(res, 200, "completed");
    }
    if (fn === "account_deletion_pending") return json(res, 200, D.filter((x) => x.status === "in_progress").map((x) => ({ ...x })));
  }
  if (p === "/rest/v1/account_deletions" && req.method === "GET") return json(res, 200, admin ? filterRows(S.deletions ?? [], url) : []);
  const frpc = p.match(/^\/rest\/v1\/rpc\/(billing_sync_subscription|billing_record_subscription_payment|billing_claim_event|billing_finish_event|partner_retention_request|partner_retention_confirm|partner_retention_cancel|partner_retention_apply|partner_restore|partner_purge_due|partner_purge|partner_delete)$/);
  if (frpc) {
    if (!admin) return json(res, 401, { message: "permission denied" });
    const fn = frpc[1];
    const R = (S.retention ??= []);
    if (FAIL.has(`rpc:${fn}`)) return json(res, 500, { code: "XX000", message: "db down" });
    if (fn === "billing_claim_event") {
      const W = (S.webhook ??= []);
      const prev = W.find((w) => w.ref === body.p_ref);
      if (prev) return json(res, 200, prev.status === "processing" ? "in_progress" : "duplicate");
      W.push({ ref: body.p_ref, type: body.p_type, status: "processing" });
      return json(res, 200, "claimed");
    }
    if (fn === "billing_finish_event") { const w = (S.webhook ?? []).find((x) => x.ref === body.p_ref); if (w) Object.assign(w, { status: body.p_status, detail: body.p_detail }); return json(res, 200, null); }
    if (fn === "billing_record_subscription_payment") return json(res, 200, "recorded");
    const b = bill(body.p_user);
    if (fn === "billing_sync_subscription") {
      // Como 0008/0025: activa o en impago conserva el plan (impago: periodo de gracia); cancelada o caducada, ninguno.
      b.sub = { user_id: body.p_user, plan_id: body.p_plan, status: body.p_status, current_period_start: body.p_start, current_period_end: body.p_end,
        cancel_at_period_end: body.p_cancel_at_period_end === true, provider: body.p_provider, provider_ref: body.p_ref, updated_at: new Date().toISOString() };
      b.plan = ["active", "past_due"].includes(body.p_status) ? body.p_plan : null;
      b.trialClosed = true;
      return json(res, 200, "synced");
    }
    const user = body.p_user;
    const lim = (plan) => CATALOG.plans.find((x) => x.id === plan)?.max_partners ?? null;
    if (fn === "partner_retention_request") {
      const max = lim(body.p_target_plan);
      if (max === null) return json(res, 200, [{ outcome: "invalid_plan", request_id: null }]);
      if (liveOf(user).length <= max) return json(res, 200, [{ outcome: "not_needed", request_id: null }]);
      const keep = [...new Set(body.p_keep ?? [])];
      if (keep.length !== max) return json(res, 200, [{ outcome: "wrong_count", request_id: null }]);
      if (!keep.every((id) => liveOf(user).some((c) => c.id === id))) return json(res, 200, [{ outcome: "not_found", request_id: null }]);
      for (const r of R) if (r.user_id === user && ["pending", "confirmed"].includes(r.status)) r.status = "superseded";
      const r = { id: crypto.randomUUID(), user_id: user, target_plan: body.p_target_plan, keep_ids: keep, status: "pending", provider_ref: null, reason: null };
      R.push(r);
      return json(res, 200, [{ outcome: "pending", request_id: r.id }]);
    }
    const r = R.find((x) => x.id === body.p_request && x.user_id === user);
    if (fn === "partner_retention_confirm") { if (!r || r.status !== "pending") return json(res, 200, "not_found"); r.status = "confirmed"; r.provider_ref = body.p_provider_ref; return json(res, 200, "confirmed"); }
    if (fn === "partner_retention_cancel") { if (!r || !["pending", "confirmed"].includes(r.status)) return json(res, 200, "not_found"); r.status = "canceled"; r.reason = body.p_reason; return json(res, 200, "canceled"); }
    if (fn === "partner_retention_apply") {
      if (!r) return json(res, 200, [{ outcome: "not_found", retired: 0 }]);
      if (r.status === "applied") return json(res, 200, [{ outcome: "already_applied", retired: T.characters.filter((c) => c.deleted_by_request === r.id).length }]);
      if (r.status !== "confirmed") return json(res, 200, [{ outcome: "not_confirmed", retired: 0 }]);
      if (b.plan !== r.target_plan) return json(res, 200, [{ outcome: "not_effective", retired: 0 }]);
      const now = new Date().toISOString();
      let n = 0;
      for (const c of liveOf(user)) if (!r.keep_ids.includes(c.id)) { c.deleted_at = now; c.deleted_by_request = r.id; n++; }
      r.status = "applied";
      (S.selection ??= {})[user] = [...r.keep_ids];
      return json(res, 200, [{ outcome: "applied", retired: n }]);
    }
    if (fn === "partner_delete") {
      // Eliminación voluntaria (definitiva): la app ya borró los archivos; aquí la pareja y todos sus datos.
      const c = T.characters.find((x) => x.id === body.p_character && x.user_id === user && !x.deleted_at);
      if (!c) return json(res, 200, "not_found");
      const convs = T.conversations.filter((x) => x.character_id === c.id).map((x) => x.id);
      T.messages = T.messages.filter((m) => !convs.includes(m.conversation_id));
      T.media_items = T.media_items.filter((m) => m.character_id !== c.id);
      T.conversations = T.conversations.filter((x) => x.character_id !== c.id);
      T.characters = T.characters.filter((x) => x.id !== c.id);
      return json(res, 200, "deleted");
    }
    if (fn === "partner_restore") {
      const c = T.characters.find((x) => x.id === body.p_character && x.user_id === user && x.deleted_at);
      if (!c) return json(res, 200, "not_found");
      c.deleted_at = null; c.deleted_by_request = null;
      return json(res, 200, "restored");
    }
    const due = (c) => c.deleted_at && Date.parse(c.deleted_at) <= Date.now() - 7 * 86400000;
    if (fn === "partner_purge_due") return json(res, 200, T.characters.filter(due).slice(0, body.p_limit ?? 50).map((c) => ({ user_id: c.user_id, character_id: c.id, deleted_at: c.deleted_at })));
    // partner_purge: solo retiradas con el plazo vencido y sin archivos; idempotente.
    const c = T.characters.find((x) => x.id === body.p_character && x.user_id === user);
    if (!c || !c.deleted_at) return json(res, 200, "not_found");
    if (!due(c)) return json(res, 200, "not_due");
    if ([...OBJ.keys()].some((k) => k.startsWith(`media/${user}/${c.id}/`) || k.startsWith(`locked/${user}/${c.id}/`))) return json(res, 200, "files_remaining");
    T.characters = T.characters.filter((x) => x.id !== c.id);
    T.conversations = T.conversations.filter((x) => x.character_id !== c.id);
    (S.purged ??= []).push(c.id);
    return json(res, 200, "purged");
  }
  // Tarjetas de contenido bloqueado (0030; lógica real en tests/db/locked-offers.test.sql).
  const orpc = p.match(/^\/rest\/v1\/rpc\/(offer_create|offer_begin|offer_settle)$/);
  if (orpc) {
    if (!admin) return json(res, 401, { message: "permission denied" });
    const b = bill(body.p_user);
    const fn = orpc[1];
    S.offerCalls = (S.offerCalls ?? 0) + 1;
    if (fn === "offer_create") {
      const m = T.messages.find((x) => x.id === body.p_message);
      const conv = m && T.conversations.find((c) => c.id === m.conversation_id);
      if (!m || !conv || conv.user_id !== body.p_user || conv.character_id !== body.p_character || m.role !== "assistant") return json(res, 400, { code: "P0001", message: "not_found" });
      let o = T.content_offers.find((x) => x.message_id === m.id);
      if (!o) { o = { id: crypto.randomUUID(), user_id: body.p_user, character_id: body.p_character, message_id: m.id, kind: body.p_kind, request: body.p_request ?? "", status: "open", attempts: 0, current_key: null, created_at: new Date().toISOString() }; T.content_offers.push(o); }
      return json(res, 200, o.id);
    }
    const o = T.content_offers.find((x) => x.id === body.p_offer && x.user_id === body.p_user);
    const row = (outcome, extra = {}) => [{ outcome, offer_id: o?.id ?? null, message_id: o?.message_id ?? null, character_id: o?.character_id ?? null, kind: o?.kind ?? null, request: o?.request ?? null, hold_id: null, source: null, credits: 0, idempotency_key: null, ...extra }];
    if (fn === "offer_settle") {
      if (!o || o.status === "delivered") return json(res, 200, "unchanged");
      o.status = body.p_delivered ? "delivered" : "open";
      return json(res, 200, o.status);
    }
    // offer_begin: una reserva por intento (la fila de la tarjeta se bloquea en PostgreSQL; aquí el proceso es único).
    if (!o) return json(res, 200, row("not_found"));
    if (o.status === "delivered") return json(res, 200, row("completed", { idempotency_key: o.current_key }));
    if (o.status === "processing" && o.current_key) {
      const h = b.holds.get(o.current_key);
      if (h?.status === "reserved") return json(res, 200, row("in_progress", { hold_id: h.id, source: h.source, credits: h.credits, idempotency_key: o.current_key }));
      if (h?.status === "captured") { o.status = "delivered"; return json(res, 200, row("completed", { hold_id: h.id, idempotency_key: o.current_key })); }
    }
    const key = `offer-${o.id}-${o.attempts + 1}`;
    let r;
    try { r = reserveExplicit(b, o.kind, key, body.p_confirm === true, o.message_id); } catch { return json(res, 500, { code: "XX000", message: "db down" }); }
    if (r.outcome !== "reserved") { o.status = "open"; return json(res, 200, row(r.outcome, { source: r.source, credits: r.credits })); }
    o.status = "processing"; o.attempts++; o.current_key = key;
    return json(res, 200, row("reserved", { hold_id: r.hold_id, source: r.source, credits: r.credits, idempotency_key: key }));
  }
  // Funciones de negocio (emulación mínima; la lógica real está probada en PostgreSQL: tests/db)
  const rpc = p.match(/^\/rest\/v1\/rpc\/(billing_\w+)$/);
  if (rpc) {
    if (!admin) return json(res, 401, { message: "permission denied" });
    const b = bill(body.p_user);
    const fn = rpc[1];
    // 0029: foto/vídeo con la autorización general comprobada en el servidor (misma lógica que billing_reserve).
    if (fn === "billing_reserve_media") {
      if (!(body.p_kind === "photo" || String(body.p_kind).startsWith("video_"))) return json(res, 400, { message: "invalid_kind" });
      body.p_confirm_credits = body.p_confirm_credits === true || b.mediaAuto === true;
      body.__auto = b.mediaAuto === true;
    }
    if (fn === "billing_reserve" || fn === "billing_reserve_media") {
      const prev = b.holds.get(body.p_idempotency_key);
      // Como la migración 0015: una clave usada nunca autoriza otra generación.
      if (prev) {
        const outcome = prev.kind && prev.kind !== body.p_kind ? "key_conflict" : prev.status === "reserved" ? "in_progress" : prev.status === "captured" ? "completed" : "released";
        return json(res, 200, [{ outcome, hold_id: prev.id, source: prev.source, credits: prev.credits, locked: prev.source === "trial_blurred" }]);
      }
      if (FAIL.has("reserve")) return json(res, 500, { code: "XX000", message: "db down" });
      // Orden de 0015: tarifa del catálogo → prueba (solo fotos, sin plan) → cuota del plan → créditos confirmados → difuminada.
      const kind = body.p_kind;
      const price = CATALOG.content_prices.find((x) => x.kind === kind && x.active)?.credits;
      if (!price) return json(res, 200, [{ outcome: "unavailable", hold_id: null, source: null, credits: 0, locked: false }]);
      const counter = kind.startsWith("video") ? "video" : kind;
      const pl = CATALOG.plans.find((x) => x.id === b.plan);
      const mk = (source, credits) => { const h = { id: crypto.randomUUID(), key: body.p_idempotency_key, kind, counter, source, credits, status: "reserved" }; b.holds.set(h.key, h); return h; };
      let h;
      const units = counter === "video" ? price / 5 : 1;
      const allowance = pl ? (counter === "photo" ? pl.monthly_photos : counter === "video" ? pl.monthly_videos : 0) : 0;
      b.used ??= {};
      if (kind === "photo" && !pl && b.visible < 1) { b.visible++; h = mk("trial_visible", 0); }
      else if (pl && (b.used[counter] ?? 0) + units <= allowance) { b.used[counter] = (b.used[counter] ?? 0) + units; h = mk("plan", 0); }
      else if (b.balance - b.reserved >= price) {
        if (!body.p_confirm_credits) return json(res, 200, [{ outcome: "confirmation_required", hold_id: null, source: "credits", credits: price, locked: false }]);
        b.reserved += price; h = mk("credits", price);
      } else if (kind === "photo" && !pl) {
        if (b.blurred < 3) { b.blurred++; h = mk("trial_blurred", 0); }
        else return json(res, 200, [{ outcome: "limit_reached", hold_id: null, source: null, credits: price, locked: false }]);
      } else return json(res, 200, [{ outcome: "insufficient_credits", hold_id: null, source: null, credits: price, locked: false }]);
      return json(res, 200, [{ outcome: "reserved", hold_id: h.id, source: h.source, credits: h.credits, locked: h.source === "trial_blurred" }]);
    }
    if (fn === "billing_reserve_explicit") {
      try { return json(res, 200, [reserveExplicit(b, body.p_kind, body.p_idempotency_key, body.p_confirm_credits === true)]); }
      catch { return json(res, 500, { code: "XX000", message: "db down" }); }
    }
    if (fn === "billing_reserve_voice_explicit") {
      b.voiceReserves++;
      if (FAIL.has("reserve_voice")) return json(res, 500, { code: "XX000", message: "db down" });
      const r = reserveExplicit(b, "audio", body.p_idempotency_key, false, body.p_message ?? null);
      return json(res, 200, [{ outcome: r.outcome, hold_id: r.hold_id, source: r.source, credits: r.credits, kind: "audio" }]);
    }
    // 0022 (emulación mínima; la lógica real se prueba en PostgreSQL: tests/db/voice-billing.test.sql).
    if (fn === "billing_reserve_voice") {
      b.voiceReserves++;
      if (FAIL.has("reserve_voice")) return json(res, 500, { code: "XX000", message: "db down" });
      const kind = "audio"; // 0025: un solo formato de nota de voz (hasta 20 s)
      const prev = b.holds.get(body.p_idempotency_key);
      if (prev) {
        const outcome = prev.kind !== kind ? "key_conflict" : prev.status === "reserved" ? "in_progress" : prev.status === "captured" ? "completed" : "released";
        return json(res, 200, [{ outcome, hold_id: prev.id, source: prev.source, credits: prev.credits, kind, auto_enabled: b.voiceAuto }]);
      }
      const price = CATALOG.content_prices.find((x) => x.kind === "audio" && x.active).credits;
      const mk = (source, credits) => { const h = { id: crypto.randomUUID(), key: body.p_idempotency_key, kind, source, credits, status: "reserved", pending_message_id: body.p_message ?? null }; b.holds.set(h.key, h); return h; };
      let h;
      // Cuota de notas de voz: la fijada en la prueba (/__voice?plan=) o la del plan contratado (Basic 10, Premium 30).
      const pl = planOf(b);
      b.used ??= {};
      if (b.audioPlan > 0) { b.audioPlan--; h = mk("plan", 0); }
      else if (pl && b.audioPlanSet !== true && (b.used.audio ?? 0) < pl.monthly_audio) { b.used.audio = (b.used.audio ?? 0) + 1; h = mk("plan", 0); h.counter = "audio"; }
      else if (b.balance - b.reserved >= price) {
        if (!b.voiceAuto) return json(res, 200, [{ outcome: "confirmation_required", hold_id: null, source: "credits", credits: price, kind, auto_enabled: false }]);
        b.reserved += price; h = mk("credits", price);
      } else return json(res, 200, [{ outcome: "insufficient_credits", hold_id: null, source: null, credits: price, kind, auto_enabled: b.voiceAuto }]);
      return json(res, 200, [{ outcome: "reserved", hold_id: h.id, source: h.source, credits: h.credits, kind, auto_enabled: b.voiceAuto }]);
    }
    if (fn === "billing_set_auto_credits") { b.mediaAuto = body.p_enabled === true; b.voiceAuto = b.mediaAuto; S.autoCalls = (S.autoCalls ?? 0) + 1; return json(res, 200, [{ media_enabled: b.mediaAuto, voice_enabled: b.voiceAuto }]); }
    if (fn === "billing_set_voice_auto") { b.voiceAuto = body.p_enabled === true; return json(res, 200, b.voiceAuto); }
    if (fn === "billing_current_plan") {
      const pl = CATALOG.plans.find((x) => x.id === b.plan);
      b.periodStart ??= new Date(Date.now() - 86400000).toISOString();
      return json(res, 200, pl ? [{ plan_id: pl.id, status: "active", period_start: b.periodStart, period_end: new Date(Date.now() + 29 * 86400000).toISOString(), monthly_photos: pl.monthly_photos, monthly_audio: pl.monthly_audio, monthly_videos: pl.monthly_videos }] : []);
    }
    if (fn === "billing_chat_message") {
      // Como 0010: con plan, uso razonable (sin límite mientras chat_daily_fair_use sea null); sin plan, prueba por cuenta.
      if (b.plan) { b.planChat = (b.planChat ?? 0) + 1; return json(res, 200, [{ outcome: "allowed", used_count: b.planChat, max_allowed: null }]); }
      const lim = TRIAL_CHAT();
      if (b.chatLimit || b.chatCount >= lim) return json(res, 200, [{ outcome: "trial_limit", used_count: Math.max(b.chatCount, lim), max_allowed: lim }]);
      b.chatCount++;
      return json(res, 200, [{ outcome: "allowed", used_count: b.chatCount, max_allowed: lim }]);
    }
    if (fn === "billing_chat_refund") { if (b.plan) b.planChat--; else b.chatCount--; b.chatRefunds++; return json(res, 200, null); }
    // 0016: en el simulador no hay reservas de vídeo que caduquen (probado en PostgreSQL y con Supabase real).
    if (fn === "billing_expire_holds") return json(res, 200, []);
    const hold = [...b.holds.values()].find((h) => h.id === body.p_hold);
    // 0017 (emulación mínima; la lógica real se prueba en PostgreSQL y con Supabase real).
    if (fn === "billing_extend_hold") return json(res, 200, hold?.status ?? "reserved");
    if (fn === "billing_settle_video") {
      if (hold?.status === "reserved") { hold.status = "captured"; hold.message_id = body.p_message ?? null; if (hold.credits) { b.balance -= hold.credits; b.reserved -= hold.credits; } }
      return json(res, 200, hold?.status === "released" ? "released" : "captured");
    }
    if (fn === "billing_bind_message") { if (hold?.status === "reserved") hold.pending_message_id = body.p_message; return json(res, 200, hold?.status === "reserved" ? "bound" : hold?.status ?? "released"); }
    if (fn === "billing_capture" && FAIL.has("capture")) { S.captureFailures = (S.captureFailures ?? 0) + 1; return json(res, 500, { code: "XX000", message: "db down" }); }
    if (fn === "billing_capture") { if (hold?.status === "reserved") { hold.status = "captured"; hold.message_id = body.p_message ?? null; if (hold.credits) { b.balance -= hold.credits; b.reserved -= hold.credits; } } return json(res, 200, hold?.status ?? "captured"); }
    if (fn === "billing_release") {
      if (hold?.status === "reserved") { hold.status = "released"; if (hold.credits) b.reserved -= hold.credits; if (hold.source === "trial_visible") b.visible--; if (hold.source === "trial_blurred") b.blurred--; if (hold.source === "plan" && hold.kind === "audio" && hold.counter !== "audio") b.audioPlan++; if (hold.source === "plan" && hold.counter && b.used) b.used[hold.counter] -= 1; }
      return json(res, 200, hold?.status ?? "released");
    }
    if (fn === "billing_unlock") {
      if (FAIL.has("unlock")) return json(res, 500, { code: "XX000", message: "db down" });
      const m = T.media_items.find((x) => x.id === body.p_media && x.user_id === body.p_user);
      if (!m) return json(res, 200, [{ outcome: "not_found", credits: 0 }]);
      if (!m.locked) return json(res, 200, [{ outcome: "already_unlocked", credits: 0 }]);
      // Como 0008: cuota de fotos del plan → créditos (con confirmación) → sin saldo.
      const price = CATALOG.content_prices.find((x) => x.kind === "photo").credits;
      const pl = CATALOG.plans.find((x) => x.id === b.plan);
      b.used ??= {};
      if (pl && (b.used.photo ?? 0) < pl.monthly_photos) { b.used.photo = (b.used.photo ?? 0) + 1; m.locked = false; return json(res, 200, [{ outcome: "unlocked", credits: 0 }]); }
      if (b.balance - b.reserved < price) return json(res, 200, [{ outcome: "insufficient_credits", credits: price }]);
      if (!body.p_confirm_credits) return json(res, 200, [{ outcome: "confirmation_required", credits: price }]);
      m.locked = false; b.balance -= price; b.unlocks = (b.unlocks ?? 0) + 1;
      return json(res, 200, [{ outcome: "unlocked", credits: price }]);
    }
    if (fn === "billing_portrait_attempt") return json(res, 200, [{ outcome: "allowed", used_count: 1, used: 1, max_allowed: 50 }]);
    // Intento de retrato devuelto (bloqueo o fallo): se cuenta para comprobar que un error no gasta el intento.
    if (fn === "billing_portrait_refund") { S.portraitRefunds = (S.portraitRefunds ?? 0) + 1; return json(res, 200, null); }
    return json(res, 200, null);
  }
  // Tablas
  if (p === "/rest/v1/media_provenance" && req.method === "POST") {
    if (!admin) return json(res, 403, { message: "permission denied for table media_provenance" });
    if (FAIL.has("provenance_insert")) return json(res, 500, { code: "XX000", message: "db down" });
    const rows = Array.isArray(body) ? body : [body];
    if (rows.some((r) => T.media_provenance.some((x) => x.bucket === r.bucket && x.path === r.path))) return json(res, 409, { code: "23505", message: "duplicate key" });
    if (rows.some((r) => !/^[0-9a-f]{64}$/.test(r.sha256) || !r.path.startsWith(r.user_id + "/"))) return json(res, 400, { code: "23514", message: "check violation" });
    T.media_provenance.push(...rows.map((r) => ({ id: crypto.randomUUID(), checking_until: null, ...r })));
    return json(res, 201, []);
  }
  // Catálogo público y estado de la prueba / suscripción del usuario (lectura).
  const cat = p.match(/^\/rest\/v1\/(plans|credit_packs|content_prices|app_settings)$/);
  if (cat && req.method === "GET") { if (FAIL.has("catalog")) return json(res, 500, { code: "XX000", message: "db down" }); return json(res, 200, filterRows(CATALOG[cat[1]], url)); }
  if (p === "/rest/v1/trial_state" && req.method === "GET") {
    const rows = [...B.entries()].map(([user_id, b]) => ({ user_id, chat_messages_used: b.chatCount, visible_photos_used: b.visible, blurred_photos_used: b.blurred }));
    return json(res, 200, filterRows(admin ? rows : rows.filter((r) => r.user_id === uid), url));
  }
  if (p === "/rest/v1/subscriptions" && req.method === "GET") {
    const rows = [...B.entries()].filter(([, b]) => b.sub || b.plan).map(([user_id, b]) => b.sub ?? ({ user_id, plan_id: b.plan, status: "active", current_period_start: new Date(Date.now() - 86400000).toISOString(), current_period_end: new Date(Date.now() + 29 * 86400000).toISOString(), cancel_at_period_end: false }));
    return json(res, 200, filterRows(admin ? rows : rows.filter((r) => r.user_id === uid), url));
  }
  if (p === "/rest/v1/usage_counters" && req.method === "GET") {
    const rows = [...B.entries()].flatMap(([user_id, b]) => Object.entries(b.used ?? {}).map(([kind, used]) => ({ user_id, period_start: (b.periodStart ??= new Date(Date.now() - 86400000).toISOString()), kind, used })));
    return json(res, 200, filterRows(admin ? rows : rows.filter((r) => r.user_id === uid), url).map(({ kind, used }) => ({ kind, used })));
  }
  if (p === "/rest/v1/wallets" && req.method === "GET") {
    const rows = [...B.entries()].map(([user_id, b]) => ({ user_id, balance: b.balance, reserved: b.reserved, voice_auto_credits: b.voiceAuto, media_auto_credits: b.mediaAuto === true }));
    return json(res, 200, filterRows(admin ? rows : rows.filter((r) => r.user_id === uid), url));
  }
  const tm = p.match(/^\/rest\/v1\/(characters|conversations|messages|media_items|content_offers)$/);
  if (tm) {
    const name = tm[1];
    // Error interno de Postgres simulado (S-8: su texto nunca debe llegar al usuario).
    if (FAIL.has(`table:${name}`)) return json(res, 500, { code: "42P01", message: `relation "public.${name}_secreto" does not exist`, details: "pg internal detail", hint: null });
    if (req.method === "GET") {
      let rows = filterRows(visible(T[name]), url);
      if (name === "conversations" && (url.searchParams.get("select") ?? "").includes("character:")) rows = rows.map((c) => ({ ...c, character: T.characters.find((x) => x.id === c.character_id) }));
      // Sin `order` explícito, los más recientes primero; con `order`, el de la consulta (como PostgREST).
      if (name === "messages" && !url.searchParams.get("order")) rows = [...rows].sort((a, b2) => (a.created_at < b2.created_at ? 1 : -1));
      if (wantsObject(req)) return rows.length === 1 ? json(res, 200, rows[0]) : json(res, 406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" });
      return json(res, 200, rows);
    }
    if (req.method === "POST") {
      if (!admin) return json(res, 403, { message: "new row violates row-level security policy" });
      const rows = (Array.isArray(body) ? body : [body]).map((r) => ({ id: r.id ?? crypto.randomUUID(), created_at: r.created_at ?? new Date().toISOString(), ...r }));
      if (name === "messages" && rows.some((r) => T.messages.some((m) => m.id === r.id))) return json(res, 409, { code: "23505", message: "duplicate key" });
      T[name].push(...rows);
      return wantsObject(req) ? json(res, 201, rows[0]) : json(res, 201, rows);
    }
    if (req.method === "PATCH") {
      if (!admin) return json(res, 200, []);
      const rows = filterRows(T[name], url);
      rows.forEach((r) => Object.assign(r, body));
      return wantsObject(req) ? json(res, 200, rows[0]) : json(res, 200, rows);
    }
    if (req.method === "DELETE") { const rows = filterRows(admin ? T[name] : [], url); T[name] = T[name].filter((r) => !rows.includes(r)); return json(res, 200, rows); }
  }
  return false;
}

const LATENCY_MS = Number(process.env.FAKE_LATENCY_MS ?? 0) || 0;

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const buf = Buffer.concat(chunks);
  const isJson = (req.headers["content-type"] ?? "").includes("json");
  const raw = isJson ? buf.toString() : buf.toString("latin1");
  let body = {};
  if (isJson && raw) { try { body = JSON.parse(raw); } catch { body = {}; } }
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = url.pathname;
  S.calls.push(`${req.method} ${p}${url.search.includes("grant_type") ? url.search : ""}`);
  // Latencia de red simulada (FAKE_LATENCY_MS, p. ej. 90 ≈ una función en Washington contra Supabase en Fráncfort).
  // No afecta a los controles de las pruebas (/__…).
  if (LATENCY_MS > 0 && !p.startsWith("/__")) await new Promise((r) => setTimeout(r, LATENCY_MS));

  // ---- controles de la prueba
  if (p === "/__acceptances") return json(res, 200, (S.acceptances ?? []).filter((a) => !url.searchParams.get("user") || a.user_id === url.searchParams.get("user")));
  if (p === "/__state") return json(res, 200, { portraitRefunds: S.portraitRefunds ?? 0, captureFailures: S.captureFailures ?? 0, claims: S.claims ?? 0, provenanceRpc: S.provenanceRpc ?? 0, users: [...S.users.values()], partners: [...S.partners], calls: S.calls, codes: Object.fromEntries([...S.codes].map(([k, v]) => [k, v.code])) });
  if (p === "/__partner") {
    const user = url.searchParams.get("user");
    S.partners.add(user);
    T.characters.push({ id: crypto.randomUUID(), user_id: user, name: "Lucy", appearance: "Mujer morena", age: 30, portrait_path: "", voice_id: "f-calida", created_at: new Date().toISOString() });
    return json(res, 200, {});
  }
  if (p === "/__google-email") { S.googleEmail = url.searchParams.get("email"); return json(res, 200, {}); }

  // ---- Auth
  if (p === "/auth/v1/otp" && req.method === "POST") {
    const email = String(body.email ?? "").toLowerCase();
    const prev = S.codes.get(email);
    if (prev && Date.now() - prev.at < RESEND_MS) return authError(res, 429, "over_email_send_rate_limit", "For security purposes, you can only request this after 2 seconds.");
    S.codes.set(email, { code: String(crypto.randomInt(0, 1e6)).padStart(6, "0"), at: Date.now(), expired: email.startsWith("caduca") });
    return json(res, 200, {});
  }
  if (p === "/auth/v1/verify" && req.method === "POST") {
    const email = String(body.email ?? "").toLowerCase();
    const c = S.codes.get(email);
    if (!c || c.code !== body.token || c.expired) return authError(res, 403, "otp_expired", "Token has expired or is invalid");
    S.codes.delete(email);
    return json(res, 200, session(userFor(email, "email")));
  }
  if (p === "/auth/v1/user" && req.method === "GET") {
    const u = userFromAuth(req);
    return u ? json(res, 200, session(u).user) : authError(res, 401, "bad_jwt", "invalid JWT");
  }
  if (p === "/auth/v1/logout") {
    const t = (req.headers.authorization ?? "").replace(/^Bearer /, "");
    S.sessions.delete(t);
    return json(res, 204);
  }
  if (p === "/auth/v1/authorize") {
    // «Google» simulado: consiente al instante y vuelve con un código PKCE.
    const code = crypto.randomUUID();
    S.pkce.set(code, { challenge: url.searchParams.get("code_challenge"), provider: url.searchParams.get("provider") });
    const back = new URL(url.searchParams.get("redirect_to"));
    back.searchParams.set("code", code);
    res.writeHead(302, { Location: back.toString() });
    return res.end();
  }
  if (p === "/auth/v1/token" && url.searchParams.get("grant_type") === "pkce") {
    const entry = S.pkce.get(body.auth_code);
    const ok = entry && crypto.createHash("sha256").update(body.code_verifier ?? "").digest("base64url") === entry.challenge;
    if (!ok) return authError(res, 400, "bad_code_verifier", "code challenge does not match previously saved code verifier");
    S.pkce.delete(body.auth_code);
    return json(res, 200, session(userFor(S.googleEmail, entry.provider)));
  }
  if (p === "/auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token") {
    const id = S.sessions.get(`r:${body.refresh_token}`);
    const u = [...S.users.values()].find((x) => x.id === id);
    return u ? json(res, 200, session(u)) : authError(res, 400, "refresh_token_not_found", "Invalid Refresh Token");
  }

  // ---- Auth (administración, solo con la clave de servicio): leer y borrar una cuenta.
  const am = p.match(/^\/auth\/v1\/admin\/users\/([0-9a-f-]+)$/);
  if (am) {
    if ((req.headers.authorization ?? "") !== "Bearer fake-service") return authError(res, 401, "not_admin", "User not allowed");
    const usr = [...S.users.values()].find((x) => x.id === am[1]);
    if (!usr) return authError(res, 404, "user_not_found", "User not found");
    if (req.method === "DELETE") {
      S.users.delete(usr.email);
      for (const [k, v] of S.sessions) if (v === usr.id) S.sessions.delete(k);
      S.outbox = (S.outbox ?? []).filter((r) => r.user_id !== usr.id); // on delete cascade
      S.customers = (S.customers ?? []).filter((r) => r.user_id !== usr.id);
      (S.deletedUsers ??= []).push(usr.id);
      return json(res, 200, {});
    }
    return json(res, 200, session(usr).user);
  }

  // ---- REST mínimo (RLS simulado: solo los datos del usuario del token; la clave de servicio lo ve todo)
  const u = userFromAuth(req);
  const admin = (req.headers.authorization ?? "") === "Bearer fake-service";
  const ext = await extended(req, res, url, p, raw, body, u, admin);
  if (ext !== false) return;
  if (p === "/rest/v1/rpc/record_age_verification") return u ? json(res, 204) : json(res, 401, { message: "JWT required" });
  // moderation_events (0001/0002): el usuario solo inserta las suyas; leerlas solo con la clave de servicio (sin políticas de lectura).
  if (p === "/rest/v1/moderation_events" && req.method === "POST") {
    const rows = Array.isArray(body) ? body : [body];
    if (!u || !rows.every((r) => r.user_id === u.id)) return json(res, 403, { message: "new row violates row-level security policy" });
    for (const r of rows) (S.moderation ??= []).push({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...r });
    return json(res, 201, []);
  }
  if (p === "/rest/v1/moderation_events" && req.method === "GET") return json(res, 200, admin ? filterRows(S.moderation ?? [], url) : []);
  if (p === "/rest/v1/legal_acceptances" && req.method === "POST") {
    const rows = Array.isArray(body) ? body : [body];
    const okRows = u && rows.every((r) => r.user_id === u.id);
    if (okRows) for (const r of rows) if (!(S.acceptances ??= []).some((a) => a.user_id === r.user_id && a.document === r.document && a.version === r.version)) S.acceptances.push(r);
    return okRows ? json(res, 201, []) : json(res, 403, { message: "new row violates row-level security policy" });
  }
  if (p === "/rest/v1/characters" && req.method === "GET") return json(res, 200, u && S.partners.has(u.id) ? [{ id: "c-" + u.id }] : []);
  if (p.startsWith("/rest/v1/")) return json(res, 200, []);
  json(res, 404, { message: `fake: ${p}` });
}).listen(PORT, () => console.log(`fake supabase on ${PORT}`));
