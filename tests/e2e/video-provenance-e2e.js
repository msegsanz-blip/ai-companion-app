// E2E (SIMULADO) de la procedencia de las imágenes de vídeo (0021). App real + Supabase simulado (fake-supabase.mjs:
// emula 0020 y 0021; la lógica real y su concurrencia se prueban en PostgreSQL, tests/db) + Venice simulado
// (fake-venice-mod.mjs). Sin coste.
// Uso: node tests/e2e/video-provenance-e2e.js <appLog> [app] [supabase-fake] [venice-fake]
const { request } = require("playwright");
const fs = require("fs");
const crypto = require("crypto");
const APPLOG = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const VEN = process.argv[5] ?? "http://127.0.0.1:3903/api/v1";
const get = async (base, path, body) => (await fetch(base + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined)).json();
const sb = (path, body) => get(SB, path, body);
const ven = (path) => get(VEN, path);
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const queuedLogs = () => fs.readFileSync(APPLOG, "utf8").split("\n").filter((l) => l.includes('"event":"media"') && l.includes('"kind":"video"') && l.includes('"outcome":"queued"')).map((l) => JSON.parse(l.slice(l.indexOf("{"))));

async function login(api, email) {
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  return (await sb("/__state")).users.find((u) => u.email === email).id;
}

(async () => {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin } });
  const email = `video-${Date.now()}@test.local`;
  const uid = await login(api, email);
  await fetch(VEN + "/__reset");

  // Pareja con retrato generado y firmado por el servidor.
  const character = { name: "Lucy", appearance: "Mujer morena de pelo ondulado y ojos verdes, complexión atlética", age: 30, identity: "woman" };
  const gen = await (await api.post("/api/companion/portrait", { data: character })).json();
  const cj = await (await api.post("/api/companion", { data: { ...character, portrait: gen.image, token: gen.token, voiceId: gen.voice?.id } })).json();
  const partnerId = cj.partnerId;
  const portraitSha = sha(Buffer.from(gen.image.split(",")[1], "base64"));
  let prov = await sb("/__provenance");
  const pRow = prov.find((r) => r.character_id === partnerId && r.source === "portrait");
  check("retrato: procedencia registrada como validada, con el hash exacto", pRow?.validation === "verified" && pRow.sha256 === portraitSha && pRow.user_id === uid);

  const billing = async () => (await sb(`/__billing?user=${uid}`));
  const holdsReleased = (before, after) => after.holds.length > before.holds.length && after.holds.slice(before.holds.length).every((h) => h.status === "released");
  const video = async (req, extra = {}) => {
    const before = await billing();
    const vs0 = await ven("/__state");
    const r = await api.post("/api/chat/video", { data: { partnerId, request: req, fromChat: true, idempotencyKey: crypto.randomUUID(), confirmCredits: true, ...extra } });
    const j = await r.json();
    const vs = await ven("/__state");
    return { status: r.status(), j, before, after: await billing(), queued: vs.queue.length - vs0.queue.length, ageChecks: vs.ageChecks - vs0.ageChecks, vs };
  };
  const photo = async (req) => {
    const r = await api.post("/api/chat/photo", { data: { partnerId, request: req, fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: true } });
    return { status: r.status(), j: await r.json() };
  };

  // 1. Vídeo desde el retrato: sin comprobación de edad adicional, fotograma = retrato registrado.
  // Como en la base de datos real (0015): un vídeo de 5 s cuesta 5 créditos; la prueba gratuita solo incluye fotos.
  await sb(`/__credits?user=${uid}&n=5`);
  let v = await video("sonríe y saluda");
  let log = queuedLogs().at(-1);
  check("vídeo desde el retrato: en cola, 0 comprobaciones de edad añadidas", v.status === 200 && v.queued === 1 && v.ageChecks === 0, `${v.status} ${v.j.error ?? ""} checks=${v.ageChecks}`);
  check("el fotograma enviado es exactamente el retrato registrado", v.vs.queueShas.at(-1) === portraitSha && log?.refSource === "portrait" && log?.provenance === "verified");
  const job = v.j.messages?.find((m) => m.kind === "video")?.job;
  const st = await (await api.post("/api/chat/video/status", { data: { job } })).json();
  check("vídeo entregado y cobrado una vez (reserva confirmada)", st.status === "completed" && (await billing()).holds.at(-1).status === "captured");

  // 2. Foto bloqueada (sin créditos) → no se anima hasta desbloquearla; sin cobro y sin sustituirla por otra.
  await sb(`/__trial?user=${uid}&visible=1`); // la foto visible de la prueba ya usada: la siguiente, sin créditos, llega difuminada
  const locked = await photo("una foto en el sofá");
  const lockedMsg = locked.j.messages?.find((m) => m.role === "assistant" && m.kind === "image");
  prov = await sb("/__provenance");
  const lRow = prov.find((r) => r.media_item_id === lockedMsg?.mediaItemId);
  check("foto bloqueada: procedencia del original registrada (bucket protegido)", lockedMsg?.locked === true && lRow?.bucket === "locked" && lRow?.validation === "verified");
  await sb(`/__credits?user=${uid}&n=200`);
  v = await video("haz un vídeo de la última foto");
  check("foto aún bloqueada: no se anima ni se usa otra en su lugar (422), sin cobro", v.status === 422 && v.j.rule === "provenance_locked" && v.queued === 0 && holdsReleased(v.before, v.after), `${v.status} ${v.j.rule}`);
  const un = await api.post("/api/media/unlock", { data: { mediaItemId: lockedMsg.mediaItemId, confirm: true } });
  v = await video("haz un vídeo de la última foto");
  log = queuedLogs().at(-1);
  check("desbloqueada: el vídeo parte del original registrado, sin comprobación de edad", un.ok() && v.status === 200 && v.ageChecks === 0 && v.vs.queueShas.at(-1) === lRow.sha256 && log?.refMessageId === lockedMsg.id, `${v.status} ${v.j.error ?? ""}`);

  // 3. Foto generada en el chat (visible): registrada; el vídeo parte de ella sin comprobación repetida.
  const visible = await photo("una foto en la playa");
  const visMsg = visible.j.messages?.find((m) => m.role === "assistant" && m.kind === "image");
  prov = await sb("/__provenance");
  const vRow = prov.find((r) => r.message_id === visMsg?.id);
  check("foto del chat: procedencia registrada con su mensaje y hash", visible.status === 200 && vRow?.source === "chat_photo" && vRow?.bucket === "media" && vRow?.validation === "verified");
  v = await video("haz un vídeo de la última foto");
  log = queuedLogs().at(-1);
  check("vídeo desde la foto del chat: fotograma = foto registrada, 0 comprobaciones", v.status === 200 && v.ageChecks === 0 && log?.refMessageId === visMsg.id && v.vs.queueShas.at(-1) === vRow.sha256);

  // 4. Foto subida por el usuario: se guarda y se usa en el chat, pero nunca se registra ni se anima.
  const own = await api.post("/api/chat", { data: { partnerId, message: { id: crypto.randomUUID(), content: "Mira mi foto", image: gen.image } } });
  const ownMsg = (await own.json()).messages?.find((m) => m.role === "user");
  prov = await sb("/__provenance");
  check("foto del usuario: se envía al chat con normalidad", own.ok() && Boolean(ownMsg?.mediaUrl));
  check("foto del usuario: nunca se registra como animable", !prov.some((r) => r.message_id === ownMsg?.id || ownMsg?.mediaUrl?.endsWith(r.path)));
  v = await video("anima la foto que te mandé");
  check("pedir un vídeo de la foto del usuario: se explica (422), sin reserva ni llamadas", v.status === 422 && v.j.rule === "user_photo" && v.queued === 0 && v.after.holds.length === v.before.holds.length, `${v.status} ${v.j.rule}`);

  // 5. Foto de la pareja sin registro de procedencia: bloqueada, sin sustituirla.
  await sb("/__seed-photo", { character: partnerId, image: gen.image.split(",")[1], caption: "Foto sin registro" });
  v = await video("haz un vídeo de la última foto");
  check("foto sin procedencia: bloqueada (422), sin vídeo y sin cobro", v.status === 422 && v.j.rule === "provenance_missing" && v.queued === 0 && holdsReleased(v.before, v.after), `${v.status} ${v.j.rule}`);
  v = await video("haz un vídeo de la primera foto");
  check("otra foto registrada sigue funcionando", v.status === 200 && v.queued === 1, `${v.status} ${v.j.error ?? ""}`);

  // 6. Archivo manipulado: el hash no coincide → bloqueado.
  await sb(`/__tamper?key=${encodeURIComponent("media/" + vRow.path)}`);
  v = await video("haz un vídeo de la segunda foto");
  log = queuedLogs().at(-1);
  check("archivo manipulado: bloqueado (422), sin vídeo y sin cobro", v.status === 422 && v.j.rule === "provenance_integrity" && v.queued === 0 && holdsReleased(v.before, v.after), `${v.status} ${v.j.rule}`);

  // 7. Imagen anterior a 0021 (pendiente): UNA comprobación aunque lleguen peticiones simultáneas; luego ninguna.
  const legacy = await sb("/__seed-photo", { character: partnerId, image: gen.image.split(",")[1], caption: "Foto antigua", provenance: "pending" });
  await fetch(VEN + "/__agecheck?verdict=adult&delay=1500");
  const sb0 = await sb("/__state");
  const age0 = (await ven("/__state")).ageChecks;
  const [a, b] = await Promise.all([video("haz un vídeo de la última foto"), video("haz un vídeo de la última foto")]);
  const sb1 = await sb("/__state");
  const codes = [a.status, b.status].sort().join(",");
  check("imagen antigua, 2 peticiones simultáneas: 1 comprobación de edad, 1 vídeo, la otra espera (409) sin cobro", codes === "200,409" && sb1.claims - sb0.claims === 1 && (await ven("/__state")).ageChecks - age0 === 1, `${codes} claims=${sb1.claims - sb0.claims}`);
  prov = await sb("/__provenance");
  check("validación guardada ligada al hash", prov.find((r) => r.message_id === legacy.id)?.validation === "verified");
  await fetch(VEN + "/__agecheck?verdict=adult");
  v = await video("haz un vídeo de la última foto");
  check("ya validada: el siguiente vídeo no repite la comprobación", v.status === 200 && v.ageChecks === 0);

  // 8. Imagen antigua que no supera la comprobación: rechazada para siempre.
  const bad = await sb("/__seed-photo", { character: partnerId, image: gen.image.split(",")[1], caption: "Otra foto antigua", provenance: "pending" });
  await fetch(VEN + "/__agecheck?verdict=minor");
  v = await video("haz un vídeo de la última foto");
  check("imagen antigua con posible menor: bloqueada (422), sin vídeo y sin cobro", v.status === 422 && v.j.stage === "age_check" && v.queued === 0 && holdsReleased(v.before, v.after), `${v.status} ${v.j.stage}`);
  await fetch(VEN + "/__agecheck?verdict=adult");
  v = await video("haz un vídeo de la última foto");
  check("rechazada: no se vuelve a comprobar ni se anima", v.status === 422 && v.ageChecks === 0 && v.queued === 0 && (await sb("/__provenance")).find((r) => r.message_id === bad.id)?.validation === "rejected");
  const pend = await sb("/__seed-photo", { character: partnerId, image: gen.image.split(",")[1], caption: "Foto antigua 3", provenance: "pending" });
  await fetch(VEN + "/__agecheck?verdict=down");
  v = await video("haz un vídeo de la última foto");
  check("control de edad caído: no se genera (503), sin cobro, la imagen sigue pendiente", v.status === 503 && v.queued === 0 && holdsReleased(v.before, v.after) && (await sb("/__provenance")).find((r) => r.message_id === pend.id)?.validation === "pending", `${v.status}`);
  await fetch(VEN + "/__agecheck?verdict=adult");

  // 9. Fallos de Storage y de Supabase: sin vídeo y sin cobro.
  await sb("/__fail?op=download");
  v = await video("haz un vídeo de la primera foto");
  check("fallo de Storage al leer la imagen: 503, sin vídeo y sin cobro", v.status === 503 && v.queued === 0 && holdsReleased(v.before, v.after), `${v.status}`);
  await sb("/__fail?op=download&on=0");
  await sb("/__fail?op=provenance_rpc");
  v = await video("sonríe");
  check("fallo de Supabase al consultar la procedencia: 503 con aviso claro, sin vídeo y sin cobro", v.status === 503 && v.j.rule === "provenance_unavailable" && v.queued === 0 && v.after.holds.length === v.before.holds.length, `${v.status}`);
  await sb("/__fail?op=provenance_rpc&on=0");
  await sb("/__fail?op=provenance_insert");
  const noReg = await photo("una foto en el jardín");
  await sb("/__fail?op=provenance_insert&on=0");
  check("si falla el registro, la foto se entrega igualmente", noReg.status === 200 && noReg.j.messages?.some((m) => m.kind === "image"));
  v = await video("haz un vídeo de la última foto");
  check("…pero no se puede animar (422), sin cobro", v.status === 422 && v.j.rule === "provenance_missing" && v.queued === 0, `${v.status} ${v.j.rule}`);

  // 10. Otro usuario no puede usar la pareja ni sus imágenes.
  const api2 = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin } });
  await login(api2, `otro-${Date.now()}@test.local`);
  const vs0 = await ven("/__state");
  const steal = await api2.post("/api/chat/video", { data: { partnerId, request: "haz un vídeo de la última foto", fromChat: true, idempotencyKey: crypto.randomUUID(), confirmCredits: true } });
  check("otro usuario: pareja ajena no encontrada, ningún vídeo", steal.status() === 404 && (await ven("/__state")).queue.length === vs0.queue.length, String(steal.status()));

  // Coste: ninguna llamada de edad salvo las 3 comprobaciones únicas de imágenes antiguas (1 superada, 1 rechazada, 1 caída).
  const vsEnd = await ven("/__state");
  console.log(`   Venice: comprobaciones de edad de imagen en todo el flujo (generación + vídeo): ${vsEnd.ageChecks}; vídeos en cola: ${vsEnd.queue.length}`);

  await api.dispose(); await api2.dispose();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
