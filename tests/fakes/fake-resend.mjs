// Resend SIMULADO (POST /emails) para pruebas locales: no envía nada. Reproduce el comportamiento documentado:
// autenticación Bearer, `Idempotency-Key` (misma clave y mismo contenido → mismo id sin segundo envío; misma clave con
// otro contenido → 409 invalid_idempotent_request) y errores controlables (429/500/422/red).
// NO sustituye a la validación contra Resend real (dominio, entregabilidad, renderizado en clientes de correo).
// Uso: node tests/fakes/fake-resend.mjs <puerto>
import http from "node:http";
import crypto from "node:crypto";

const PORT = Number(process.argv[2] ?? 3906);
const S = { sends: [], requests: 0, keys: new Map(), fail: [] };
const json = (res, status, body, headers = {}) => { res.writeHead(status, { "Content-Type": "application/json", ...headers }); res.end(JSON.stringify(body)); };

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString();
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = url.pathname;

  if (p === "/__state") return json(res, 200, { requests: S.requests, sends: S.sends });
  if (p === "/__reset") { S.sends = []; S.requests = 0; S.keys.clear(); S.fail = []; return json(res, 200, {}); }
  // /__fail?status=500&times=2[&name=...] | status=drop (cierra la conexión) | status=0 para limpiar
  if (p === "/__fail") {
    const status = url.searchParams.get("status");
    if (status === "0") S.fail = [];
    else for (let i = 0; i < Number(url.searchParams.get("times") ?? 1); i++) S.fail.push({ status, name: url.searchParams.get("name") ?? "application_error" });
    return json(res, 200, S.fail);
  }

  if (p === "/emails" && req.method === "POST") {
    S.requests++;
    if (!/^Bearer re_\w+/.test(req.headers.authorization ?? "")) return json(res, 401, { statusCode: 401, name: "missing_api_key", message: "Missing API key" });
    const f = S.fail.shift();
    if (f?.status === "drop") return req.socket.destroy();
    if (f) return json(res, Number(f.status), { statusCode: Number(f.status), name: f.name, message: "simulated" }, f.status === "429" ? { "retry-after": "1" } : {});
    let body;
    try { body = JSON.parse(raw); } catch { return json(res, 422, { statusCode: 422, name: "validation_error", message: "invalid json" }); }
    if (!body.from || !Array.isArray(body.to) || !body.subject || !body.html) return json(res, 422, { statusCode: 422, name: "validation_error", message: "missing fields" });
    const key = req.headers["idempotency-key"];
    const hash = crypto.createHash("sha256").update(raw).digest("hex");
    if (key) {
      const prev = S.keys.get(key);
      if (prev && prev.hash !== hash) return json(res, 409, { statusCode: 409, name: "invalid_idempotent_request", message: "Same idempotency key used with a different request payload" });
      if (prev) return json(res, 200, { id: prev.id });
    }
    const id = crypto.randomUUID();
    if (key) S.keys.set(key, { id, hash });
    S.sends.push({ id, at: Date.now(), key: key ?? null, from: body.from, to: body.to, reply_to: body.reply_to, subject: body.subject, html: body.html, text: body.text, tags: body.tags ?? [] });
    return json(res, 200, { id });
  }
  json(res, 404, { statusCode: 404, name: "not_found", message: p });
}).listen(PORT, () => console.log(`fake resend on ${PORT}`));
