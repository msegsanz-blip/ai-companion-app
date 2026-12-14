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
const T = { characters: [], conversations: [], messages: [], media_items: [], media_provenance: [] };
const FAIL = new Set(); // fallos simulados: provenance_insert | provenance_rpc | download
const OBJ = new Map(); // "bucket/path" -> { bytes, mime }
const B = new Map(); // usuario -> { visible, blurred, balance, reserved, holds: Map }
const bill = (id) => { if (!B.has(id)) B.set(id, { visible: 0, blurred: 0, balance: 0, reserved: 0, holds: new Map(), audioPlan: 0, voiceAuto: false, chatLimit: false, chatCount: 0, chatRefunds: 0, voiceReserves: 0, plan: null }); return B.get(id); };
// Catálogo comercial con los valores de las migraciones 0008/0019 (sin inventar precios): planes, packs, tarifas y ajustes.
const CATALOG = {
  plans: [
    { id: "basic", name: "Basic", price_cents: 999, currency: "EUR", monthly_photos: 30, monthly_audio: 0, monthly_videos: 0, max_partners: 2, chat_daily_fair_use: null, active: true },
    { id: "premium", name: "Premium", price_cents: 1999, currency: "EUR", monthly_photos: 60, monthly_audio: 30, monthly_videos: 5, max_partners: 3, chat_daily_fair_use: null, active: true },
  ],
  credit_packs: [
    { id: "pack_10", price_cents: 1000, currency: "EUR", credits: 50, active: true, sort: 1 },
    { id: "pack_20", price_cents: 2000, currency: "EUR", credits: 110, active: true, sort: 2 },
    { id: "pack_50", price_cents: 5000, currency: "EUR", credits: 300, active: true, sort: 3 },
  ],
  content_prices: [
    { kind: "photo", credits: 1, active: true }, { kind: "audio", credits: 1, active: true }, { kind: "audio_long", credits: 2, active: true },
    { kind: "video_5s", credits: 5, active: true }, { kind: "video_10s", credits: 10, active: false }, { kind: "video_15s", credits: 15, active: false },
  ],
  app_settings: [
    { key: "trial.visible_photos", value: 1 }, { key: "trial.blurred_photos", value: 3 }, { key: "trial.chat_messages", value: 50 },
    { key: "partners.trial_max", value: 1 }, { key: "portrait.max_generations", value: 5 }, { key: "audio.long_threshold_chars", value: 600 },
  ],
};
const TRIAL_CHAT = () => CATALOG.app_settings.find((x) => x.key === "trial.chat_messages").value;
const ownerOf = (row) => row.user_id ?? T.conversations.find((c) => c.id === row.conversation_id)?.user_id;
function filterRows(rows, url) {
  let out = rows;
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
    if (v.startsWith("eq.")) out = out.filter((r) => String(r[k]) === v.slice(3));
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
  const visible = (rows) => (admin ? rows : rows.filter((r) => ownerOf(r) === uid));
  // Controles de la prueba
  // Límite de parejas activas del plan para un usuario (por defecto 1); el máximo por cuenta es 3 (como 0019).
  if (p === "/__partnerlimit") { (S.partnerLimit ??= {})[url.searchParams.get("user")] = Number(url.searchParams.get("limit")); return json(res, 200, S.partnerLimit); }
  if (p === "/__seed") {
    const user = body.user ?? url.searchParams.get("user");
    const portrait = Buffer.from(body.portrait ?? "", "base64");
    const cid = crypto.randomUUID();
    T.characters.push({ id: cid, user_id: user, name: body.name ?? "Lucy", appearance: "Mujer morena de pelo ondulado y ojos verdes", age: 30, portrait_path: `${user}/${cid}/portrait.webp`, voice_id: "f-calida", active: body.active !== false, last_used_at: new Date().toISOString(), created_at: new Date().toISOString() });
    T.conversations.push({ id: crypto.randomUUID(), user_id: user, character_id: cid, memory: [], created_at: new Date().toISOString() });
    OBJ.set(`media/${user}/${cid}/portrait.webp`, { bytes: portrait, mime: "image/webp" });
    S.partners.add(user);
    return json(res, 200, { character: cid });
  }
  if (p === "/__credits") { bill(url.searchParams.get("user")).balance += Number(url.searchParams.get("n")); return json(res, 200, bill(url.searchParams.get("user"))); }
  // Bloque C: notas de voz incluidas (Premium) restantes y límite de mensajes de la prueba.
  if (p === "/__voice") { const b = bill(url.searchParams.get("user")); if (url.searchParams.has("plan")) b.audioPlan = Number(url.searchParams.get("plan")); if (url.searchParams.has("auto")) b.voiceAuto = url.searchParams.get("auto") === "1"; return json(res, 200, { ...b, holds: [...b.holds.values()] }); }
  // Reserva de voz huérfana (petición anterior cortada antes de guardar): la clave queda «en curso» hasta caducar.
  if (p === "/__hold") { const b = bill(url.searchParams.get("user")); const h = { id: crypto.randomUUID(), key: url.searchParams.get("key"), kind: "audio", source: "credits", credits: 1, status: "reserved" }; b.holds.set(h.key, h); return json(res, 200, h); }
  // Fase 2 UX: plan activo del usuario (none | basic | premium), mensajes de prueba usados y catálogo caído.
  if (p === "/__usage") { const b = bill(url.searchParams.get("user")); b.used ??= {}; for (const k of ["photo", "video"]) if (url.searchParams.has(k)) b.used[k] = Number(url.searchParams.get(k)); return json(res, 200, b.used); }
  if (p === "/__plan") { const b = bill(url.searchParams.get("user")); const id = url.searchParams.get("id"); b.plan = id === "none" ? null : id; return json(res, 200, { plan: b.plan }); }
  if (p === "/__trial") { const b = bill(url.searchParams.get("user")); if (url.searchParams.has("chat")) b.chatCount = Number(url.searchParams.get("chat")); if (url.searchParams.has("visible")) b.visible = Number(url.searchParams.get("visible")); return json(res, 200, { chat: b.chatCount, limit: TRIAL_CHAT() }); }
  if (p === "/__chatlimit") { const b = bill(url.searchParams.get("user")); b.chatLimit = url.searchParams.get("on") === "1"; return json(res, 200, { chatLimit: b.chatLimit }); }
  if (p === "/__billing") { const b = bill(url.searchParams.get("user")); return json(res, 200, { ...b, holds: [...b.holds.values()] }); }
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
    const path = `${conv.user_id}/${body.character}/${id}.webp`;
    OBJ.set(`media/${path}`, { bytes: Buffer.from(body.image, "base64"), mime: "image/webp" });
    T.messages.push({ id, conversation_id: conv.id, role: "assistant", kind: "image", content: body.caption ?? "Foto antigua", media_path: path, status: "ready", created_at: new Date().toISOString() });
    if (body.provenance) T.media_provenance.push({ id: crypto.randomUUID(), user_id: conv.user_id, character_id: body.character, source: "chat_photo", bucket: "media", path, sha256: crypto.createHash("sha256").update(Buffer.from(body.image, "base64")).digest("hex"), mime: "image/webp", validation: body.provenance, checking_until: null, message_id: id, media_item_id: null });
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
    if (mode === "sign/" && req.method === "GET") { const o = OBJ.get(key); if (!o) return json(res, 404, {}); res.writeHead(200, { "Content-Type": o.mime }); return res.end(o.bytes); }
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
  if (p === "/__conversations") return json(res, 200, T.conversations.filter((c) => !url.searchParams.get("user") || c.user_id === url.searchParams.get("user")));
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
  // Parejas (0019, emulación mínima: plan de prueba con 1 activa; la lógica real está probada en PostgreSQL: tests/db)
  const prpc = p.match(/^\/rest\/v1\/rpc\/(partners_state|partner_access|partner_can_create|partner_create|partner_update)$/);
  if (prpc) {
    if (!admin) return json(res, 401, { message: "permission denied" });
    const mine = T.characters.filter((c) => c.user_id === body.p_user);
    const planLimit = S.partnerLimit?.[body.p_user] ?? 1;
    const verdict = () => (mine.length >= 3 ? "account_limit" : mine.filter((c) => c.active !== false).length >= planLimit ? "plan_limit" : "allowed");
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
    if (prpc[1] === "partners_state") return json(res, 200, [{ plan_limit: planLimit, account_max: 3, held: mine.length, active_count: mine.filter((c) => c.active !== false).length }]);
    const c = mine.find((x) => x.id === body.p_character);
    if (c && body.p_touch) c.last_used_at = new Date().toISOString();
    return json(res, 200, !c ? "not_found" : c.active === false ? "blocked" : "active");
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
  // Funciones de negocio (emulación mínima; la lógica real está probada en PostgreSQL: tests/db)
  const rpc = p.match(/^\/rest\/v1\/rpc\/(billing_\w+)$/);
  if (rpc) {
    if (!admin) return json(res, 401, { message: "permission denied" });
    const b = bill(body.p_user);
    const fn = rpc[1];
    if (fn === "billing_reserve") {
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
    // 0022 (emulación mínima; la lógica real se prueba en PostgreSQL: tests/db/voice-billing.test.sql).
    if (fn === "billing_reserve_voice") {
      b.voiceReserves++;
      if (FAIL.has("reserve_voice")) return json(res, 500, { code: "XX000", message: "db down" });
      const kind = body.p_chars >= 600 ? "audio_long" : "audio";
      const prev = b.holds.get(body.p_idempotency_key);
      if (prev) {
        const outcome = prev.kind !== kind ? "key_conflict" : prev.status === "reserved" ? "in_progress" : prev.status === "captured" ? "completed" : "released";
        return json(res, 200, [{ outcome, hold_id: prev.id, source: prev.source, credits: prev.credits, kind, auto_enabled: b.voiceAuto }]);
      }
      const price = kind === "audio_long" ? 2 : 1;
      const mk = (source, credits) => { const h = { id: crypto.randomUUID(), key: body.p_idempotency_key, kind, source, credits, status: "reserved", pending_message_id: body.p_message ?? null }; b.holds.set(h.key, h); return h; };
      let h;
      if (b.audioPlan > 0) { b.audioPlan--; h = mk("plan", 0); }
      else if (b.balance - b.reserved >= price) {
        if (!b.voiceAuto) return json(res, 200, [{ outcome: "confirmation_required", hold_id: null, source: "credits", credits: price, kind, auto_enabled: false }]);
        b.reserved += price; h = mk("credits", price);
      } else return json(res, 200, [{ outcome: "insufficient_credits", hold_id: null, source: null, credits: price, kind, auto_enabled: b.voiceAuto }]);
      return json(res, 200, [{ outcome: "reserved", hold_id: h.id, source: h.source, credits: h.credits, kind, auto_enabled: b.voiceAuto }]);
    }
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
      if (hold?.status === "reserved") { hold.status = "released"; if (hold.credits) b.reserved -= hold.credits; if (hold.source === "trial_visible") b.visible--; if (hold.source === "trial_blurred") b.blurred--; if (hold.source === "plan" && hold.kind?.startsWith("audio")) b.audioPlan++; if (hold.source === "plan" && hold.counter && b.used) b.used[hold.counter] -= hold.counter === "video" ? hold.credits / 5 || 1 : 1; }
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
    const rows = [...B.entries()].filter(([, b]) => b.plan).map(([user_id, b]) => ({ user_id, plan_id: b.plan, status: "active", current_period_start: new Date(Date.now() - 86400000).toISOString(), current_period_end: new Date(Date.now() + 29 * 86400000).toISOString(), cancel_at_period_end: false }));
    return json(res, 200, filterRows(admin ? rows : rows.filter((r) => r.user_id === uid), url));
  }
  if (p === "/rest/v1/usage_counters" && req.method === "GET") {
    const rows = [...B.entries()].flatMap(([user_id, b]) => Object.entries(b.used ?? {}).map(([kind, used]) => ({ user_id, period_start: (b.periodStart ??= new Date(Date.now() - 86400000).toISOString()), kind, used })));
    return json(res, 200, filterRows(admin ? rows : rows.filter((r) => r.user_id === uid), url).map(({ kind, used }) => ({ kind, used })));
  }
  if (p === "/rest/v1/wallets" && req.method === "GET") {
    const rows = [...B.entries()].map(([user_id, b]) => ({ user_id, balance: b.balance, reserved: b.reserved, voice_auto_credits: b.voiceAuto }));
    return json(res, 200, filterRows(admin ? rows : rows.filter((r) => r.user_id === uid), url));
  }
  const tm = p.match(/^\/rest\/v1\/(characters|conversations|messages|media_items)$/);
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

  // ---- controles de la prueba
  if (p === "/__state") return json(res, 200, { captureFailures: S.captureFailures ?? 0, claims: S.claims ?? 0, provenanceRpc: S.provenanceRpc ?? 0, users: [...S.users.values()], partners: [...S.partners], calls: S.calls, codes: Object.fromEntries([...S.codes].map(([k, v]) => [k, v.code])) });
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

  // ---- REST mínimo (RLS simulado: solo los datos del usuario del token; la clave de servicio lo ve todo)
  const u = userFromAuth(req);
  const admin = (req.headers.authorization ?? "") === "Bearer fake-service";
  const ext = await extended(req, res, url, p, raw, body, u, admin);
  if (ext !== false) return;
  if (p === "/rest/v1/rpc/record_age_verification") return u ? json(res, 204) : json(res, 401, { message: "JWT required" });
  if (p === "/rest/v1/legal_acceptances" && req.method === "POST") {
    const rows = Array.isArray(body) ? body : [body];
    const okRows = u && rows.every((r) => r.user_id === u.id);
    return okRows ? json(res, 201, []) : json(res, 403, { message: "new row violates row-level security policy" });
  }
  if (p === "/rest/v1/characters" && req.method === "GET") return json(res, 200, u && S.partners.has(u.id) ? [{ id: "c-" + u.id }] : []);
  if (p.startsWith("/rest/v1/")) return json(res, 200, []);
  json(res, 404, { message: `fake: ${p}` });
}).listen(PORT, () => console.log(`fake supabase on ${PORT}`));
