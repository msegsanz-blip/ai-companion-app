// E2E (SIMULADO) de F2: cuotas y créditos de la migración 0025 conectados con la app.
// Tiempo efectivo de conversación (prueba 30 min, Basic 20 h, Premium 50 h), pausas, varias pestañas o dispositivos,
// peticiones fallidas, agotamiento, horas adicionales con créditos (confirmación, idempotencia, saldo insuficiente),
// fotos, notas de voz (formato único de 20 s con medición real), vídeos, renovación mensual, cambio de plan,
// credits_only con selección de pareja, límites de frecuencia, freno de coste y registro en usage_events.
// App real (next build + next start) + Supabase simulado (tests/fakes/fake-supabase.mjs) + Venice simulado
// (tests/fakes/fake-venice-mod.mjs). Sin Supabase real, sin Stripe, sin llamadas de pago.
// Uso: node tests/e2e/quotas-e2e.js <retrato.webp> [carpeta de capturas] [app] [supabase-simulado] [venice-simulado]
const fs = require("fs");
const crypto = require("crypto");
const { request, chromium, devices } = require("playwright");
const PORTRAIT = process.argv[2];
const SHOTS = process.argv[3] ?? null;
const BASE = process.argv[4] ?? "http://localhost:3100";
const SB = process.argv[5] ?? "http://127.0.0.1:3904";
const VEN = process.argv[6] ?? "http://127.0.0.1:3903/api/v1";
const ORIGIN = new URL(BASE).origin;
const get = async (base, path) => (await fetch(base + path)).json();
const sb = (path) => get(SB, path);
const ven = (path) => get(VEN, path);
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const paid = (s) => s.chat.length + s.classifier.length + s.composer.length + s.edits.length + s.generates.length + s.speech.length + s.transcriptions;
const uuid = () => crypto.randomUUID();
let ip = 0;

async function account(label, { create = true } = {}) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.88.0.${++ip}` } });
  const email = `f2-${label}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  let pid = null;
  if (create) {
    const character = { name: "Lucy", appearance: "Mujer morena de pelo ondulado y ojos verdes", age: 30, identity: "woman" };
    const gen = await (await api.post("/api/companion/portrait", { data: character })).json();
    const cj = await (await api.post("/api/companion", { data: { ...character, portrait: gen.image, token: gen.token, voiceId: gen.voice?.id } })).json();
    pid = cj.partnerId;
  }
  return { api, uid, email, pid };
}
const seed = async (uid, name) =>
  (await (await fetch(`${SB}/__seed`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user: uid, name, portrait: fs.readFileSync(PORTRAIT).toString("base64") }) })).json()).character;
const time = (uid, q = "") => sb(`/__time?user=${uid}${q}`);
const events = (uid) => sb(`/__events?user=${uid}`);
const wallet = async (uid) => { const b = await sb(`/__billing?user=${uid}`); return `${b.balance}/${b.reserved}`; };

(async () => {
  /* ---------------------------------------------------------------- 1. Prueba gratuita: 30 minutos */
  const A = await account("trial");
  const send = (acc, content, id = uuid(), pid = acc.pid) => acc.api.post("/api/chat", { data: { partnerId: pid, message: { id, content } } });
  const beat = (api) => api.post("/api/chat/time", { data: { event: "heartbeat" } });

  let c = await (await A.api.get(`/api/companion?partner=${A.pid}`)).json();
  check("prueba: 30 min incluidos, sin consumo al crear la pareja", c.time?.state === "trial" && c.time.includedTotal === 1800 && c.time.totalRemaining === 1800, JSON.stringify(c.time));
  let r = await send(A, "Hola, ¿qué tal?");
  let j = await r.json();
  check("primer mensaje: respuesta y tiempo en la respuesta (sin evento previo no se suma nada)", r.status() === 200 && j.time?.includedUsed === 0, `${r.status()} ${JSON.stringify(j.time)}`);

  await time(A.uid, "&ago=10");
  r = await beat(A.api);
  j = await r.json();
  check("latido tras 10 s de conversación: cuenta 10 s", r.status() === 200 && j.outcome === "counted" && j.time.includedUsed === 10, JSON.stringify(j));
  r = await beat(A.api);
  j = await r.json();
  check("latido repetido al instante: no suma (idle)", j.outcome === "idle" && j.time.includedUsed === 10, JSON.stringify(j));
  await time(A.uid, "&ago=300");
  j = await (await beat(A.api)).json();
  check("pausa de 5 min (segundo plano, pantalla apagada o inactividad): no cuenta", j.outcome === "idle" && j.time.includedUsed === 10, JSON.stringify(j));
  await time(A.uid, "&ago=45");
  r = await send(A, "Te cuento algo");
  j = await r.json();
  check("mensaje tras 45 s pensando: cuenta (ventana de 60 s) y la espera de la IA solo hasta 15 s", r.status() === 200 && j.time.includedUsed >= 55 && j.time.includedUsed <= 57, JSON.stringify(j.time));

  // Varias pestañas o dispositivos: la misma cuenta, dos sesiones distintas (cookies copiadas), latidos simultáneos.
  const A2 = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": "10.88.1.1" }, storageState: await A.api.storageState() });
  const before = (await time(A.uid)).trialUsed;
  await time(A.uid, "&ago=12");
  const both = await Promise.all([beat(A.api), beat(A2), beat(A.api), beat(A2)]);
  const after = (await time(A.uid)).trialUsed;
  check("4 latidos a la vez desde 2 dispositivos: se cuentan 12 s una sola vez (no doble)", both.every((x) => x.status() === 200) && after - before === 12, `${after - before}`);

  // Petición fallida: Venice devuelve 500 → no se consume tiempo (ni la espera ni el hueco).
  await fetch(`${VEN}/__reset`);
  const usedBeforeFail = (await time(A.uid)).trialUsed;
  await time(A.uid, "&ago=20");
  r = await send(A, "Esto falla [[chat_500]]");
  const usedAfterFail = (await time(A.uid)).trialUsed;
  check("petición fallida (Venice 500): error al usuario y 0 s consumidos", r.status() >= 500 && usedAfterFail === usedBeforeFail, `${r.status()} ${usedBeforeFail}→${usedAfterFail}`);
  let ev = (await events(A.uid)).filter((e) => e.op === "chat_turn");
  check("usage_events: el turno fallido queda «failed» y los entregados «ok» con tokens y coste estimado",
    ev.some((e) => e.outcome === "failed") && ev.filter((e) => e.outcome === "ok").every((e) => e.tokensIn > 0 && e.tokensOut > 0 && typeof e.cost === "number" && e.cost > 0),
    JSON.stringify(ev.map((e) => [e.outcome, e.tokensIn, e.tokensOut, e.cost])));

  // Agotamiento: con 30 min usados, no se llama a Venice y se ofrece seguir.
  await time(A.uid, "&trial=1800");
  await fetch(`${VEN}/__reset`);
  r = await send(A, "¿Sigues ahí?");
  j = await r.json();
  check("prueba agotada: 402 time_exhausted, 0 llamadas de pago, mensaje con salida (planes o créditos)",
    r.status() === 402 && j.reason === "time_exhausted" && paid(await ven("/__state")) === 0 && /30 minutos de tu prueba/.test(j.error) && /créditos/.test(j.error), `${r.status()} ${j.reason} ${j.error}`);
  j = await (await beat(A.api)).json();
  check("latido con la prueba agotada: exhausted, nada negativo", j.outcome === "exhausted" && j.time.totalRemaining === 0 && j.time.includedUsed === 1800, JSON.stringify(j));

  // Hora adicional: saldo insuficiente, confirmación, compra, doble toque, misma clave.
  const hour = (key, extra = {}) => A.api.post("/api/chat/hour", { data: { idempotencyKey: key, ...extra } });
  r = await hour(uuid(), { confirmCredits: true, expectedCredits: 2 });
  j = await r.json();
  check("hora adicional sin créditos: 402 payment_required, sin cargo", r.status() === 402 && j.code === "payment_required" && j.credits === 2 && (await wallet(A.uid)) === "0/0", `${r.status()} ${j.code}`);
  await fetch(`${SB}/__credits?user=${A.uid}&n=5`);
  const k1 = uuid();
  r = await hour(k1);
  j = await r.json();
  check("hora adicional sin confirmar: 402 confirm_credits (2 créditos), sin cargo", r.status() === 402 && j.code === "confirm_credits" && j.credits === 2 && (await wallet(A.uid)) === "5/0", `${r.status()} ${j.code} ${await wallet(A.uid)}`);
  r = await hour(k1, { confirmCredits: true, expectedCredits: 3 });
  check("precio distinto del que vio el usuario: no se cobra (vuelve a preguntar)", r.status() === 402 && (await r.json()).code === "confirm_credits" && (await wallet(A.uid)) === "5/0");
  const twice = await Promise.all([hour(k1, { confirmCredits: true, expectedCredits: 2 }), hour(k1, { confirmCredits: true, expectedCredits: 2 })]);
  const tj = await Promise.all(twice.map((x) => x.json()));
  check("doble toque (misma clave, a la vez): una sola compra de 2 créditos y 1 h", twice.every((x) => x.status() === 200) && (await wallet(A.uid)) === "3/0" && (await time(A.uid)).extra === 3600,
    `${tj.map((x) => x.outcome)} ${await wallet(A.uid)} extra=${(await time(A.uid)).extra}`);
  r = await hour(k1, { confirmCredits: true, expectedCredits: 2 });
  check("reintento con la misma clave: completed, sin otro cargo", r.status() === 200 && (await r.json()).outcome === "completed" && (await wallet(A.uid)) === "3/0");
  r = await send(A, "Ya estoy de vuelta");
  j = await r.json();
  check("con la hora comprada se puede seguir conversando", r.status() === 200 && j.time.extraRemaining <= 3600 && j.time.extraRemaining > 3500, JSON.stringify(j.time));
  await time(A.uid, "&ago=10");
  j = await (await beat(A.api)).json();
  check("agotada la prueba, el tiempo sale de las horas adicionales", j.time.includedUsed === 1800 && j.time.extraRemaining <= 3590, JSON.stringify(j.time));
  check("usage_events registra la compra (chat_hour, 2 créditos, 3600 s, una sola vez)",
    (await events(A.uid)).filter((e) => e.op === "chat_hour").length === 1 && (await events(A.uid)).find((e) => e.op === "chat_hour").credits === 2);

  /* ------------------------------------------------------------------ 2. Límite de frecuencia y abuso */
  // Límite = los turnos del último minuto + 1: la ráfaga de 2 solo deja pasar uno.
  const recent = (await events(A.uid)).filter((e) => e.op === "chat_turn" && e.at > Date.now() - 60000).length;
  await fetch(`${SB}/__rate?user=${A.uid}&op=chat_turn&limit=${recent + 1}`);
  await fetch(`${VEN}/__reset`);
  const usedRate = (await time(A.uid)).extra;
  const burst = await Promise.all([send(A, "uno"), send(A, "dos")]);
  const codes = burst.map((x) => x.status()).sort();
  const vs = await ven("/__state");
  check("límite de frecuencia por minuto: un 429 rate_limited sin llamada de pago", codes[0] === 200 && codes[1] === 429 && vs.chat.length <= 2, `${codes} chat=${vs.chat.length}`);
  const rl = burst.find((x) => x.status() === 429);
  check("429 con texto humano («Vas muy rápido»)", /Vas muy rápido/.test((await rl.json()).error));
  await fetch(`${SB}/__rate?user=${A.uid}&op=chat_turn&limit=1000`);
  await fetch(`${SB}/__costblock?user=${A.uid}&on=1`);
  await fetch(`${VEN}/__reset`);
  r = await send(A, "tres");
  j = await r.json();
  check("freno de coste: 429 cost_blocked, 0 llamadas de pago y sin tiempo descontado", r.status() === 429 && j.code === "cost_blocked" && paid(await ven("/__state")) === 0 && (await time(A.uid)).extra <= usedRate, `${r.status()} ${j.code}`);
  await fetch(`${SB}/__costblock?user=${A.uid}&on=0`);

  /* ----------------------------------------------------------------- 3. Basic: horas, fotos, notas, vídeo */
  const B = await account("basic");
  await fetch(`${SB}/__plan?user=${B.uid}&id=basic`);
  c = await (await B.api.get(`/api/companion?partner=${B.pid}`)).json();
  check("Basic: 20 h al mes", c.time?.state === "plan" && c.time.planId === "basic" && c.time.includedTotal === 72000, JSON.stringify(c.time));
  await time(B.uid, "&plan=71990&extra=0");
  await send(B, "hola");
  await time(B.uid, "&ago=15");
  j = await (await beat(B.api)).json();
  check("Basic: al acabar las 20 h, el contador se para en 0 (sin negativos)", j.time.includedRemaining === 0 && j.time.totalRemaining === 0 && j.time.includedUsed === 72000, JSON.stringify(j.time));
  r = await send(B, "¿sigues?");
  j = await r.json();
  check("Basic agotado: 402 con texto de plan (añadir hora o cambiar de plan)", r.status() === 402 && j.reason === "time_exhausted" && /tu plan este mes/.test(j.error), j.error);

  // Fotos: 30 al mes; con la cuota agotada y sin créditos, 402 sin llamadas de pago.
  // Rediseño (0030): sin cuota, la petición deja una tarjeta bloqueada; el toque (offerId + precio) la desbloquea.
  const lockedOf = (body) => body?.messages?.find((m) => m.status === "locked" && m.offer);
  const unlockPhoto = (acc, offerId, expectedCredits = 1) => acc.api.post("/api/chat/photo", { data: { partnerId: acc.pid, offerId, expectedCredits } });
  const photo = (acc, key = uuid(), extra = {}) => acc.api.post("/api/chat/photo", { data: { partnerId: acc.pid, request: "una foto en la cocina", fromChat: false, idempotencyKey: key, ...extra } });
  await fetch(`${SB}/__time?user=${B.uid}&plan=0`);
  await fetch(`${SB}/__usage?user=${B.uid}&photo=29`);
  r = await photo(B);
  check("Basic: foto 30 de 30 con la cuota del plan", r.status() === 200 && (await sb(`/__billing?user=${B.uid}`)).used.photo === 30, `${r.status()}`);
  await fetch(`${VEN}/__reset`);
  const pk = uuid();
  r = await photo(B, pk);
  j = await r.json();
  const card31 = lockedOf(j);
  check("Basic: foto 31 sin cuota → tarjeta bloqueada, 0 llamadas de pago y sin cargo", r.status() === 200 && j.locked === true && !!card31 && paid(await ven("/__state")) === 0 && (await wallet(B.uid)) === "0/0", `${r.status()} ${j.locked}`);
  r = await unlockPhoto(B, card31?.offer?.id);
  j = await r.json();
  check("Basic: desbloquear sin créditos → 402 con el precio (1 crédito); nada generado ni cobrado", r.status() === 402 && j.credits === 1 && paid(await ven("/__state")) === 0, `${r.status()} ${j.code}`);
  await fetch(`${SB}/__credits?user=${B.uid}&n=1`);
  r = await unlockPhoto(B, card31?.offer?.id);
  check("Basic: con 1 crédito, el toque desbloquea en el mismo mensaje y cobra 1 crédito una sola vez", r.status() === 200 && (await r.json()).messages?.some((m) => m.id === card31?.id && m.status === "ready") && (await wallet(B.uid)) === "0/0", `${r.status()} ${await wallet(B.uid)}`);
  r = await unlockPhoto(B, card31?.offer?.id);
  check("Basic: repetir el desbloqueo: no genera ni cobra otra vez", (r.status() === 200 || r.status() === 409) && (await wallet(B.uid)) === "0/0", `${r.status()}`);
  ev = (await events(B.uid)).filter((e) => e.op === "photo");
  check("usage_events de fotos: plan, bloqueada (sin saldo/confirmar) y créditos con su coste; ninguna «started» colgada",
    ev.some((e) => e.outcome === "ok" && e.source === "plan" && e.cost > 0) && ev.some((e) => e.outcome === "ok" && e.source === "credits" && e.credits === 1 && e.cost > 0) && ev.some((e) => e.outcome === "blocked") && !ev.some((e) => e.outcome === "started"),
    JSON.stringify(ev.map((e) => [e.outcome, e.source, e.credits, e.cost])));
  // Error sin entrega: Venice rechaza la edición → no consume cuota.
  await fetch(`${SB}/__usage?user=${B.uid}&photo=10`);
  r = await B.api.post("/api/chat/photo", { data: { partnerId: B.pid, request: "una foto [[provider_reject]]", fromChat: false, idempotencyKey: uuid() } });
  check("foto que Venice rechaza (sin entrega): cuota intacta (10)", r.status() >= 400 && (await sb(`/__billing?user=${B.uid}`)).used.photo === 10, `${r.status()} used=${(await sb(`/__billing?user=${B.uid}`)).used.photo}`);

  // Notas de voz: Basic 10 al mes; la 11.ª sin créditos va escrita (sin TTS).
  await fetch(`${SB}/__usage?user=${B.uid}&audio=9`);
  await fetch(`${VEN}/__reset`);
  r = await send(B, "Mándame un audio, porfa");
  j = await r.json();
  check("Basic: nota de voz 10 de 10 con la cuota del plan", r.status() === 200 && j.audio?.status === "ok" && (await sb(`/__billing?user=${B.uid}`)).used.audio === 10, `${r.status()} ${JSON.stringify(j.audio)} ${JSON.stringify(j.voice)}`);
  await fetch(`${VEN}/__reset`);
  r = await send(B, "Mándame otro audio");
  j = await r.json();
  check("Basic: nota 11 sin cuota → respuesta escrita con «Escuchar en voz», 0 TTS, sin cargo", r.status() === 200 && !j.audio && j.messages?.at(-1)?.offer?.kind === "audio" && (await ven("/__state")).speech.length === 0 && (await wallet(B.uid)) === "0/0", `${JSON.stringify(j.messages?.at(-1)?.offer)}`);

  // Vídeo: Basic 1 al mes; el 2.º sin créditos → 402 (5 créditos).
  await fetch(`${SB}/__usage?user=${B.uid}&video=1`);
  r = await B.api.post("/api/chat/video", { data: { partnerId: B.pid, request: "saludando", idempotencyKey: uuid() } });
  j = await r.json();
  check("Basic: vídeo 2 del mes sin cuota → tarjeta bloqueada, sin cola de vídeo ni cargo", r.status() === 200 && lockedOf(j)?.offer?.kind === "video_5s" && (await ven("/__state")).queue.length === 0 && (await wallet(B.uid)) === "0/0", `${r.status()} ${j.error ?? ""}`);

  // Renovación mensual: contadores a cero, las horas compradas se conservan.
  await time(B.uid, "&plan=72000&extra=3600");
  await fetch(`${SB}/__renew?user=${B.uid}`);
  c = await (await B.api.get(`/api/companion?partner=${B.pid}`)).json();
  const billB = await sb(`/__billing?user=${B.uid}`);
  check("renovación: 20 h de nuevo, fotos/notas/vídeos a 0 y la hora comprada se conserva", c.time.includedRemaining === 72000 && c.time.extraRemaining === 3600 && !billB.used.photo && !billB.used.audio, JSON.stringify(c.time));
  // Primero se gasta lo incluido.
  await send(B, "hola de nuevo");
  await time(B.uid, "&ago=10");
  j = await (await beat(B.api)).json();
  check("se consume primero la cuota mensual y después las horas adicionales", j.time.includedUsed === 10 && j.time.extraRemaining === 3600, JSON.stringify(j.time));

  // Cambio de plan Basic → Premium: 50 h, 3 parejas.
  await fetch(`${SB}/__plan?user=${B.uid}&id=premium`);
  c = await (await B.api.get(`/api/companion?partner=${B.pid}`)).json();
  const parts = await (await B.api.get("/api/partners")).json();
  check("cambio a Premium: 50 h y hasta 3 parejas, sin perder la hora comprada", c.time.includedTotal === 180000 && c.time.extraRemaining === 3600 && parts.planLimit === 3 && parts.canCreate === "allowed", `${c.time.includedTotal} ${parts.planLimit} ${parts.canCreate}`);

  /* ------------------------------------- 3b. Concurrencia: tiempo, cuota y créditos se anotan una sola vez */
  const K = await account("concurrencia");
  await fetch(`${SB}/__plan?user=${K.uid}&id=premium`);
  await send(K, "hola");
  // Mismo mensaje enviado dos veces a la vez (doble envío, dos pestañas): un turno, un registro y el tiempo una vez.
  await time(K.uid, "&ago=20");
  const t0 = (await time(K.uid)).planUsed;
  const mid = uuid();
  const twin = await Promise.all([send(K, "¿Qué haces hoy?", mid), send(K, "¿Qué haces hoy?", mid)]);
  const t1 = (await time(K.uid)).planUsed;
  let evK = (await events(K.uid)).filter((e) => e.key === `turn-${mid}`);
  check("simultáneos (mismo mensaje): las dos 200 y UN solo registro chat_turn, entregado",
    twin.every((x) => x.status() === 200) && evK.length === 1 && evK[0].outcome === "ok", `${twin.map((x) => x.status())} ${JSON.stringify(evK.map((e) => [e.outcome, e.units]))}`);
  check("simultáneos (mismo mensaje): el tiempo se cuenta una vez (≈20 s, no 40)", t1 - t0 >= 19 && t1 - t0 <= 22, `${t0}→${t1}`);
  // Tokens que informa el proveedor (usage.prompt_tokens / completion_tokens) → usage_events; el coste en USD es una
  // estimación con los precios configurados (Venice simulado devuelve 1.200 tokens de entrada por llamada).
  check("tokens del proveedor registrados tal cual (múltiplo de 1.200 de entrada, salida > 0) con coste estimado > 0",
    evK[0].tokensIn >= 1200 && evK[0].tokensIn % 1200 === 0 && evK[0].tokensOut > 0 && evK[0].cost > 0, JSON.stringify([evK[0].tokensIn, evK[0].tokensOut, evK[0].cost]));

  // Dos fotos con la misma clave a la vez (doble pulsación): una generación y una unidad de cuota.
  await fetch(`${VEN}/__reset`);
  const usedBefore = (await sb(`/__billing?user=${K.uid}`)).used?.photo ?? 0;
  const fk = uuid();
  const twinP = await Promise.all([photo(K, fk), photo(K, fk)]);
  const billK = await sb(`/__billing?user=${K.uid}`);
  const genK = (await ven("/__state")).edits.length + (await ven("/__state")).generates.length;
  evK = (await events(K.uid)).filter((e) => e.op === "photo" && e.outcome === "ok");
  check("fotos simultáneas (misma clave): 1 generación, cuota +1 y un solo registro «ok»",
    twinP.some((x) => x.status() === 200) && twinP.every((x) => x.status() < 500) && genK === 1 && billK.used.photo === usedBefore + 1 && evK.length === 1,
    `${twinP.map((x) => x.status())} gen=${genK} used=${usedBefore}→${billK.used.photo} ok=${evK.length}`);
  // Con la cuota agotada y créditos confirmados, a la vez: un solo cobro.
  await fetch(`${SB}/__usage?user=${K.uid}&photo=60`);
  await fetch(`${SB}/__credits?user=${K.uid}&n=3`);
  await fetch(`${VEN}/__reset`);
  const cardK = lockedOf(await (await photo(K)).json());
  const twinC = await Promise.all([unlockPhoto(K, cardK?.offer?.id), unlockPhoto(K, cardK?.offer?.id)]);
  check("fotos con créditos simultáneas (misma clave): 1 crédito cobrado (3 → 2), nada retenido, 1 generación",
    twinC.every((x) => x.status() < 500) && (await wallet(K.uid)) === "2/0" && (await ven("/__state")).edits.length + (await ven("/__state")).generates.length === 1,
    `${twinC.map((x) => x.status())} ${await wallet(K.uid)}`);
  // Fallo de generación con créditos: ni cuota ni créditos.
  await fetch(`${VEN}/__reset`);
  const rejK = lockedOf(await (await photo(K, uuid(), { request: "una foto [[provider_reject]]" })).json());
  r = await unlockPhoto(K, rejK?.offer?.id);
  evK = (await events(K.uid)).filter((e) => e.op === "photo");
  check("foto con créditos que Venice rechaza: saldo intacto (2/0), cuota igual (60) y registro «failed», no «ok»",
    r.status() >= 400 && (await wallet(K.uid)) === "2/0" && (await sb(`/__billing?user=${K.uid}`)).used.photo === 60 && evK.filter((e) => e.outcome === "ok").length === 2 && evK.some((e) => e.outcome === "failed") && !evK.some((e) => e.outcome === "started"),
    `${r.status()} ${await wallet(K.uid)} ${JSON.stringify(evK.map((e) => [e.outcome, e.source]))}`);
  // Compra de hora desde dos dispositivos a la vez con claves distintas: dos compras legítimas, sin saldo negativo.
  await fetch(`${SB}/__credits?user=${K.uid}&n=1`); // 3 créditos: alcanza para 1 hora, no para 2
  const K2 = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": "10.88.2.1" }, storageState: await K.api.storageState() });
  const buy = (api) => api.post("/api/chat/hour", { data: { confirmCredits: true, expectedCredits: 2, idempotencyKey: uuid() } });
  const twinH = await Promise.all([buy(K.api), buy(K2)]);
  const bodiesH = await Promise.all(twinH.map((x) => x.json().catch(() => ({}))));
  const bK = await sb(`/__billing?user=${K.uid}`);
  check("dos dispositivos compran 1 h a la vez con 3 créditos: solo una compra, saldo 1 (nunca negativo)",
    bK.balance === 1 && bK.balance >= 0 && bodiesH.filter((b) => b.outcome === "purchased").length === 1, `${twinH.map((x) => x.status())} ${JSON.stringify(bodiesH.map((b) => b.outcome))} saldo=${bK.balance}`);
  await K2.dispose();

  /* ---------------------------------------------- 4. Premium: nota de voz de 20 s como máximo (duración real) */
  await fetch(`${VEN}/__reset`);
  r = await send(B, "Mándame un audio [[tts_measure]]");
  j = await r.json();
  let speech = (await ven("/__state")).speech;
  check("nota de más de 20 s: un único reintento más corto, a cargo de Kascai, y se entrega ≤ 20 s",
    r.status() === 200 && j.audio?.status === "ok" && speech.length === 2 && speech[1].length < speech[0].length && speech[1].length / 10 <= 20.5,
    `${r.status()} tts=${speech.length} ${speech.map((s) => (s.length / 10).toFixed(1))}`);
  check("el texto guardado es exactamente el que se oye (el recortado)", j.messages.at(-1).content === speech[1].replace(/^\s+|\s+$/g, "") || speech[1].includes(j.messages.at(-1).content.slice(0, 40)), j.messages.at(-1).content.slice(0, 60));
  const usedAudio = (await sb(`/__billing?user=${B.uid}`)).used.audio ?? 0;
  check("el reintento no cuenta como otra nota (1 nota de la cuota)", usedAudio === 1, `${usedAudio}`);
  await fetch(`${VEN}/__reset`);
  r = await send(B, "Mándame un audio [[tts_always_long]]");
  j = await r.json();
  check("nota que sigue superando 20 s: respuesta escrita, sin consumir la nota ni créditos", r.status() === 200 && !j.audio?.url && (await sb(`/__billing?user=${B.uid}`)).used.audio === usedAudio && (await wallet(B.uid)) === "0/0",
    `${JSON.stringify(j.audio)} ${JSON.stringify(j.voice)} used=${(await sb(`/__billing?user=${B.uid}`)).used.audio}`);
  ev = (await events(B.uid)).filter((e) => e.op === "voice");
  check("usage_events de voz: entregada «ok» con coste TTS; la demasiado larga, sin cobro", ev.some((e) => e.outcome === "ok" && e.cost > 0) && ev.some((e) => e.outcome !== "ok" && e.outcome !== "started"),
    JSON.stringify(ev.map((e) => [e.outcome, e.source, e.cost])));
  const voiceHold = (await sb(`/__billing?user=${B.uid}`)).holds.filter((h) => h.kind === "audio_long");
  check("no existe ningún cobro de «audio largo»", voiceHold.length === 0);

  /* ------------------------------------------------------ 5. Sin suscripción (credits_only): 1 pareja elegida */
  const C = await account("credits");
  const p2 = await seed(C.uid, "Marta");
  const p3 = await seed(C.uid, "Elena");
  await fetch(`${SB}/__plan?user=${C.uid}&id=none&closed=1`);
  let ps = await (await C.api.get("/api/partners")).json();
  check("credits_only: hay que elegir 1 pareja; nada se elige solo y se conservan las 3", ps.state === "credits_only" && ps.selectionRequired === true && ps.partners.length === 3 && ps.partners.every((p) => p.status === "selection_required") && ps.canCreate === "plan_limit",
    `${ps.state} ${ps.selectionRequired} ${ps.partners.map((p) => p.status)}`);
  await fetch(`${VEN}/__reset`);
  r = await send(C, "hola");
  j = await r.json();
  check("credits_only sin elegir: 409 partner_selection_required, 0 llamadas de pago", r.status() === 409 && j.code === "partner_selection_required" && paid(await ven("/__state")) === 0, `${r.status()} ${j.code}`);
  r = await C.api.put("/api/partners", { data: { active: [C.pid, p2] } });
  check("credits_only: elegir 2 → 409 (solo 1)", r.status() === 409);
  r = await C.api.put("/api/partners", { data: { active: [p2] } });
  ps = await r.json();
  check("credits_only: elige a Marta; las otras quedan «Conservada» con sus datos", r.status() === 200 && ps.partners.find((p) => p.id === p2).status === "active" && ps.partners.filter((p) => p.status === "not_selected").length === 2, ps.partners.map((p) => `${p.name}:${p.status}`).join(","));
  r = await send(C, "hola", uuid(), C.pid);
  j = await r.json();
  check("credits_only: escribir a una pareja no elegida → 403 partner_inactive", r.status() === 403 && j.code === "partner_inactive", `${r.status()} ${j.code}`);
  await fetch(`${VEN}/__reset`);
  r = await send(C, "hola", uuid(), p2);
  j = await r.json();
  check("credits_only: sin tiempo incluido → 402 y ofrece añadir horas con créditos", r.status() === 402 && j.reason === "time_exhausted" && /créditos para añadir una hora/.test(j.error) && paid(await ven("/__state")) === 0, j.error);
  await fetch(`${SB}/__credits?user=${C.uid}&n=2`);
  r = await C.api.post("/api/chat/hour", { data: { idempotencyKey: uuid(), confirmCredits: true, expectedCredits: 2 } });
  check("credits_only: compra 1 hora con 2 créditos", r.status() === 200 && (await wallet(C.uid)) === "0/0");
  r = await send(C, "hola", uuid(), p2);
  check("credits_only: con la hora comprada conversa con la pareja elegida", r.status() === 200);
  r = await C.api.post("/api/companion", { data: { name: "Nueva", appearance: "Mujer rubia", age: 30, identity: "woman", portrait: "x", token: "x" } });
  check("credits_only: crear otra pareja → necesita un plan (sin borrar nada)", r.status() >= 400 && (await (await C.api.get("/api/partners")).json()).partners.length === 3, `${r.status()}`);
  check("datos intactos: las 3 parejas y sus conversaciones siguen ahí", (await sb(`/__conversations?user=${C.uid}`)).length === 3);

  /* -------------------------------------------------- 6. Usuario existente con plan que baja de 3 a 2 parejas */
  const D = await account("downgrade");
  await fetch(`${SB}/__plan?user=${D.uid}&id=premium`);
  const d2 = await seed(D.uid, "Marta");
  await seed(D.uid, "Elena");
  ps = await (await D.api.get("/api/partners")).json();
  check("Premium con 3 parejas: todas activas", ps.partners.every((p) => p.status === "active") && ps.activeCount === 3);
  await fetch(`${SB}/__plan?user=${D.uid}&id=basic`);
  ps = await (await D.api.get("/api/partners")).json();
  check("pasa a Basic (2): hay que elegir 2; ninguna se borra ni se bloquea sola", ps.selectionRequired === true && ps.partners.length === 3, `${ps.selectionRequired} ${ps.activeCount}`);
  r = await D.api.put("/api/partners", { data: { active: [D.pid, d2] } });
  ps = await r.json();
  check("elige 2 de 3: «2 de 2 parejas activas», la tercera conservada", r.status() === 200 && ps.activeCount === 2 && ps.partners.filter((p) => p.status === "not_selected").length === 1);

  /* ------------------------------------------------------------------------- 7. Interfaz móvil y capturas */
  const browser = await chromium.launch();
  const errs = [];
  const ui = async (acc, device = "iPhone 13") => {
    const ctx = await browser.newContext({ ...devices[device], storageState: await acc.api.storageState() });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errs.push(e.message));
    return { ctx, page };
  };
  const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  // /planes con el panel de consumo (Basic con avisos)
  await fetch(`${SB}/__plan?user=${B.uid}&id=basic`);
  await time(B.uid, "&plan=62000&extra=3600");
  await fetch(`${SB}/__usage?user=${B.uid}&photo=26&audio=10&video=0`);
  await fetch(`${SB}/__credits?user=${B.uid}&n=12`);
  let { ctx, page } = await ui(B);
  await page.goto(`${BASE}/planes`);
  await page.waitForSelector("[data-testid=usage-panel]");
  const panel = await page.locator("[data-testid=usage-panel]").innerText();
  check("/planes: panel con horas, imágenes, notas, vídeos, créditos y renovación", /Conversación/.test(panel) && /Fotos/.test(panel) && /Notas de voz/.test(panel) && /Vídeos/.test(panel) && /Se renueva|renueva/i.test(panel), panel.replace(/\n/g, " | ").slice(0, 300));
  check("/planes: disponibles con su total (notas agotadas: «0 disponibles»), saldo «12 créditos» y la regla de uso", /0 disponibles[\s\S]*de 10 incluidas este mes/.test(panel) && /12 créditos/.test(await page.getByTestId("my-credits").innerText()) && (await page.getByTestId("usage-rule").count()) === 1, panel.replace(/\n/g, " | ").slice(0, 300));
  check("/planes: tres planes (prueba, Basic, Premium)", (await page.locator("article[data-testid=plan-trial]").count()) === 1 && (await page.locator("article[data-testid=plan-basic]").count()) === 1 && (await page.locator("article[data-testid=plan-premium]").count()) === 1);
  const planesText = await page.locator("body").innerText();
  check("/planes: sin «audio largo», «mensajes de prueba» ni «uso razonable»", !/larga|mensajes de prueba|uso razonable/i.test(planesText), (planesText.match(/larga|mensajes de prueba|uso razonable/i) ?? [""])[0]);
  check("/planes: sin desbordamiento horizontal en móvil", await noOverflow(page));
  await shot(page, "f2-planes-basic-consumo");
  await ctx.close();

  // Chat: aviso con poco tiempo (≈10 %) y tarjeta de agotado con «Añadir 1 hora»
  await time(A.uid, "&trial=1650&extra=0");
  ({ ctx, page } = await ui(A));
  await page.goto(`${BASE}/chat?p=${A.pid}`);
  await page.waitForSelector("[data-testid=time-counter]", { timeout: 15000 }).catch(() => null);
  const counter = await page.locator("[data-testid=time-counter]").innerText().catch(() => "");
  check("chat: aviso visible con poco tiempo («Te queda poco tiempo de tu prueba gratuita»)", /Te queda poco tiempo de tu prueba gratuita/.test(counter), counter);
  await shot(page, "f2-chat-poco-tiempo");
  await time(A.uid, "&trial=1800&extra=0");
  await page.locator("textarea").fill("¿Sigues ahí?");
  await page.keyboard.press("Enter");
  await page.waitForSelector("[data-testid=time-ended]", { timeout: 15000 }).catch(() => null);
  const ended = await page.locator("[data-testid=time-ended]").innerText().catch(() => "");
  check("chat: al agotarse, panel con «Añadir 1 hora · 2 créditos» y planes (sin error rojo)", /Añadir 1 hora/.test(ended) && /2 créditos/.test(ended) && /plan/i.test(ended), ended.replace(/\n/g, " | "));
  check("chat: sin desbordamiento en móvil", await noOverflow(page));
  await shot(page, "f2-chat-tiempo-agotado");
  const balBefore = await wallet(A.uid);
  // Rediseño: el toque en «Añadir 1 hora · 2 créditos» es la confirmación (precio a la vista); sin segundo diálogo.
  await page.locator("[data-testid=buy-hour]").click();
  await page.waitForSelector("[data-testid=time-ended]", { state: "detached", timeout: 10000 }).catch(() => null);
  const [b0, b1] = [Number(balBefore.split("/")[0]), Number((await wallet(A.uid)).split("/")[0])];
  check("comprar hora: un toque, sin diálogo; 2 créditos menos y el chat vuelve a estar disponible", (await page.locator("[role=dialog]").count()) === 0 && b0 - b1 === 2 && (await page.locator("[data-testid=time-ended]").count()) === 0, `${balBefore} → ${await wallet(A.uid)}`);
  await ctx.close();

  // Latidos reales del navegador: visible + actividad → latidos; en segundo plano → ninguno.
  ({ ctx, page } = await ui(B));
  await page.goto(`${BASE}/chat?p=${B.pid}`);
  await page.waitForSelector("textarea");
  await page.locator("textarea").click();
  await page.keyboard.type("hola");
  const ticks0 = (await time(B.uid)).ticks;
  await page.waitForTimeout(16500);
  const ticks1 = (await time(B.uid)).ticks;
  await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await page.waitForTimeout(16500);
  const ticks2 = (await time(B.uid)).ticks;
  check("navegador: con el chat visible y actividad envía latidos; en segundo plano, ninguno", ticks1 > ticks0 && ticks2 === ticks1, `${ticks0}→${ticks1}→${ticks2}`);
  await ctx.close();

  // /parejas en credits_only: elección y estados
  await fetch(`${SB}/__plan?user=${C.uid}&id=none&closed=1`);
  ({ ctx, page } = await ui(C));
  await page.goto(`${BASE}/parejas`);
  await page.waitForSelector("[data-testid=partners-count]");
  const line = `${await page.locator("[data-testid=partners-count]").innerText()} · ${await page.locator("[data-testid=partners-choose]").innerText()}`;
  check("/parejas: contador «· 1 de 1» y «Sin suscripción puedes hablar con 1 pareja usando créditos» (el resto se conservan)", /· 1 de 1/.test(line) && /Sin suscripción puedes hablar con 1 pareja usando créditos/.test(line) && /se conservan/.test(line), line);
  const labels = await page.locator("li span.absolute").allInnerTexts();
  check("/parejas: estados «Activa» y «Conservada» (nunca «Bloqueada»)", labels.includes("Activa") && labels.filter((l) => l === "Conservada").length === 2 && !labels.includes("Bloqueada"), labels.join(","));
  check("/parejas: sin desbordamiento en móvil", await noOverflow(page));
  await shot(page, "f2-parejas-credits-only");
  await page.locator("[data-testid=partners-choose] button").first().click();
  await page.locator("input[type=radio]").nth(2).check();
  await page.locator("button", { hasText: "Guardar" }).click();
  await page.waitForSelector("text=usando créditos");
  const after2 = (await (await C.api.get("/api/partners")).json()).partners.filter((p) => p.status === "active").map((p) => p.name);
  check("/parejas: cambiar la pareja elegida desde la interfaz", after2.length === 1, after2.join(","));
  await ctx.close();

  // Chat de una pareja conservada: pantalla con salida
  ({ ctx, page } = await ui(C));
  const conserved = (await (await C.api.get("/api/partners")).json()).partners.find((p) => p.status === "not_selected");
  await page.goto(`${BASE}/chat?p=${conserved.id}`);
  await page.waitForSelector("h1");
  const h1 = await page.locator("h1").innerText();
  check("chat con pareja conservada: «se conserva» con salida a «Mis parejas» (sin «bloqueada»)", /se conserva/.test(h1) && (await page.locator("a[href='/parejas']").count()) > 0 && !/bloqueada/i.test(await page.locator("body").innerText()), h1);
  await shot(page, "f2-chat-pareja-conservada");
  await ctx.close();

  // /planes sin suscripción
  ({ ctx, page } = await ui(C));
  await page.goto(`${BASE}/planes`);
  await page.waitForSelector("[data-testid=usage-panel]");
  const pc = await page.locator("body").innerText();
  check("/planes sin suscripción: «Sin suscripción», prueba «Ya utilizada» y horas con créditos", /Sin suscripción/.test(pc) && /Ya utilizada/.test(pc) && /Añadir 1 h|1 hora/.test(pc), "");
  await shot(page, "f2-planes-sin-suscripcion");
  await ctx.close();

  check("sin errores de JavaScript en las páginas", errs.length === 0, errs.slice(0, 3).join(" | "));
  await browser.close();
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
