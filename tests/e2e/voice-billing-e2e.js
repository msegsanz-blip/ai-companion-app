// E2E (SIMULADO) del bloque C: notas de voz con cuota y créditos autorizados una vez, cuota de mensajes antes de las
// llamadas de pago, fotos que nunca se entregan gratis ni se cobran sin entregar, y el aviso discreto de la app.
// App real + Supabase simulado (tests/fakes/fake-supabase.mjs) + Venice simulado (fake-venice-mod.mjs). Sin coste.
// Uso: node tests/e2e/voice-billing-e2e.js [shotsDir] [app] [supabase-fake] [venice-fake]
const { request, chromium, devices } = require("playwright");
const crypto = require("crypto");
const SHOTS = process.argv[2];
const MP3 = process.env.VOICE_SAMPLE;
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const VEN = process.argv[5] ?? "http://127.0.0.1:3903/api/v1";
const ORIGIN = new URL(BASE).origin;
const get = async (base, path) => (await fetch(base + path)).json();
const sb = (path) => get(SB, path);
const ven = (path) => get(VEN, path);
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const paid = (s) => s.chat.length + s.classifier.length + s.composer.length + s.edits.length + s.generates.length + s.speech.length + s.transcriptions + s.ageChecks;

async function account(label) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.77.0.${label}` } });
  const email = `voice-${label}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  const character = { name: "Lucy", appearance: "Mujer morena de pelo ondulado y ojos verdes", age: 30, identity: "woman" };
  const gen = await (await api.post("/api/companion/portrait", { data: character })).json();
  const cj = await (await api.post("/api/companion", { data: { ...character, portrait: gen.image, token: gen.token, voiceId: gen.voice?.id } })).json();
  return { api, uid, email, pid: cj.partnerId };
}
const wallet = async (uid) => { const b = await sb(`/__billing?user=${uid}`); return `${b.balance}/${b.reserved}`; };

(async () => {
  const A = await account(1);
  const send = (content, id = crypto.randomUUID()) => A.api.post("/api/chat", { data: { partnerId: A.pid, message: { id, content } } });
  const voiceHolds = async () => (await sb(`/__billing?user=${A.uid}`)).holds.filter((h) => h.kind?.startsWith("audio"));

  // 1. Prueba gratuita sin créditos: la respuesta va escrita, sin TTS y con el aviso de la app (no de la pareja).
  await fetch(`${VEN}/__reset`);
  let r = await send("Mándame un audio [[reply_emoji]]");
  let j = await r.json();
  let st = await ven("/__state");
  check("sin cuota ni créditos: respuesta escrita, 0 llamadas al TTS y aviso no_credits",
    r.status() === 200 && !j.audio && st.speech.length === 0 && j.voice?.reason === "no_credits" && j.messages.at(-1).role === "assistant" && !j.messages.at(-1).audioUrl,
    `${r.status()} ${JSON.stringify(j.voice)} tts=${st.speech.length}`);
  check("el aviso no es un mensaje de la pareja (no está en el historial ni cambia la respuesta)",
    j.messages.length === 2 && !/crédito|nota de voz/i.test(j.messages.at(-1).content) && j.messages.at(-1).content.includes("Claro que sí"));
  const stored = (await (await A.api.get(`/api/companion?partner=${A.pid}`)).json()).state?.messages ?? [];
  check("el aviso no se guarda: la conversación recargada solo tiene el mensaje y la respuesta, sin texto del aviso",
    stored.length === 2 && stored.every((m) => !/Activar notas de voz|Respuesta por escrito|créditos/i.test(m.content ?? "")) && stored.at(-1).role === "assistant",
    `${stored.length} ${JSON.stringify(stored.map((m) => m.role))}`);
  check("la respuesta escrita conserva su formato (no se recorta como si fuera a hablarse)", j.messages.at(-1).content.includes("😘"), j.messages.at(-1).content);

  // 2. Con créditos pero sin autorización: no se usa ningún crédito.
  await fetch(`${SB}/__credits?user=${A.uid}&n=5`);
  await fetch(`${VEN}/__reset`);
  r = await send("Mándame un audio [[reply_emoji]]");
  j = await r.json();
  st = await ven("/__state");
  check("con créditos y sin autorizar: aviso needs_activation (1 crédito), 0 TTS, saldo intacto",
    r.status() === 200 && j.voice?.reason === "needs_activation" && j.voice.credits === 1 && !j.voice.autoEnabled && st.speech.length === 0 && (await wallet(A.uid)) === "5/0",
    `${JSON.stringify(j.voice)} ${await wallet(A.uid)}`);

  // 3. Autorización única: validación, origen (bloque B) y guardado en el servidor.
  const bad = await A.api.post("/api/account/auto-credits", { data: { enabled: "sí" } });
  const cookie = (await A.api.storageState()).cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const noOrigin = await fetch(`${BASE}/api/account/auto-credits`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify({ enabled: true }) });
  const anon = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN } });
  const anonR = await anon.post("/api/account/auto-credits", { data: { enabled: true } });
  check("autorización: valor no válido → 400, sin Origin → 403, sin sesión → 401/403 (puerta de edad); nada cambia",
    bad.status() === 400 && noOrigin.status === 403 && [401, 403].includes(anonR.status()) && (await sb(`/__billing?user=${A.uid}`)).voiceAuto === false,
    `${bad.status()} ${noOrigin.status} ${anonR.status()}`);
  const legacyOn = await A.api.post("/api/account/voice-credits", { data: { enabled: true } });
  check("0029: la ruta anterior solo de voz ya no concede permisos (400) y nada cambia", legacyOn.status() === 400 && (await sb(`/__billing?user=${A.uid}`)).voiceAuto === false, String(legacyOn.status()));
  const on = await A.api.post("/api/account/auto-credits", { data: { enabled: true } });
  check("autorización activada y guardada en el servidor", on.status() === 200 && (await on.json()).enabled === true && (await sb(`/__billing?user=${A.uid}`)).voiceAuto === true);

  // 4. Con autorización: nota normal = 1 crédito, sin confirmar cada nota; cobro al entregar.
  await fetch(`${VEN}/__reset`);
  const id4 = crypto.randomUUID();
  r = await send("Mándame un audio [[reply_emoji]]", id4);
  j = await r.json();
  st = await ven("/__state");
  let h = (await voiceHolds()).at(-1);
  const replyId = j.messages?.at(-1)?.id;
  check("nota normal con créditos: 1 llamada TTS, audio entregado y 1 crédito cobrado (5 → 4)",
    r.status() === 200 && j.audio?.status === "ok" && st.speech.length === 1 && (await wallet(A.uid)) === "4/0" && h?.status === "captured" && h?.kind === "audio" && h?.message_id === replyId,
    `${r.status()} ${await wallet(A.uid)} ${JSON.stringify(h)}`);
  check("la transcripción guardada es exactamente el texto hablado", j.messages.at(-1).content === st.speech[0], `${j.messages.at(-1).content} | ${st.speech[0]}`);

  // 5. Reintento del mismo mensaje (corte de red): se devuelve lo guardado, sin TTS ni cobro.
  await fetch(`${VEN}/__reset`);
  r = await send("Mándame un audio [[reply_emoji]]", id4);
  j = await r.json();
  check("reintento: replay, 0 llamadas de pago y saldo intacto (4/0)", r.status() === 200 && j.replay === true && paid(await ven("/__state")) === 0 && (await wallet(A.uid)) === "4/0");

  // 6. Respuesta larga: un solo formato de nota (hasta 20 s, 0025) → 1 crédito; ya no existe la nota «larga».
  await fetch(`${VEN}/__reset`);
  r = await send("Mándame un audio largo [[reply_long]]");
  j = await r.json();
  h = (await voiceHolds()).at(-1);
  check("respuesta larga: nota única recortada, 1 crédito (4 → 3), nunca «audio_long»", r.status() === 200 && j.audio?.status === "ok" && h?.kind === "audio" && (await wallet(A.uid)) === "3/0", `${await wallet(A.uid)} ${h?.kind}`);

  // 7. Fallo del TTS: no se descuenta nada; la respuesta escrita sí se entrega (su tiempo cuenta, 0025).
  await fetch(`${VEN}/__reset`);
  const before7 = await sb(`/__billing?user=${A.uid}`);
  r = await send("Mándame un audio [[tts_500]]");
  j = await r.json();
  const after7 = await sb(`/__billing?user=${A.uid}`);
  h = (await voiceHolds()).at(-1);
  check("TTS falla: aviso de la app, reserva liberada, saldo intacto (3/0) y el turno escrito entregado cuenta una vez",
    r.status() === 200 && !j.audio && j.messages.at(-1).status === "failed" && h?.status === "released" && (await wallet(A.uid)) === "3/0" && after7.turnsOk === before7.turnsOk + 1,
    `${await wallet(A.uid)} ${h?.status} turnos ${before7.turnsOk}→${after7.turnsOk}`);
  check("el aviso de fallo tiene otro id (el de la respuesta significa «entregada»)", j.messages.at(-1).id !== h?.pending_message_id);
  check("TTS falla: la pareja responde por escrito (otro id) antes del aviso breve con código interno guardado",
    j.messages.length === 3 && j.messages.at(-2).role === "assistant" && j.messages.at(-2).status !== "failed" && j.messages.at(-2).kind === "text" && !j.messages.at(-2).audioUrl
      && j.messages.at(-2).id !== h?.pending_message_id && !!j.messages.at(-1).notice?.code && j.messages.at(-1).content.length <= 110,
    JSON.stringify(j.messages.slice(-2).map((m) => [m.status, m.notice?.code, m.content.length])));

  // 8. El cobro falla DESPUÉS de entregar: no se regala ni se muestra error; la reserva queda para la caducidad (0022).
  await fetch(`${SB}/__fail?op=capture`);
  await fetch(`${VEN}/__reset`);
  r = await send("Mándame un audio [[reply_emoji]]");
  j = await r.json();
  await fetch(`${SB}/__fail?op=capture&on=0`);
  h = (await voiceHolds()).at(-1);
  check("cobro fallido tras entregar: 200 con audio, 2 intentos, reserva abierta con su mensaje anotado (no liberada)",
    r.status() === 200 && j.audio?.status === "ok" && h?.status === "reserved" && h?.pending_message_id === j.messages.at(-1).id && (await wallet(A.uid)) === "3/1" && (await sb("/__state")).captureFailures === 2,
    `${await wallet(A.uid)} ${h?.status} ${r.status()} ${j.audio?.status} msg=${h?.pending_message_id === j.messages.at(-1).id} capturas=${(await sb("/__state")).captureFailures}`);

  // 9. Premium con cuota: se usa la cuota antes que los créditos.
  await fetch(`${SB}/__voice?user=${A.uid}&plan=1`);
  r = await send("Mándame un audio [[reply_emoji]]");
  j = await r.json();
  h = (await voiceHolds()).at(-1);
  check("con nota incluida en el plan: se usa la cuota, saldo intacto", r.status() === 200 && j.audio?.status === "ok" && h?.source === "plan" && (await wallet(A.uid)) === "3/1", `${h?.source} ${await wallet(A.uid)}`);

  // 10. Retirar la autorización: vuelve a no usarse ningún crédito.
  await A.api.post("/api/account/auto-credits", { data: { enabled: false } });
  await fetch(`${VEN}/__reset`);
  r = await send("Mándame un audio [[reply_emoji]]");
  j = await r.json();
  check("autorización retirada: aviso needs_activation, 0 TTS, saldo intacto", j.voice?.reason === "needs_activation" && (await ven("/__state")).speech.length === 0 && (await wallet(A.uid)) === "3/1");

  // 11. Tiempo de conversación agotado (0025) ANTES de Whisper y del clasificador (S-5).
  await fetch(`${SB}/__time?user=${A.uid}&trial=1800&extra=0`);
  await fetch(`${VEN}/__reset`);
  // Nota de voz de prueba: el mp3 del simulador (los datos de menos de 500 bytes se rechazan como no válidos).
  const audio = `data:audio/mpeg;base64,${require("fs").readFileSync(MP3).toString("base64")}`;
  r = await A.api.post("/api/chat", { data: { partnerId: A.pid, message: { id: crypto.randomUUID(), audio } } });
  const r2 = await send("Nena, ¿me cuentas algo?");
  st = await ven("/__state");
  check("prueba agotada: nota de voz y texto → 402 sin transcribir ni clasificar (0 llamadas de pago)", r.status() === 402 && r2.status() === 402 && paid(st) === 0, `${r.status()} ${r2.status()} paid=${paid(st)}`);
  await fetch(`${SB}/__time?user=${A.uid}&trial=0`);

  // 12. Mensaje bloqueado por la moderación: no cuenta (se devuelve tras contarlo antes del clasificador).
  const b12 = await sb(`/__billing?user=${A.uid}`);
  r = await send("Hola [[minor]]");
  const a12 = await sb(`/__billing?user=${A.uid}`);
  check("mensaje bloqueado: 422 y el mensaje se devuelve (no cuenta)", r.status() === 422 && a12.turnsOk === b12.turnsOk && a12.turnsNotOk === b12.turnsNotOk + 1, `${r.status()} ${b12.turnsOk}→${a12.turnsOk}`);

  // 13. Nota de voz del usuario: cuenta como un mensaje (no gasta créditos ni cuota de audio).
  await A.api.post("/api/account/auto-credits", { data: { enabled: true } });
  await fetch(`${VEN}/__reset`);
  const b13 = await sb(`/__billing?user=${A.uid}`);
  r = await A.api.post("/api/chat", { data: { partnerId: A.pid, message: { id: crypto.randomUUID(), audio } } });
  j = await r.json();
  const a13 = await sb(`/__billing?user=${A.uid}`);
  check("nota de voz del usuario: 1 transcripción, cuenta 1 mensaje y la respuesta hablada cuesta 1 crédito (3 → 2)",
    r.status() === 200 && (await ven("/__state")).transcriptions === 1 && a13.turnsOk === b13.turnsOk + 1 && j.audio?.status === "ok" && `${a13.balance}/${a13.reserved}` === "2/1",
    `${r.status()} ${a13.balance}/${a13.reserved}`);

  // 13b. Venice no responde: la app corta a los 35 s (antes de los 60 s de Vercel), responde con un error genérico y el
  // mensaje no cuenta (IA-3).
  const b13b = await sb(`/__billing?user=${A.uid}`);
  const t0 = Date.now();
  r = await A.api.post("/api/chat", { data: { partnerId: A.pid, message: { id: crypto.randomUUID(), content: "Hola, ¿qué tal? [[chat_hang]]" } }, timeout: 70000 });
  const secs = (Date.now() - t0) / 1000;
  const body13b = await r.json();
  const a13b = await sb(`/__billing?user=${A.uid}`);
  check("Venice colgado: corte a los ~35 s, error 504 sin detalles internos y el mensaje se devuelve",
    r.status() === 504 && secs >= 34 && secs < 50 && a13b.turnsNotOk === b13b.turnsNotOk + 1 && a13b.turnsOk === b13b.turnsOk && !/fetch|abort|timeout/i.test(body13b.error ?? ""),
    `${r.status()} ${secs.toFixed(1)}s ${body13b.error}`);

  // 14. Fotos: sin derecho, 402 ANTES del compositor y el clasificador (S-5).
  const P = await account(2);
  await fetch(`${VEN}/__reset`);
  const photo = (key, extra = {}) => P.api.post("/api/chat/photo", { data: { partnerId: P.pid, request: "una foto en la cocina", fromChat: false, idempotencyKey: key, ...extra } });
  r = await photo(crypto.randomUUID());
  check("foto de la prueba gratuita: entregada", r.status() === 200);
  for (let i = 0; i < 3; i++) await photo(crypto.randomUUID());
  await fetch(`${VEN}/__reset`);
  r = await photo(crypto.randomUUID());
  st = await ven("/__state");
  check("sin fotos ni créditos: 402 sin llamar al compositor, al clasificador ni a la imagen", r.status() === 402 && paid(st) === 0, `${r.status()} paid=${paid(st)}`);
  await fetch(`${SB}/__credits?user=${P.uid}&n=3`);
  await fetch(`${VEN}/__reset`);
  r = await photo(crypto.randomUUID());
  const conf = await r.json();
  check("con créditos sin confirmar: 402 confirm_credits sin ninguna llamada de pago", r.status() === 402 && conf.code === "confirm_credits" && paid(await ven("/__state")) === 0);
  r = await P.api.post("/api/chat/photo", { data: { partnerId: P.pid, request: "una foto [[minor]]", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: true } });
  check("foto bloqueada por la moderación: 422 y la reserva se libera (3/0)", r.status() === 422 && (await wallet(P.uid)) === "3/0", `${r.status()} ${await wallet(P.uid)}`);

  // 15. Foto cuyo cobro falla tras guardarla: se entrega y la reserva NO se libera (la cobra la caducidad).
  await fetch(`${SB}/__fail?op=capture`);
  r = await photo(crypto.randomUUID(), { confirmCredits: true });
  j = await r.json();
  await fetch(`${SB}/__fail?op=capture&on=0`);
  const ph = (await sb(`/__billing?user=${P.uid}`)).holds.filter((x) => !x.kind || x.kind === "photo").at(-1);
  check("cobro fallido tras guardar la foto: 200 y reserva abierta con su mensaje (no se regala)",
    r.status() === 200 && ph?.status === "reserved" && ph?.pending_message_id === j.messages.at(-1).id && (await wallet(P.uid)) === "3/1", `${r.status()} ${ph?.status} ${await wallet(P.uid)}`);
  r = await photo(crypto.randomUUID(), { confirmCredits: true });
  check("foto normal con créditos: cobrada al entregar (3 → 2)", r.status() === 200 && (await wallet(P.uid)) === "2/1", await wallet(P.uid));

  // 15b. Envío SIMULTÁNEO del mismo mensaje (doble envío / reintento con el primero en curso). Defecto real visto en el
  // Supabase real: un 500 y una síntesis pagada sin entregar. Correcto: ningún 500, un solo TTS, el audio llega a ambas
  // respuestas y se cobra una vez; el mensaje cuenta una vez.
  const D = await account(4);
  await fetch(`${SB}/__credits?user=${D.uid}&n=3`);
  await D.api.post("/api/account/auto-credits", { data: { enabled: true } });
  const dsend = (content, id) => D.api.post("/api/chat", { data: { partnerId: D.pid, message: { id, content } } });
  const dstate = async () => (await (await D.api.get(`/api/companion?partner=${D.pid}`)).json()).state?.messages ?? [];
  await fetch(`${VEN}/__reset`);
  let bD = await sb(`/__billing?user=${D.uid}`);
  const idV = crypto.randomUUID();
  let pair = await Promise.all([dsend("Mándame un audio [[tts_slow]]", idV), new Promise((ok) => setTimeout(ok, 150)).then(() => dsend("Mándame un audio [[tts_slow]]", idV))]);
  let bodies = await Promise.all(pair.map((x) => x.json().catch(() => ({}))));
  let aD = await sb(`/__billing?user=${D.uid}`);
  let msgs = await dstate();
  const urls = bodies.map((b) => b.audio?.url ?? b.messages?.find((m) => m.role === "assistant")?.audioUrl);
  check("voz simultánea: ninguna respuesta 500 (las dos 200)", pair.every((x) => x.status() === 200), `${pair.map((x) => x.status())}`);
  check("voz simultánea: un solo TTS pagado y su audio llega a las dos respuestas", (await ven("/__state")).speech.length === 1 && urls[0] && urls[0] === urls[1], `TTS=${(await ven("/__state")).speech.length} ${urls}`);
  check("voz simultánea: cobrada una vez (3 → 2), nada retenido y una sola reserva", `${aD.balance}/${aD.reserved}` === "2/0" && aD.holds.filter((h) => h.key === `voice-${idV}` || h.idempotency_key === `voice-${idV}`).length <= 1, `${aD.balance}/${aD.reserved}`);
  check("voz simultánea: el mensaje cuenta una vez y se guarda una vez con una sola respuesta", aD.turnsOk === bD.turnsOk + 1 && msgs.filter((m) => m.id === idV).length === 1 && msgs.filter((m) => m.role === "assistant").length === 1, `cuenta neta ${bD.turnsOk}→${aD.turnsOk} mensajes=${msgs.length}`);
  // Solo texto: las dos piden la respuesta (llamada de texto duplicada, coste residual mínimo), pero ningún 500.
  await fetch(`${VEN}/__reset`);
  bD = aD;
  const idT = crypto.randomUUID();
  pair = await Promise.all([dsend("¿Qué tal tu día?", idT), dsend("¿Qué tal tu día?", idT)]);
  bodies = await Promise.all(pair.map((x) => x.json().catch(() => ({}))));
  aD = await sb(`/__billing?user=${D.uid}`);
  msgs = await dstate();
  const answers = bodies.map((b) => b.messages?.find((m) => m.role === "assistant")?.id);
  check("texto simultáneo: ninguna respuesta 500 y las dos muestran la MISMA respuesta guardada", pair.every((x) => x.status() === 200) && answers[0] && answers[0] === answers[1], `${pair.map((x) => x.status())} ${answers}`);
  check("texto simultáneo: el mensaje cuenta una vez y se guarda una vez", aD.turnsOk === bD.turnsOk + 1 && msgs.filter((m) => m.id === idT).length === 1 && msgs.filter((m) => m.role === "assistant").length === 2, `cuenta neta ${bD.turnsOk}→${aD.turnsOk} mensajes=${msgs.length}`);
  console.log(`  · texto simultáneo: llamadas de texto a Venice = ${(await ven("/__state")).chat.length} (residual conocido: la segunda petición genera texto antes de detectar el duplicado)`);
  // Dos mensajes DISTINTOS casi a la vez (voz): no se confunden ni se bloquean; cada uno su audio y su cobro.
  await fetch(`${VEN}/__reset`);
  bD = await sb(`/__billing?user=${D.uid}`);
  const id1 = crypto.randomUUID(), id2 = crypto.randomUUID();
  pair = await Promise.all([dsend("Mándame un audio [[tts_slow]]", id1), new Promise((ok) => setTimeout(ok, 100)).then(() => dsend("Mándame otro audio [[reply_emoji]]", id2))]);
  bodies = await Promise.all(pair.map((x) => x.json().catch(() => ({}))));
  aD = await sb(`/__billing?user=${D.uid}`);
  msgs = await dstate();
  const own = (b, id) => b.messages?.[0]?.id === id && b.messages?.[1]?.role === "assistant" && !b.replay;
  check("dos mensajes distintos a la vez: los dos 200, cada uno con SU respuesta y su audio, ninguno tratado como duplicado",
    pair.every((x) => x.status() === 200) && own(bodies[0], id1) && own(bodies[1], id2) && bodies[0].audio?.url && bodies[1].audio?.url && bodies[0].audio.url !== bodies[1].audio.url && (await ven("/__state")).speech.length === 2,
    `${pair.map((x) => x.status())} TTS=${(await ven("/__state")).speech.length}`);
  check("dos mensajes distintos: dos cobros (2 → 0), cuentan dos mensajes y se guardan los cuatro", `${aD.balance}/${aD.reserved}` === "0/0" && aD.turnsOk === bD.turnsOk + 2 && [id1, id2].every((id) => msgs.some((m) => m.id === id)), `${aD.balance}/${aD.reserved} cuenta ${bD.turnsOk}→${aD.turnsOk}`);
  // Mixto: un duplicado espera la respuesta de X mientras otro mensaje Y (rápido) se responde antes. Debe recibir la de X.
  await fetch(`${SB}/__credits?user=${D.uid}&n=2`);
  await fetch(`${VEN}/__reset`);
  const idX = crypto.randomUUID(), idY = crypto.randomUUID();
  const trio = await Promise.all([
    dsend("Mándame un audio [[tts_slow]]", idX),
    new Promise((ok) => setTimeout(ok, 150)).then(() => dsend("Mándame un audio [[tts_slow]]", idX)),
    new Promise((ok) => setTimeout(ok, 300)).then(() => dsend("¿Y tú qué has hecho hoy?", idY)),
  ]);
  const tb = await Promise.all(trio.map((x) => x.json().catch(() => ({}))));
  const ansX = tb[0].messages?.find((m) => m.role === "assistant")?.id;
  check("duplicado con otro mensaje en medio: recibe la respuesta de SU mensaje, no la del otro",
    trio.every((x) => x.status() === 200) && ansX && tb[1].messages?.[0]?.id === idX && tb[1].messages?.find((m) => m.role === "assistant")?.id === ansX && tb[2].messages?.[0]?.id === idY,
    `${trio.map((x) => x.status())} X=${ansX} dup=${tb[1].messages?.map((m) => m.id)}`);
  // Petición original que nunca guarda (reserva huérfana de la misma clave): error controlado 409 tras la espera, sin
  // audio ni créditos extra, y el mensaje no cuenta.
  const idO = crypto.randomUUID();
  await fetch(`${SB}/__hold?user=${D.uid}&key=voice-${idO}`);
  await fetch(`${VEN}/__reset`);
  bD = await sb(`/__billing?user=${D.uid}`);
  const tO = Date.now();
  const rO = await D.api.post("/api/chat", { data: { partnerId: D.pid, message: { id: idO, content: "Mándame un audio [[reply_emoji]]" } }, timeout: 70000 });
  const jO = await rO.json().catch(() => ({}));
  aD = await sb(`/__billing?user=${D.uid}`);
  check("original que nunca guarda: 409 controlado (sin detalles internos) tras ~50 s, 0 TTS, saldo igual y el mensaje no cuenta",
    rO.status() === 409 && jO.code === "in_progress" && !/23505|duplicate|stack|supabase/i.test(JSON.stringify(jO)) && (Date.now() - tO) >= 45000 && (await ven("/__state")).speech.length === 0 && aD.balance === bD.balance && aD.turnsOk === bD.turnsOk && !(await dstate()).some((m) => m.id === idO),
    `${rO.status()} ${jO.code} ${((Date.now() - tO) / 1000).toFixed(0)}s TTS=${(await ven("/__state")).speech.length}`);

  // 16. Interfaz: aviso discreto de Kascai en el chat (iPhone emulado) con «Activar notas de voz con créditos».
  const U = await account(3);
  await fetch(`${SB}/__credits?user=${U.uid}&n=2`);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices["iPhone 13"], baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN } });
  await ctx.addCookies((await U.api.storageState()).cookies);
  const page = await ctx.newPage();
  await page.goto(`/chat?p=${U.pid}`);
  await page.getByLabel("Mensaje para Lucy").fill("Mándame un audio [[reply_emoji]]");
  await page.getByRole("button", { name: "Enviar" }).click();
  const offer = page.getByTestId("voice-offer");
  await offer.waitFor({ timeout: 20000 }).catch(() => {});
  const visible = await offer.isVisible();
  const bubbles = await page.locator("main").innerText();
  const oneLine = visible && (await offer.boundingBox()).height <= 44;
  check("chat: aviso breve de una línea, cerrable, que abre «Notas de voz»",
    oneLine && (await offer.getByRole("button", { name: "Cerrar el aviso" }).isVisible()) && (await offer.getByRole("button", { name: /Notas de voz/ }).isVisible()), String(visible));
  check("chat: la respuesta de la pareja no menciona créditos", !/Activar notas de voz|créditos/.test(bubbles));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/voice-offer-iphone.png` });
  await offer.getByRole("button", { name: /Notas de voz/ }).click();
  const vs = page.getByTestId("feature-sheet");
  await vs.waitFor({ timeout: 5000 });
  check("chat: la ventana «Notas de voz» lleva a «Planes y créditos» (sin activar nada en el chat) y recuerda que se puede seguir por escrito",
    /^Notas de voz/.test(await vs.innerText()) && /Puedes seguir conversando por escrito/.test(await vs.innerText()) && (await vs.getByRole("link", { name: "Activar en Planes y créditos" }).isVisible()) && (await vs.getByRole("button", { name: /Usar mis créditos/ }).count()) === 0 && (await sb(`/__billing?user=${U.uid}`)).voiceAuto === false);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/voice-offer-activated.png` });
  // El usuario la activa en «Planes y créditos» (consentimiento expreso) y vuelve al chat.
  await U.api.post("/api/account/auto-credits", { data: { enabled: true } });
  check("activada en Planes: autorización guardada en el servidor", (await sb(`/__billing?user=${U.uid}`)).voiceAuto === true);
  await fetch(`${VEN}/__reset`);
  await vs.getByRole("button", { name: "Cerrar" }).first().click();
  await page.getByLabel("Mensaje para Lucy").fill("Mándame otro audio [[reply_emoji]]");
  await page.getByRole("button", { name: "Enviar" }).click();
  await page.waitForFunction(() => document.querySelectorAll("audio").length > 0, null, { timeout: 20000 }).catch(() => {});
  check("chat: tras activarla, la siguiente nota se genera sin pedir confirmación (1 crédito)",
    (await ven("/__state")).speech.length === 1 && (await wallet(U.uid)) === "1/0" && !(await page.getByTestId("voice-offer").isVisible()), await wallet(U.uid));
  await browser.close();

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
