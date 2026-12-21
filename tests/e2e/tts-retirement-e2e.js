// E2E (SIMULADO, sin coste) de la retirada de modelos de voz de Venice (incidente: tts-gemini-3-1-flash retirado el
// 18-12-2026). Tres instancias de la app contra el mismo Supabase y Venice simulados:
//  - normal:   modelo por defecto (tts-gemini-3-8-flash, WAV). Nota cobrada 1 crédito, audio WAV medido y guardado.
//              Con cabeceras x-venice-deprecated, el servidor lo registra (venice_deprecation).
//  - antiguo:  VENICE_TTS_MODEL=tts-gemini-3-1-flash (variable desactualizada). Se usa el sustituto, no falla.
//  - perdido:  VENICE_TTS_MODEL=tts-desaparecido-test (404 sin sustituto). Respuesta escrita, aviso, 0 créditos y
//              reserva liberada: nunca se cobra una nota que no se entrega.
// Uso: node tests/e2e/tts-retirement-e2e.js <app-normal> <log-normal> <app-antiguo> <log-antiguo> <app-perdido> [supabase] [venice]
const { request } = require("playwright");
const crypto = require("crypto");
const fs = require("fs");
const [APP, LOG, APP_OLD, LOG_OLD, APP_GONE] = process.argv.slice(2, 7);
const SB = process.argv[7] ?? "http://127.0.0.1:3904";
const VEN = process.argv[8] ?? "http://127.0.0.1:3903/api/v1";
const get = async (base, path) => (await fetch(base + path)).json();
const sb = (path) => get(SB, path);
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const logEvents = (file, event) => fs.readFileSync(file, "utf8").split("\n").filter((l) => l.includes(`"event":"${event}"`)).map((l) => JSON.parse(l.slice(l.indexOf("{"))));

let n = 0;
async function account(base) {
  const origin = new URL(base).origin;
  const api = await request.newContext({ baseURL: base, extraHTTPHeaders: { Origin: origin, "x-forwarded-for": `10.88.0.${++n}` } });
  const email = `retiro-${n}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  await api.post("/api/auth/verify", { data: { email, code: (await sb("/__state")).codes[email], acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  const character = { name: "Lucy", appearance: "Mujer morena de pelo ondulado y ojos verdes", age: 30, identity: "woman" };
  const gen = await (await api.post("/api/companion/portrait", { data: character })).json();
  const cj = await (await api.post("/api/companion", { data: { ...character, portrait: gen.image, token: gen.token, voiceId: gen.voice?.id } })).json();
  await fetch(`${SB}/__credits?user=${uid}&n=5`);
  await api.post("/api/account/voice-credits", { data: { enabled: true } });
  const send = (content) => api.post("/api/chat", { data: { partnerId: cj.partnerId, message: { id: crypto.randomUUID(), content } } });
  const wallet = async () => { const b = await sb(`/__billing?user=${uid}`); return `${b.balance}/${b.reserved}`; };
  const holds = async () => (await sb(`/__billing?user=${uid}`)).holds.filter((h) => h.kind?.startsWith("audio"));
  return { api, uid, pid: cj.partnerId, send, wallet, holds };
}
const lastReq = async () => (await get(VEN, "/__state")).speechReq?.at(-1);

(async () => {
  // 1. Modelo por defecto: Gemini 3.8 Flash TTS en WAV, misma voz, 1 crédito, audio guardado como .wav.
  const A = await account(APP);
  await fetch(`${VEN}/__reset`);
  let r = await A.send("Mándame un audio [[reply_emoji]]");
  let j = await r.json();
  let req = await lastReq();
  check("modelo por defecto: tts-gemini-3-8-flash, formato wav, voz de la pareja (Sulafat)", req?.model === "tts-gemini-3-8-flash" && req.format === "wav" && req.voice === "Sulafat", JSON.stringify(req));
  check("nota entregada y cobrada una vez (5 → 4)", r.status() === 200 && j.audio?.status === "ok" && (await A.wallet()) === "4/0", `${j.audio?.status} ${await A.wallet()}`);
  check("el audio se guarda como WAV (extensión según el formato real)", /\/tts-[^/]+\.wav$/.test(j.audio?.url ?? ""), j.audio?.url);
  const media = await A.api.get(j.audio.url, { maxRedirects: 0 });
  check("el audio guardado es accesible (redirección firmada)", [200, 302].includes(media.status()), String(media.status()));
  const reload = (await (await A.api.get(`/api/companion?partner=${A.pid}`)).json()).state?.messages ?? [];
  check("al recargar, el mensaje conserva su audio .wav", reload.some((m) => /\.wav$/.test(m.audioUrl ?? "")), JSON.stringify(reload.map((m) => m.audioUrl ?? null)));
  const okLog = logEvents(LOG, "voice").filter((e) => e.op === "tts" && e.outcome === "ok").at(-1);
  check("duración real medida en el WAV (límite de 20 s operativo)", typeof okLog?.seconds === "number" && okLog.seconds > 0 && okLog.model === "tts-gemini-3-8-flash", JSON.stringify(okLog));

  // 2. Aviso de retirada en la respuesta de Venice: se registra (sin datos del usuario) y la nota funciona.
  await fetch(`${VEN}/__reset`);
  r = await A.send("Mándame un audio [[tts_deprecated]]");
  j = await r.json();
  const dep = logEvents(LOG, "venice_deprecation").find((e) => e.source === "response" && e.path === "/audio/speech");
  check("cabeceras x-venice-deprecated: registro venice_deprecation con sustituto y fecha", dep?.replacement === "tts-gemini-9-flash" && dep.date === "2027-01-15" && dep.model === "tts-gemini-3-8-flash", JSON.stringify(dep));
  check("con aviso de retirada la nota se entrega y se cobra (4 → 3)", j.audio?.status === "ok" && (await A.wallet()) === "3/0", await A.wallet());

  // 3. Variable desactualizada (VENICE_TTS_MODEL=tts-gemini-3-1-flash): se usa el sustituto.
  const B = await account(APP_OLD);
  await fetch(`${VEN}/__reset`);
  r = await B.send("Mándame un audio [[reply_emoji]]");
  j = await r.json();
  req = await lastReq();
  check("variable con el modelo retirado: se llama a tts-gemini-3-8-flash (wav) y la nota se entrega", req?.model === "tts-gemini-3-8-flash" && req.format === "wav" && j.audio?.status === "ok" && (await B.wallet()) === "4/0", `${JSON.stringify(req)} ${await B.wallet()}`);
  const cfg = logEvents(LOG_OLD, "venice_deprecation").find((e) => e.source === "config");
  check("se registra que la configuración apunta a un modelo retirado", cfg?.configured === "tts-gemini-3-1-flash" && cfg.using === "tts-gemini-3-8-flash", JSON.stringify(cfg));

  // 4. Modelo que desaparece sin sustituto (404): no se cobra nada y la pareja responde por escrito.
  const C = await account(APP_GONE);
  await fetch(`${VEN}/__reset`);
  r = await C.send("Mándame un audio [[reply_emoji]]");
  j = await r.json();
  const h = (await C.holds()).at(-1);
  const msgs = j.messages ?? [];
  check("404 del modelo: respuesta escrita entregada y aviso breve con código", r.status() === 200 && !j.audio && msgs.some((m) => m.role === "assistant" && m.status !== "failed" && !m.audioUrl) && msgs.at(-1)?.status === "failed" && !!msgs.at(-1)?.notice?.code, JSON.stringify(msgs.slice(-2).map((m) => [m.status, m.notice?.code])));
  check("404 del modelo: 0 créditos consumidos y reserva liberada", (await C.wallet()) === "5/0" && h?.status === "released", `${await C.wallet()} ${h?.status}`);
  check("404 del modelo: el aviso al usuario no muestra detalles internos", !/tts-desaparecido|404|Venice/i.test(JSON.stringify(msgs.at(-1)?.content ?? "")), msgs.at(-1)?.content);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); console.log(`FAIL excepción: ${e.message}`); process.exit(1); });
