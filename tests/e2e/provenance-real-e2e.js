// E2E de la procedencia de imágenes para vídeo (0020 + 0021) contra el SUPABASE REAL de Kascai, con la app real en local
// y Venice SIMULADO (tests/fakes/fake-venice-mod.mjs: ningún crédito de Venice). Cuenta de prueba
// kascai-e2e+prov-…@example.com creada aquí y eliminada al final con sus archivos (solo datos de esta prueba).
// Requiere SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY y SUPABASE_ANON_KEY (nunca se imprimen).
// Uso: node tests/e2e/provenance-real-e2e.js [http://localhost:3100] [http://127.0.0.1:3903]
const { request } = require("playwright");
const crypto = require("crypto");
const BASE = process.argv[2] ?? "http://localhost:3100";
const FAKE = (process.argv[3] ?? "http://127.0.0.1:3903") + "/api/v1";
const SB = process.env.SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON = process.env.SUPABASE_ANON_KEY;
if (!SB || !SERVICE || !ANON) throw new Error("faltan variables de Supabase");
const admin = (path, init = {}) => fetch(SB + path, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
const asUser = (token, path, init = {}) => fetch(SB + path, { ...init, headers: { apikey: ANON, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const fakeState = async () => (await fetch(`${FAKE}/__state`)).json();
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
let uid;
let payIds = [];

const accessToken = async (api) => {
  const c = (await api.storageState()).cookies.filter((x) => /^sb-.*-auth-token(\.\d+)?$/.test(x.name)).sort((a, b) => a.name.localeCompare(b.name));
  let raw = c.map((x) => x.value).join("");
  if (raw.startsWith("base64-")) raw = Buffer.from(raw.slice(7), "base64").toString();
  return JSON.parse(raw).access_token;
};

(async () => {
  try {
    const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin } });
    await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
    const email = `kascai-e2e+prov-${crypto.randomBytes(4).toString("hex")}@example.com`;
    const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
    uid = link.id ?? link.user?.id;
    const v = await api.post("/api/auth/verify", { data: { email, code: link.email_otp ?? link.properties?.email_otp, acceptTerms: true } });
    check("cuenta de prueba creada e iniciada", v.status() === 200 && !!uid);
    const token = await accessToken(api);

    // Retrato y pareja.
    const character = { name: "Lucy", appearance: "Mujer morena de pelo ondulado y ojos verdes, sonrisa cálida", age: 30, identity: "woman" };
    const gen = await (await api.post("/api/companion/portrait", { data: character })).json();
    const cj = await (await api.post("/api/companion", { data: { ...character, portrait: gen.image, token: gen.token, voiceId: gen.voice?.id } })).json();
    const PID = cj.partnerId;
    const prov = async () => (await admin(`/rest/v1/media_provenance?user_id=eq.${uid}&select=*&order=created_at`)).json();
    let rows = await prov();
    const pRow = rows.find((r) => r.source === "portrait" && r.character_id === PID);
    check("retrato: procedencia registrada como validada con el hash exacto", pRow?.validation === "verified" && pRow.sha256 === sha(Buffer.from(gen.image.split(",")[1], "base64")) && pRow.path.startsWith(`${uid}/${PID}/`), JSON.stringify(pRow && { v: pRow.validation, path: pRow.path.split("/").pop() }));

    // El navegador no puede leer ni escribir el registro, ni llamar a sus funciones (RLS + permisos).
    const r1 = await asUser(token, `/rest/v1/media_provenance?select=id`);
    const b1 = await r1.json().catch(() => null);
    check("navegador: sin lectura de media_provenance", r1.status >= 400 || (Array.isArray(b1) && b1.length === 0), String(r1.status));
    const r2 = await asUser(token, `/rest/v1/media_provenance`, { method: "POST", body: JSON.stringify({ user_id: uid, character_id: PID, source: "portrait", bucket: "media", path: `${uid}/x.webp`, sha256: "a".repeat(64), mime: "image/webp", validation: "verified" }) });
    check("navegador: no puede insertar registros", r2.status >= 400, String(r2.status));
    const r3 = await asUser(token, `/rest/v1/rpc/media_provenance_claim`, { method: "POST", body: JSON.stringify({ p_user: uid, p_id: pRow?.id, p_sha256: pRow?.sha256 }) });
    check("navegador: no puede usar las funciones de procedencia", r3.status >= 400, String(r3.status));

    // 0020: el usuario ya no puede subir ni borrar en Storage con su sesión.
    const up = await asUser(token, `/storage/v1/object/media/${uid}/${PID}/portrait.webp`, { method: "POST", headers: { "Content-Type": "image/webp", "x-upsert": "true" }, body: Buffer.from("RIFF0000WEBPfalso") });
    check("Storage: el usuario no puede sustituir su retrato", up.status >= 400, String(up.status));
    const del = await asUser(token, `/storage/v1/object/media`, { method: "DELETE", body: JSON.stringify({ prefixes: [`${uid}/${PID}/portrait.webp`] }) });
    const delBody = await del.json().catch(() => []);
    const still = await admin(`/storage/v1/object/media/${uid}/${PID}/portrait.webp`);
    check("Storage: el usuario no puede borrar su retrato", still.status === 200 && sha(Buffer.from(await still.arrayBuffer())) === pRow?.sha256 && !(Array.isArray(delBody) && delBody.length), `${del.status}`);

    // Créditos de prueba (función de compra sandbox, solo para esta cuenta).
    for (let i = 0; i < 2; i++) await admin("/rest/v1/rpc/billing_grant_purchase", { method: "POST", body: JSON.stringify({ p_user: uid, p_provider: "sandbox-e2e", p_ref: `e2e-${crypto.randomUUID()}`, p_pack: "pack_10", p_amount_cents: 1000, p_currency: "EUR" }) });
    payIds = (await (await admin(`/rest/v1/payments?user_id=eq.${uid}&select=id`)).json()).map((x) => x.id);
    const wallet = async () => (await (await admin(`/rest/v1/wallets?user_id=eq.${uid}&select=balance,reserved`)).json())[0];

    // Foto de la pareja → registrada como validada y ligada a su mensaje.
    const ph = await api.post("/api/chat/photo", { data: { partnerId: PID, request: "una foto en la cocina", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: true } });
    const pj = await ph.json();
    const photoMsg = pj.messages?.find((m) => m.kind === "image");
    rows = await prov();
    const fRow = rows.find((r) => r.message_id === photoMsg?.id);
    check("foto del chat: procedencia validada ligada al mensaje", ph.status() === 200 && fRow?.validation === "verified" && fRow.source === "chat_photo" && fRow.bucket === "media", `${ph.status()} ${fRow?.validation}`);

    const video = async (req) => {
      const w0 = await wallet(); const s0 = await fakeState();
      const r = await api.post("/api/chat/video", { data: { partnerId: PID, request: req, fromChat: true, idempotencyKey: crypto.randomUUID(), confirmCredits: true } });
      const j = await r.json().catch(() => ({})); const s1 = await fakeState(); const w1 = await wallet();
      return { status: r.status(), j, w0, w1, queued: s1.queue.length - s0.queue.length, ageChecks: s1.ageChecks - s0.ageChecks, sha: s1.queueShas.at(-1) };
    };
    let vv = await video("sonríe y saluda");
    check("vídeo desde el retrato: en cola con el retrato registrado, sin comprobación de edad extra", vv.status === 200 && vv.queued === 1 && vv.sha === pRow?.sha256 && vv.ageChecks === 0, `${vv.status} ${vv.j.rule ?? ""} ageChecks ${vv.ageChecks}`);
    vv = await video("haz un vídeo de la última foto");
    check("vídeo desde la foto del chat: usa exactamente esa foto, sin comprobación extra", vv.status === 200 && vv.queued === 1 && vv.sha === fRow?.sha256 && vv.ageChecks === 0, `${vv.status} ${vv.j.rule ?? ""}`);
    vv = await video("haz un vídeo con mi foto, la que te mandé");
    check("vídeo pedido con una foto del usuario: 422 sin cola ni cobro", vv.status === 422 && vv.j.rule === "user_photo" && vv.queued === 0 && vv.w1.balance === vv.w0.balance && vv.w1.reserved === vv.w0.reserved, `${vv.status} ${vv.j.rule} saldo ${vv.w0.balance}->${vv.w1.balance} reservado ${vv.w0.reserved}->${vv.w1.reserved}`);

    // Discrepancia de integridad: el registro ya no coincide con el archivo almacenado (se altera el hash registrado
    // con la clave de servicio, solo en la cuenta de prueba; alterar el archivo no sirve aquí porque la caché de Storage
    // sigue sirviendo la copia anterior, que es justo la que el servidor comprueba y envía).
    const patch = await admin(`/rest/v1/media_provenance?id=eq.${fRow.id}`, { method: "PATCH", body: JSON.stringify({ sha256: "f".repeat(64) }) });
    check("preparación: registro de la foto alterado", patch.status < 300, String(patch.status));
    vv = await video("haz un vídeo de la última foto");
    check("archivo alterado: 422 provenance_integrity, sin cola ni cobro", vv.status === 422 && vv.j.rule === "provenance_integrity" && vv.queued === 0 && vv.w1.balance === vv.w0.balance && vv.w1.reserved === vv.w0.reserved, `${vv.status} ${vv.j.rule} saldo ${vv.w0.balance}->${vv.w1.balance} reservado ${vv.w0.reserved}->${vv.w1.reserved}`);

    // Borrar la cuenta borra también los registros (cascada).
    await admin(`/auth/v1/admin/users/${uid}`, { method: "DELETE" });
    const left = await (await admin(`/rest/v1/media_provenance?user_id=eq.${uid}&select=id`)).json();
    check("borrado de la cuenta: registros de procedencia eliminados", Array.isArray(left) && left.length === 0, JSON.stringify(left).slice(0, 80));
  } catch (e) {
    fail++;
    console.log("FAIL excepción:", String(e.message).split("\n")[0].slice(0, 200));
  } finally {
    if (uid) {
      for (const bucket of ["media", "locked"]) {
        const list = await (await admin(`/storage/v1/object/list/${bucket}`, { method: "POST", body: JSON.stringify({ prefix: uid, limit: 1000 }) })).json().catch(() => []);
        const names = [];
        for (const entry of Array.isArray(list) ? list : []) {
          if (entry.id) names.push(`${uid}/${entry.name}`);
          else for (const s of await (await admin(`/storage/v1/object/list/${bucket}`, { method: "POST", body: JSON.stringify({ prefix: `${uid}/${entry.name}`, limit: 1000 }) })).json().catch(() => [])) names.push(`${uid}/${entry.name}/${s.name}`);
        }
        if (names.length) await admin(`/storage/v1/object/${bucket}`, { method: "DELETE", body: JSON.stringify({ prefixes: names }) });
      }
      await admin(`/auth/v1/admin/users/${uid}`, { method: "DELETE" });
      if (payIds.length) await admin(`/rest/v1/payments?id=in.(${payIds.join(",")})`, { method: "DELETE" });
      console.log("limpieza: cuenta de prueba y sus archivos eliminados");
    }
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
