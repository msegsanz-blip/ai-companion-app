// E2E (SIMULADO, sin coste) del selector de proveedor de voz: Gemini (por defecto) o xAI TTS v1, ambos vía Venice, o
// ElevenLabs v4 (API propia; ELEVENLABS_API_BASE apunta al mismo simulador y ELEVENLABS_API_KEY es un valor de prueba).
// La app se compila con NEXT_PUBLIC_VOICE_TTS_PROVIDER (gemini si falta) y esta prueba comprueba lo que corresponde:
//  - la nota de voz llama al modelo, voz, formato e idioma del proveedor activo, a partir del perfil de la pareja;
//  - se cobra 1 crédito, el audio se guarda con su extensión real y se mide su duración (límite de 20 s);
//  - un rechazo del proveedor no cobra nada y libera la reserva;
//  - la regla de las respuestas habladas es la del proveedor (Gemini: insinuar; xAI: sin esa limitación);
//  - el perfil guardado de la pareja (voice_id) no cambia: es lo que hace reversible el cambio;
//  - las muestras de ambos proveedores siguen servidas (nada se borra);
//  - con xAI, las etiquetas de expresión llegan solo al audio: nunca al chat, al historial ni a la transcripción.
// Uso: NEXT_PUBLIC_VOICE_TTS_PROVIDER=xai|elevenlabs node tests/e2e/tts-provider-e2e.js <app> <log-app> [supabase] [venice]
const { request } = require("playwright");
const crypto = require("crypto");
const fs = require("fs");
const [APP, LOG] = process.argv.slice(2, 4);
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const VEN = process.argv[5] ?? "http://127.0.0.1:3903/api/v1";
const XAI = process.env.NEXT_PUBLIC_VOICE_TTS_PROVIDER === "xai";
const ELEVEN = process.env.NEXT_PUBLIC_VOICE_TTS_PROVIDER === "elevenlabs";
const E = ELEVEN
  ? { model: "eleven_v4", format: "mp3_44100_128", ext: "mp3", calida: { voice: "KDG2CWzkFgcZz4Vqbu8m", language: null }, alegre: { voice: "1eHrpOW5l98cxiSRjbzJ", language: null } }
  : XAI
  ? { model: "tts-xai-v1", format: "mp3", ext: "mp3", calida: { voice: "luna", language: "es-ES" }, alegre: { voice: "iris", language: "es-ES" } }
  : { model: "tts-gemini-3-8-flash", format: "wav", ext: "wav", calida: { voice: "Sulafat", language: null }, alegre: { voice: "Autonoe", language: null } };
const get = async (base, path) => (await fetch(base + path)).json();
const sb = (path) => get(SB, path);
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const logEvents = (file, event) => fs.readFileSync(file, "utf8").split("\n").filter((l) => l.includes(`"event":"${event}"`)).map((l) => JSON.parse(l.slice(l.indexOf("{"))));
const lastReq = async () => (await get(VEN, "/__state")).speechReq?.at(-1);

(async () => {
  console.log(`Proveedor de la compilación: ${ELEVEN ? "ElevenLabs" : XAI ? "xAI" : "Gemini"}`);
  const origin = new URL(APP).origin;
  const api = await request.newContext({ baseURL: APP, extraHTTPHeaders: { Origin: origin, "x-forwarded-for": "10.77.0.1" } });
  const email = `proveedor-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  await api.post("/api/auth/verify", { data: { email, code: (await sb("/__state")).codes[email], acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  const character = { name: "Lucy", appearance: "Mujer morena de pelo ondulado y ojos verdes", age: 30, identity: "woman" };
  const gen = await (await api.post("/api/companion/portrait", { data: character })).json();
  const cj = await (await api.post("/api/companion", { data: { ...character, portrait: gen.image, token: gen.token, voiceId: "f-calida" } })).json();
  const send = (content) => api.post("/api/chat", { data: { partnerId: cj.partnerId, message: { id: crypto.randomUUID(), content } } });
  const listen = (offerId) => api.post("/api/chat/voice/listen", { data: { partnerId: cj.partnerId, offerId, expectedCredits: 1 } });
  const billing = () => sb(`/__billing?user=${uid}`);
  const wallet = async () => { const b = await billing(); return `${b.balance}/${b.reserved}`; };
  const voiceIdSaved = async () => (await (await api.get(`/api/companion?partner=${cj.partnerId}`)).json()).state?.character?.voiceId;

  // 1. Nota incluida en el plan, perfil «Cálida»: voz real del proveedor activo, con su idioma; audio guardado y medido.
  await fetch(`${SB}/__voice?user=${uid}&plan=50`);
  const notes0 = (await billing()).audioPlan;
  await fetch(`${VEN}/__reset`);
  let r = await send("Mándame un audio [[reply_emoji]]");
  let j = await r.json();
  let req = await lastReq();
  check(`Cálida: ${E.model}, ${E.format}, voz ${E.calida.voice}, idioma ${E.calida.language ?? "sin ajuste"}`, req?.model === E.model && req.format === E.format && req.voice === E.calida.voice && req.language === E.calida.language, JSON.stringify(req));
  check("nota entregada y descontada una vez de las notas del plan", r.status() === 200 && j.audio?.status === "ok" && (await billing()).audioPlan === notes0 - 1, `${j.audio?.status} ${notes0} → ${(await billing()).audioPlan}`);
  check(`el audio se guarda como .${E.ext} (formato real del proveedor)`, new RegExp(`/tts-[^/]+\\.${E.ext}$`).test(j.audio?.url ?? ""), j.audio?.url);
  const media = await api.get(j.audio.url, { maxRedirects: 0 });
  check("el audio guardado es accesible (redirección firmada)", [200, 302].includes(media.status()), String(media.status()));
  const okLog = logEvents(LOG, "voice").filter((e) => e.op === "tts" && e.outcome === "ok").at(-1);
  check("duración real medida (límite de 20 s operativo) y modelo correcto en el registro", typeof okLog?.seconds === "number" && okLog.seconds > 0 && okLog.model === E.model && okLog.voice === "f-calida", JSON.stringify(okLog));
  const chat = (await get(VEN, "/__state")).chat.filter((c) => c.spokenRule).at(-1);
  check(XAI || ELEVEN ? "regla hablada sin la limitación de Gemini" : "regla hablada de Gemini: insinuar, sin describir actos", XAI || ELEVEN ? !/insinúa|no describas/.test(chat?.spokenRuleText ?? "x insinúa") && /tan explícita o explícito/.test(chat?.spokenRuleText ?? "") : /insinúa en lugar de detallar/.test(chat?.spokenRuleText ?? ""), (chat?.spokenRuleText ?? "").slice(-160));

  if (ELEVEN) {
    check("ElevenLabs: una sola entrada de diálogo y la clave enviada en la cabecera (sin mostrar su valor)", req?.inputs === 1 && req.key === "present" && req.provider === "elevenlabs", JSON.stringify(req));
    check("ElevenLabs: el registro no contiene la clave", !fs.readFileSync(LOG, "utf8").includes(process.env.ELEVENLABS_API_KEY ?? "clave-inexistente"), "");
  }

  // 2. Cambiar de perfil: «Alegre» suena con su voz del proveedor (en xAI, Iris con es-ES).
  const patch = await api.patch(`/api/partners/${cj.partnerId}`, { data: { voiceId: "f-alegre" } });
  await fetch(`${VEN}/__reset`);
  r = await send("Mándame otro audio [[reply_emoji]]");
  j = await r.json();
  req = await lastReq();
  check(`Alegre: voz ${E.alegre.voice}, idioma ${E.alegre.language ?? "sin ajuste"}`, patch.status() === 200 && req?.voice === E.alegre.voice && req.language === E.alegre.language && j.audio?.status === "ok", `${patch.status()} ${JSON.stringify(req)}`);

  // 3. Sin notas incluidas: tarjeta bloqueada; al desbloquearla (1 crédito) se locuta con el proveedor activo.
  await fetch(`${SB}/__voice?user=${uid}&plan=0`);
  await fetch(`${SB}/__credits?user=${uid}&n=5`);
  await fetch(`${VEN}/__reset`);
  r = await send("Mándame un audio [[reply_emoji]]");
  j = await r.json();
  let card = j.messages?.at(-1);
  check("sin notas incluidas: tarjeta de audio bloqueada, 0 llamadas de voz y saldo intacto", card?.status === "locked" && card.offer?.kind === "audio" && !(await lastReq()) && (await wallet()) === "5/0", `${card?.status} ${await wallet()}`);
  r = await listen(card.offer.id);
  j = await r.json();
  req = await lastReq();
  const unlocked = j.messages?.at(-1);
  check("desbloqueo sin etiquetas (mensaje anterior o Gemini): se locuta exactamente el texto mostrado", req && (await get(VEN, "/__state")).speech?.at(-1) === unlocked?.content, `${(await get(VEN, "/__state")).speech?.at(-1)} | ${unlocked?.content}`);
  check(`desbloqueo: ${E.model} con la voz ${E.alegre.voice}, 1 crédito (5 → 4) y audio .${E.ext}`, r.status() === 200 && req?.model === E.model && req.voice === E.alegre.voice && (await wallet()) === "4/0" && new RegExp(`\\.${E.ext}$`).test(unlocked?.audioUrl ?? ""), `${r.status()} ${JSON.stringify(req)} ${await wallet()} ${unlocked?.audioUrl}`);

  // 4. Rechazo del proveedor al desbloquear: no se cobra, se libera la reserva y la tarjeta sigue bloqueada.
  await fetch(`${VEN}/__reset`);
  r = await send("Quiero oír tu voz [[tts_prohibited]]");
  j = await r.json();
  card = j.messages?.at(-1);
  r = await listen(card?.offer?.id);
  const holds = (await billing()).holds.filter((h) => h.kind?.startsWith("audio"));
  const after = (await (await api.get(`/api/companion?partner=${cj.partnerId}`)).json()).state?.messages?.find((m) => m.id === card?.id);
  check("rechazo del proveedor: 0 créditos, reserva liberada y tarjeta aún bloqueada (se puede reintentar)", r.status() !== 200 && (await wallet()) === "4/0" && holds.at(-1)?.status === "released" && after?.status === "locked", `${r.status()} ${await wallet()} ${holds.at(-1)?.status} ${after?.status}`);

  // 4a. Fallo técnico al desbloquear: sin transcripción, sin respuesta escrita automática, sin cobro; se puede reintentar.
  await fetch(`${VEN}/__reset`);
  r = await send("Mándame un audio [[reply_emoji]]");
  j = await r.json();
  card = j.messages?.at(-1);
  const hidden = (await sb("/__messages")).messages.find((m) => m.id === card?.id)?.content ?? "";
  const nMsgs = (await (await api.get(`/api/companion?partner=${cj.partnerId}`)).json()).state?.messages?.length;
  const wF = await wallet();
  await fetch(`${VEN}/__ttsfail?n=1`);
  r = await listen(card?.offer?.id);
  const failBody = await r.text();
  const afterFail = (await (await api.get(`/api/companion?partner=${cj.partnerId}`)).json()).state;
  const cardAfter = afterFail?.messages?.find((m) => m.id === card?.id);
  check("fallo al desbloquear: 503 sin transcripción ni texto del audio en la respuesta", r.status() === 503 && hidden.length > 10 && !failBody.includes(hidden.slice(0, 20)) && !/"messages"/.test(failBody), `${r.status()} ${failBody.slice(0, 160)}`);
  check("fallo al desbloquear: la tarjeta sigue bloqueada y sin texto; no aparece ninguna respuesta escrita nueva", cardAfter?.status === "locked" && !cardAfter.content && afterFail.messages.length === nMsgs, `${cardAfter?.status} ${afterFail?.messages?.length}/${nMsgs}`);
  check("fallo al desbloquear: 0 créditos y reserva liberada", (await wallet()) === wF && (await billing()).holds.filter((h) => h.kind?.startsWith("audio")).at(-1)?.status === "released", `${wF} → ${await wallet()}`);
  r = await listen(card?.offer?.id);
  j = await r.json();
  check("reintento tras el fallo: se entrega el audio en la misma tarjeta y se cobra 1 crédito", r.status() === 200 && j.messages?.at(-1)?.id === card?.id && j.messages.at(-1).status === "ready" && !!j.audio?.url && Number(wF.split("/")[0]) - 1 === Number((await wallet()).split("/")[0]), `${r.status()} ${wF} → ${await wallet()}`);

  // 4b. Etiquetas de expresión (solo xAI): llegan al audio y nunca al chat, al historial ni a la transcripción.
  const TAG_RE = /\[[a-z-]+\]|<\/?[a-z-]+>/;
  const visible = async (id) => (await (await api.get(`/api/companion?partner=${cj.partnerId}`)).json()).state?.messages?.find((m) => m.id === id);
  await fetch(`${SB}/__voice?user=${uid}&plan=50`);
  await fetch(`${VEN}/__reset`);
  r = await send("Mándame un audio [[reply_tags]]");
  j = await r.json();
  let st = await get(VEN, "/__state");
  const sent = st.speech?.at(-1) ?? "";
  const note = j.messages?.at(-1);
  const stored = await visible(note?.id);
  const ruleText = st.chat.filter((c) => c.spokenRule).at(-1)?.spokenRuleText ?? "";
  if (XAI) {
    check("xAI: la regla hablada ofrece las etiquetas permitidas y pide usarlas poco", /\[pause\]/.test(ruleText) && /<soft>/.test(ruleText) && /Úsalas poco/.test(ruleText) && !/whisper|breath/.test(ruleText), ruleText.slice(-200));
    check("xAI: el audio recibe el texto con sus etiquetas", sent === "Todavía estoy temblando… [sigh] Me ha encantado verte. <soft>Quédate así, conmigo.</soft> [pause] Dentro de un rato… [chuckle] quiero repetirlo.", sent);
    const plain = "Todavía estoy temblando… Me ha encantado verte. Quédate así, conmigo. Dentro de un rato… quiero repetirlo.";
    check("xAI: el chat recibe exactamente las mismas palabras, sin etiquetas", note?.content === plain && j.audio?.status === "ok", note?.content);
    check("xAI: lo guardado (historial y transcripción) no lleva etiquetas", stored?.content === plain, stored?.content);
    const tagLog = logEvents(LOG, "voice").filter((e) => e.op === "tts" && e.outcome === "ok").at(-1);
    check("xAI: el registro cuenta las etiquetas sin guardar el texto", tagLog?.tags === 4 && !JSON.stringify(tagLog).includes("temblando"), JSON.stringify(tagLog));
    // Siguiente turno: el modelo no ve etiquetas en el historial (no aprende patrones de sus respuestas anteriores).
    await send("Cuéntame más [[reply_emoji]]");
    st = await get(VEN, "/__state");
    const hist = st.chat.filter((c) => c.spokenRule || c.voiceRule).at(-1)?.assistantHistory ?? "";
    check("xAI: el historial enviado al modelo tiene la respuesta anterior sin etiquetas", hist.includes("Todavía estoy temblando… Me ha encantado verte.") && !TAG_RE.test(hist), hist.slice(-160));
    await fetch(`${VEN}/__reset`);
    r = await send("Mándame un audio [[reply_bad_tags]]");
    j = await r.json();
    const bad = (await get(VEN, "/__state")).speech?.at(-1) ?? "";
    check("xAI: etiquetas desconocidas o mal cerradas no se envían ni se muestran (texto limpio en ambos)", !TAG_RE.test(bad) && !TAG_RE.test(j.messages?.at(-1)?.content ?? "x[") && bad === j.messages?.at(-1)?.content, `${bad} | ${j.messages?.at(-1)?.content}`);
    // Sin notas incluidas: la tarjeta conserva sus etiquetas SOLO en el servidor y, al desbloquearla, suena con ellas.
    const tagged = "Todavía estoy temblando… [sigh] Me ha encantado verte. <soft>Quédate así, conmigo.</soft> [pause] Dentro de un rato… [chuckle] quiero repetirlo.";
    const plain2 = "Todavía estoy temblando… Me ha encantado verte. Quédate así, conmigo. Dentro de un rato… quiero repetirlo.";
    const row = async (id) => (await sb("/__messages")).messages.find((m) => m.id === id);
    await fetch(`${SB}/__voice?user=${uid}&plan=0`);
    await fetch(`${VEN}/__reset`);
    r = await send("Mándame un audio [[reply_tags]]");
    j = await r.json();
    card = j.messages?.at(-1);
    check("xAI bloqueada: el navegador recibe la tarjeta sin texto y sin etiquetas", card?.status === "locked" && card.content === "" && !(await lastReq()), JSON.stringify({ status: card?.status, content: card?.content }));
    check("xAI bloqueada: la fila del servidor guarda el texto con sus etiquetas (solo servidor)", (await row(card?.id))?.content === tagged, (await row(card?.id))?.content);
    const lockedView = await visible(card?.id);
    check("xAI bloqueada: al recargar el chat, sigue sin texto ni etiquetas", lockedView?.status === "locked" && !lockedView.content && !TAG_RE.test(JSON.stringify(lockedView)), JSON.stringify(lockedView).slice(0, 160));
    // Siguiente turno con la tarjeta aún bloqueada: el modelo la ve en el historial sin etiquetas.
    await fetch(`${SB}/__voice?user=${uid}&plan=50`);
    await send("Vale, cuéntame otra cosa [[reply_emoji]]");
    st = await get(VEN, "/__state");
    const hist2 = st.chat.filter((c) => c.spokenRule || c.voiceRule).at(-1)?.assistantHistory ?? "";
    check("xAI bloqueada: el historial del modelo tiene la tarjeta sin etiquetas", hist2.includes(plain2) && !TAG_RE.test(hist2), hist2.slice(-140));
    const mem = JSON.stringify((await get(VEN, "/__state")).memory ?? []);
    // Solo las etiquetas de voz: el prompt de memoria tiene sus propias marcas (<conversacion>).
    const VOICE_TAG_RE = /\[(?:pause|sigh|chuckle|giggle|exhale)\]|<\/?(?:soft|slow|emphasis|lower-pitch)>/;
    check("xAI bloqueada: la memoria nunca recibe etiquetas de voz", !VOICE_TAG_RE.test(mem.replace(/\\u003c/g, "<").replace(/\\u003e/g, ">")), `${mem.length} caracteres`);
    await fetch(`${SB}/__voice?user=${uid}&plan=0`);
    const w0 = await wallet();
    await fetch(`${VEN}/__reset`);
    r = await listen(card?.offer?.id);
    j = await r.json();
    const unlockedSent = (await get(VEN, "/__state")).speech?.at(-1) ?? "";
    const shown = j.messages?.at(-1);
    check("xAI desbloqueo: el audio recibe el texto con sus etiquetas (variante 3)", unlockedSent === tagged, unlockedSent);
    check("xAI desbloqueo: 1 crédito, como siempre", r.status() === 200 && Number(w0.split("/")[0]) - 1 === Number((await wallet()).split("/")[0]), `${w0} → ${await wallet()}`);
    check("xAI desbloqueo: el chat muestra las mismas palabras sin etiquetas", shown?.content === plain2 && shown.status === "ready" && !!shown.audioUrl, shown?.content);
    check("xAI desbloqueo: la fila guardada queda sin etiquetas", (await row(card?.id))?.content === plain2 && (await visible(card?.id))?.content === plain2, (await row(card?.id))?.content);
    const unlockLog = logEvents(LOG, "voice").filter((e) => e.op === "tts" && e.outcome === "ok").at(-1);
    check("xAI desbloqueo: el registro cuenta 4 etiquetas sin guardar el texto", unlockLog?.tags === 4 && !JSON.stringify(unlockLog).includes("temblando"), JSON.stringify(unlockLog));
  } else if (ELEVEN) {
    check("ElevenLabs: la regla hablada ofrece sus etiquetas (no las de xAI) y pide usarlas poco", /\[warmly\]/.test(ruleText) && /\[laughs\]/.test(ruleText) && /Úsalas poco/.test(ruleText) && !/<soft>|\[pause\]/.test(ruleText), ruleText.slice(-200));
    check("ElevenLabs: etiquetas de xAI no válidas aquí → el audio recibe el texto limpio", sent === note?.content && !TAG_RE.test(sent), sent);
    await fetch(`${VEN}/__reset`);
    r = await send("Mándame un audio [[reply_eleven_tags]]");
    j = await r.json();
    const tagged = "[warmly] Todavía estoy temblando… Me ha encantado verte. [whispers] Quédate así, conmigo. Dentro de un rato quiero repetirlo. [laughs]";
    const plain = "Todavía estoy temblando… Me ha encantado verte. Quédate así, conmigo. Dentro de un rato quiero repetirlo.";
    const sentE = (await get(VEN, "/__state")).speech?.at(-1) ?? "";
    check("ElevenLabs: el audio recibe sus etiquetas (también la risa final)", sentE === tagged, sentE);
    check("ElevenLabs: el chat y lo guardado llevan las mismas palabras sin etiquetas", j.messages?.at(-1)?.content === plain && (await visible(j.messages?.at(-1)?.id))?.content === plain, j.messages?.at(-1)?.content);
    const tagLog = logEvents(LOG, "voice").filter((e) => e.op === "tts" && e.outcome === "ok").at(-1);
    check("ElevenLabs: registro con modelo eleven_v4 y 3 etiquetas, sin texto", tagLog?.tags === 3 && tagLog.model === "eleven_v4" && !JSON.stringify(tagLog).includes("temblando"), JSON.stringify(tagLog));
    // Tarjeta bloqueada: etiquetas solo en el servidor; al desbloquear, suena con ellas.
    const row = async (id) => (await sb("/__messages")).messages.find((m) => m.id === id);
    await fetch(`${SB}/__voice?user=${uid}&plan=0`);
    await fetch(`${VEN}/__reset`);
    r = await send("Mándame un audio [[reply_eleven_tags]]");
    j = await r.json();
    card = j.messages?.at(-1);
    check("ElevenLabs bloqueada: tarjeta sin texto en el navegador y etiquetas solo en la fila del servidor", card?.status === "locked" && card.content === "" && (await row(card?.id))?.content === tagged, `${card?.status} ${(await row(card?.id))?.content}`);
    const w0 = await wallet();
    r = await listen(card?.offer?.id);
    j = await r.json();
    check("ElevenLabs desbloqueo: audio con etiquetas, 1 crédito, chat sin etiquetas", (await get(VEN, "/__state")).speech?.at(-1) === tagged && r.status() === 200 && Number(w0.split("/")[0]) - 1 === Number((await wallet()).split("/")[0]) && j.messages?.at(-1)?.content === plain, `${w0} → ${await wallet()}`);
    // Cuota de la clave agotada en ElevenLabs: no se cobra y la respuesta va escrita.
    await fetch(`${SB}/__voice?user=${uid}&plan=50`);
    const notesQ = (await billing()).audioPlan;
    r = await send("Mándame un audio [[tts_quota]]");
    j = await r.json();
    check("ElevenLabs sin saldo de la clave: respuesta escrita y sin descontar la nota", r.status() === 200 && j.audio?.status !== "ok" && (await billing()).audioPlan === notesQ && !!j.messages?.at(-1)?.content, `${j.audio?.status} ${notesQ} → ${(await billing()).audioPlan}`);
    const qLog = logEvents(LOG, "voice").filter((e) => e.op === "tts").at(-1);
    check("ElevenLabs sin saldo: registrado como insufficient_balance", qLog?.code === "insufficient_balance", JSON.stringify(qLog));
    // Clave mal configurada (identificador en lugar de la clave): ElevenLabs responde 400, pero es autenticación, no petición.
    const notesK = (await billing()).audioPlan;
    r = await send("Mándame un audio [[tts_key_id]]");
    j = await r.json();
    check("ElevenLabs clave inválida (400): respuesta escrita y sin descontar la nota", r.status() === 200 && j.audio?.status !== "ok" && (await billing()).audioPlan === notesK && !!j.messages?.at(-1)?.content, `${j.audio?.status} ${notesK} → ${(await billing()).audioPlan}`);
    const kLog = logEvents(LOG, "voice").filter((e) => e.op === "tts").at(-1);
    check("ElevenLabs clave inválida: registrada como unauthorized (no bad_request)", kLog?.code === "unauthorized", JSON.stringify(kLog));
    check("ElevenLabs clave inválida: aviso operativo sin la clave", logEvents(LOG, "elevenlabs_unauthorized").some((e) => e.code === "api_key_id_used_as_api_key") && !fs.readFileSync(LOG, "utf8").includes(process.env.ELEVENLABS_API_KEY ?? "clave-inexistente"), "");
  } else {
    check("Gemini: la regla hablada no menciona etiquetas de voz", !/\[pause\]|<soft>|etiqueta/.test(ruleText), ruleText.slice(-160));
  }

  // 4. Reversibilidad: la pareja guarda solo su perfil (nunca la voz del proveedor).
  const saved = await voiceIdSaved();
  check("la pareja guarda el perfil (f-alegre), no la voz del proveedor", saved === "f-alegre", String(saved));

  // 5. Muestras: las de ambos proveedores siguen servidas (nada se borra).
  for (const s of ["xai/luna.mp3", "xai/helios.mp3", "sulafat.mp3", "charon.mp3", ...(ELEVEN ? ["elevenlabs/KDG2CWzkFgcZz4Vqbu8m.mp3"] : [])]) {
    const res = await api.get(`/voices/${s}`);
    check(`muestra /voices/${s} servida como audio/mpeg`, res.status() === 200 && /audio\/mpeg/.test(res.headers()["content-type"] ?? ""), `${res.status()}`);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); console.log(`FAIL excepción: ${e.message}`); process.exit(1); });
