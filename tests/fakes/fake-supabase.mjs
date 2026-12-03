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
const S = { users: new Map(), codes: new Map(), sessions: new Map(), pkce: new Map(), partners: new Set(), calls: [], googleEmail: "google.user@test.local" };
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

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString();
  const body = raw && raw.startsWith("{") || raw.startsWith("[") ? JSON.parse(raw) : {};
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = url.pathname;
  S.calls.push(`${req.method} ${p}${url.search.includes("grant_type") ? url.search : ""}`);

  // ---- controles de la prueba
  if (p === "/__state") return json(res, 200, { users: [...S.users.values()], partners: [...S.partners], calls: S.calls, codes: Object.fromEntries([...S.codes].map(([k, v]) => [k, v.code])) });
  if (p === "/__partner") { S.partners.add(url.searchParams.get("user")); return json(res, 200, {}); }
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

  // ---- REST mínimo (RLS simulado: solo los datos del usuario del token)
  const u = userFromAuth(req);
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
