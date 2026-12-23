// E2E (SIMULADO) de la migración 0020: todas las subidas legítimas a Storage siguen funcionando cuando solo el servidor
// puede escribir. App real + Supabase simulado (tests/fakes/fake-supabase.mjs, que solo acepta subidas con la clave de
// servicio, como la 0020) + Venice simulado (tests/fakes/fake-venice-mod.mjs). Sin coste.
// Cubre: retrato al crear la pareja, foto del usuario, nota de voz del usuario, audio de la respuesta (TTS),
// vídeo entregado (con control de edad del fotograma), y que el retrato guardado es exactamente el generado.
// Uso: node tests/e2e/storage-writes-e2e.js <audio.mp3> [app] [supabase-fake] [venice-fake]
const { request } = require("playwright");
const fs = require("fs");
const crypto = require("crypto");
const AUDIO = fs.readFileSync(process.argv[2]);
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const VEN = process.argv[5] ?? "http://127.0.0.1:3903/api/v1";
const sb = async (path) => (await fetch(SB + path)).json();
const ven = async (path) => (await fetch(VEN + path)).json();
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };

(async () => {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin } });
  await fetch(VEN + "/__reset");
  // Puerta de edad y acceso con código.
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  const email = `storage-${Date.now()}@test.local`;
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  const login = await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  check("acceso con código", login.ok(), String(login.status()));
  const uploadsBefore = (await sb("/__uploads")).length;

  // 1. Retrato generado (firmado por el servidor) y pareja creada: el retrato se sube con la clave de servicio.
  const character = { name: "Lucy", appearance: "Mujer morena de pelo ondulado y ojos verdes, complexión atlética", age: 30, identity: "woman" };
  const gen = await (await api.post("/api/companion/portrait", { data: character })).json();
  check("retrato generado y firmado", Boolean(gen.image && gen.token), gen.error ?? "");
  const created = await api.post("/api/companion", { data: { ...character, portrait: gen.image, token: gen.token, voiceId: gen.voice?.id } });
  const cj = await created.json();
  const partnerId = cj.partnerId;
  check("pareja creada (subida del retrato con la clave de servicio)", created.ok() && Boolean(partnerId), `${created.status()} ${cj.error ?? ""}`);
  const portraitKey = `media/${cj.state?.character?.portraitUrl?.replace("/api/media/", "")}`;
  const stored = await sb(`/__object?key=${encodeURIComponent(portraitKey)}`);
  check("el retrato guardado es exactamente el generado", stored.sha === sha(Buffer.from(gen.image.split(",")[1], "base64")));
  const portraitRes = await api.get(cj.state.character.portraitUrl, { maxRedirects: 0 });
  check("el usuario puede ver su retrato (URL firmada)", portraitRes.status() === 302, String(portraitRes.status()));

  // 1b. Un retrato no firmado por el servidor se rechaza (origen de la imagen).
  const forged = await api.post("/api/companion", { data: { ...character, portrait: gen.image, token: "falsa", voiceId: gen.voice?.id } });
  check("retrato sin firma del servidor: rechazado", forged.status() === 422, String(forged.status()));

  // 2. Foto del usuario adjunta al chat.
  const photo = await api.post("/api/chat", { data: { partnerId, message: { id: crypto.randomUUID(), content: "Mira esta foto", image: gen.image } } });
  const pj = await photo.json();
  check("foto del usuario guardada", photo.ok() && pj.messages?.some((m) => m.role === "user" && m.mediaUrl?.startsWith("/api/media/")), `${photo.status()} ${pj.error ?? ""}`);

  // 3. Nota de voz del usuario -> respuesta hablada (audio del usuario y audio TTS subidos por el servidor).
  // Bloque C: la respuesta hablada necesita una nota incluida en el plan (simulada aquí como cuota de Premium).
  const voiceUser = (await sb("/__state")).users.find((u) => u.email === email).id;
  await fetch(`${SB}/__voice?user=${voiceUser}&plan=1`);
  const voice = await api.post("/api/chat", { data: { partnerId, message: { id: crypto.randomUUID(), audio: "data:audio/mpeg;base64," + AUDIO.toString("base64") } } });
  const vj = await voice.json();
  const reply = vj.messages?.find((m) => m.role === "assistant");
  check("nota de voz del usuario guardada", voice.ok() && vj.messages?.some((m) => m.role === "user" && m.kind === "voice_note" || (m.role === "user" && m.mediaUrl)), `${voice.status()} ${vj.error ?? ""}`);
  check("respuesta hablada (TTS) guardada", Boolean(reply?.audioUrl?.startsWith("/api/media/")), JSON.stringify(reply ?? {}).slice(0, 160));

  // 4. Vídeo: control de edad del fotograma y vídeo entregado guardado por el servidor.
  await fetch(VEN + "/__reset");
  // Como en la base de datos real (0015): el vídeo se paga (5 créditos, confirmados); la prueba gratuita solo incluye fotos.
  await fetch(`${SB}/__credits?user=${voiceUser}&n=5`);
  // Rediseño (0030): sin cuota, la petición deja una tarjeta bloqueada; el toque «Desbloquear · 5 créditos» la genera.
  const card = (await (await api.post("/api/chat/video", { data: { partnerId, request: "sonríe y saluda", fromChat: true, idempotencyKey: crypto.randomUUID() } })).json()).messages?.find((m) => m.status === "locked");
  const video = await api.post("/api/chat/video", { data: { partnerId, offerId: card?.offer?.id, expectedCredits: 5 } });
  const vdj = await video.json();
  const vmsg = vdj.messages?.find((m) => m.kind === "video");
  const vs = await ven("/__state");
  check("vídeo en cola desde el retrato registrado, sin comprobación de edad repetida (0021)", video.ok() && vs.ageChecks === 0 && vs.queueShas[0] === stored.sha, `${video.status()} ${vdj.error ?? ""} checks=${vs.ageChecks}`);
  let delivered = null;
  for (let i = 0; i < 5 && vmsg?.job; i++) {
    const st = await (await api.post("/api/chat/video/status", { data: { job: vmsg.job } })).json();
    if (st.status === "completed" || st.status === "failed") { delivered = st; break; }
  }
  check("vídeo entregado y guardado por el servidor", delivered?.status === "completed" && delivered?.message?.mediaUrl?.startsWith("/api/media/"), JSON.stringify(delivered ?? {}).slice(0, 160));

  // Todas las subidas de esta cuenta: con la clave de servicio y dentro de su carpeta.
  const ups = (await sb("/__uploads")).slice(uploadsBefore);
  const kinds = ups.map((u) => u.key.split("/").at(-1).replace(/^[0-9a-f-]{36}\./, "archivo.")).join(", ");
  check("Storage: todas las subidas con la clave de servicio", ups.length >= 5 && ups.every((u) => u.admin), `${ups.length}: ${kinds}`);
  const uid = ups[0]?.key.split("/")[1];
  check("Storage: todas en la carpeta del usuario", ups.every((u) => u.key.startsWith(`media/${uid}/`)));
  check("Storage: el retrato no se ha vuelto a escribir", ups.filter((u) => u.key === portraitKey).length === 1);

  await api.dispose();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
