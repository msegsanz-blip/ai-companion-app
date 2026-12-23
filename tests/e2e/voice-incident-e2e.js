// E2E (SIMULADO) del incidente de voz f93c8ebd (Premium, iPhone): peticiones escritas de voz («Voz», «Quiero oír tu
// voz»), notas de voz entrantes, negación de la capacidad por el modelo, fallos del TTS y de la transcripción,
// reintentos sin duplicados ni cargos y la vista móvil (390 y 320 px). Sin coste: Supabase y Venice simulados.
// Uso: VOICE_SAMPLE=<mp3> node tests/e2e/voice-incident-e2e.js [shotsDir] [app] [supabase-fake] [venice-fake]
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
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.78.0.${label}` } });
  const email = `voice-inc-${label}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  // Como Sandy: identidad no binaria y voz «nb-cercano».
  const character = { name: "Sandy", appearance: "Persona de pelo corto castaño y ojos grises", age: 29, identity: "nonbinary" };
  const gen = await (await api.post("/api/companion/portrait", { data: character })).json();
  const cj = await (await api.post("/api/companion", { data: { ...character, portrait: gen.image, token: gen.token, voiceId: "nb-cercano" } })).json();
  // Premium activo con 30 notas de voz incluidas (sin créditos).
  await fetch(`${SB}/__plan?user=${uid}&id=premium`);
  await fetch(`${SB}/__voice?user=${uid}&plan=30`);
  return { api, uid, email, pid: cj.partnerId };
}

(async () => {
  const A = await account(1);
  const send = (content, id = crypto.randomUUID()) => A.api.post("/api/chat", { data: { partnerId: A.pid, message: { id, content } } });
  const bill = () => sb(`/__billing?user=${A.uid}`);
  const stored = async () => (await (await A.api.get("/api/companion")).json()).state.messages;
  const audio = (tag = "") => `data:audio/mpeg;base64,${Buffer.concat([require("fs").readFileSync(MP3), Buffer.from(tag)]).toString("base64")}`;

  // 1. Peticiones escritas de voz: activan la nota de voz con la cuota de Premium (sin créditos).
  for (const [i, msg] of ["Voz", "Quiero oír tu voz", "quiero escucharte", "Háblame 🥺", "Quiero oir tu voz"].entries()) {
    await fetch(`${VEN}/__reset`);
    const before = await bill();
    const r = await send(msg);
    const j = await r.json();
    const after = await bill();
    const h = after.holds.filter((x) => x.kind?.startsWith("audio")).at(-1);
    const sv = await ven("/__state");
    const voiced = await fetch(`${BASE}${j.messages.at(-1).audioUrl}`, { headers: { cookie: (await A.api.storageState()).cookies.map((c) => `${c.name}=${c.value}`).join("; ") } });
    const bytes = voiced.ok ? (await voiced.arrayBuffer()).byteLength : 0;
    check(`1.${i + 1} «${msg}»: nota de voz REAL con la cuota Premium (regla hablada al modelo, 1 TTS con su texto, audio descargable, reserva del plan cobrada, 0 créditos)`,
      r.status() === 200 && j.audio?.status === "ok" && !!j.messages.at(-1).audioUrl && sv.speech.length === 1 && sv.chat.at(-1)?.spokenRule === true
        && sv.speech[0] === j.messages.at(-1).content && voiced.ok && bytes > 1000
        && h?.source === "plan" && h?.status === "captured" && after.audioPlan === before.audioPlan - 1 && after.balance === before.balance,
      `${r.status()} audio=${j.audio?.status} bytes=${bytes} plan ${before.audioPlan}→${after.audioPlan} ${h?.source}/${h?.status}`);
  }
  const st1 = await ven("/__state");
  check("1.b el prompt de sistema declara la capacidad de voz", st1.chat.length >= 1 && st1.chat.every((c) => c.voiceRule === true), JSON.stringify(st1.chat.map((c) => c.voiceRule)));

  // 2. Peticiones que NO son de voz: respuesta escrita, 0 TTS.
  for (const msg of ["No me mandes audios, escríbeme", "¿Qué voz tiene tu hermana en el coro?"]) {
    await fetch(`${VEN}/__reset`);
    const r = await send(msg);
    const j = await r.json();
    check(`2. «${msg}»: respuesta escrita, 0 TTS`, r.status() === 200 && !j.audio && (await ven("/__state")).speech.length === 0, `${r.status()} ${j.audio?.status}`);
  }

  // 3. El modelo niega tener voz (como en el incidente): un reintento corrige; nunca llega «no puedo enviar notas de voz».
  await fetch(`${VEN}/__reset`);
  let r = await send("Hola, ¿qué tal? [[deny_voice]]");
  let j = await r.json();
  let vs = await ven("/__state");
  check("3.1 negación de voz: 1 reintento y la respuesta final no niega la capacidad",
    r.status() === 200 && vs.chat.length === 2 && !/no puedo enviar|solo dispongo|mensajes escritos/i.test(j.messages.at(-1).content) && /te echaba de menos/.test(j.messages.at(-1).content),
    `${vs.chat.length} «${j.messages.at(-1).content}»`);
  await fetch(`${VEN}/__reset`);
  r = await send("Quiero oír tu voz [[deny_voice_twice]]");
  j = await r.json();
  vs = await ven("/__state");
  check("3.2 negación persistente cuyo resto no se sostiene solo («Pero aquí estoy contigo»): respuesta breve completa, hablada (2 llamadas, 1 TTS)",
    r.status() === 200 && vs.chat.length === 2 && j.audio?.status === "ok" && vs.speech.length === 1 && vs.speech[0] === "Aquí me tienes, cariño. Me encanta que quieras escucharme.",
    `${vs.chat.length} audio=${j.audio?.status} tts=${vs.speech.length} «${vs.speech[0] ?? j.messages?.at(-1)?.content}»`);
  await fetch(`${VEN}/__reset`);
  r = await send("¿Qué haces? [[deny_voice_trim]]");
  j = await r.json();
  vs = await ven("/__state");
  check("3.3 negación persistente con resto coherente: se quita solo esa frase completa (texto, 0 TTS)",
    r.status() === 200 && vs.chat.length === 2 && !j.audio && j.messages.at(-1).content === "Hola, mi vida. ¿Qué tal te ha ido hoy en el trabajo?",
    `«${j.messages?.at(-1)?.content}»`);

  // 4. Nota de voz entrante (7 s de iPhone): transcripción + respuesta hablada con la cuota del plan.
  await fetch(`${VEN}/__reset`);
  let before = await bill();
  r = await A.api.post("/api/chat", { data: { partnerId: A.pid, message: { id: crypto.randomUUID(), audio: audio() } } });
  j = await r.json();
  let after = await bill();
  vs = await ven("/__state");
  check("4. nota de voz entrante: 1 transcripción, 1 TTS, respuesta con audio y 1 nota del plan (0 créditos)",
    r.status() === 200 && vs.transcriptions === 1 && vs.speech.length === 1 && j.audio?.status === "ok" && j.messages[0].kind === "audio" && after.audioPlan === before.audioPlan - 1 && after.balance === before.balance,
    `${r.status()} asr=${vs.transcriptions} tts=${vs.speech.length} chat ${before.turnsOk}→${after.turnsOk}`);

  // 5. Falla la transcripción: error controlado, no se guarda nada, el mensaje no cuenta, sin TTS ni reserva.
  await fetch(`${VEN}/__reset`);
  before = await bill();
  const nBefore = (await stored()).length;
  const idAsr = crypto.randomUUID();
  r = await A.api.post("/api/chat", { data: { partnerId: A.pid, message: { id: idAsr, audio: audio("ASRFAIL") } } });
  j = await r.json().catch(() => ({}));
  after = await bill();
  check("5. transcripción caída: error sin detalles internos, nada guardado, el mensaje no cuenta, 0 TTS y 0 reservas nuevas",
    r.status() >= 500 && typeof j.error === "string" && !/venice|whisper|stack|500/i.test(j.error) && (await stored()).length === nBefore
      && after.turnsOk === before.turnsOk && (await ven("/__state")).speech.length === 0 && after.holds.length === before.holds.length,
    `${r.status()} «${j.error}» stored=${nBefore}→${(await stored()).length} chat ${before.turnsOk}/${before.turnsNotOk}→${after.turnsOk}/${after.turnsNotOk} holds ${before.holds.length}→${after.holds.length}`);

  // 6. El TTS rechaza el texto (content_policy, como f93c8ebd): respuesta escrita + aviso breve con código; nota liberada.
  for (const [marker, code] of [["[[tts_prohibited]]", "content_policy"], ["[[tts_500]]", "model_unavailable"]]) {
    await fetch(`${VEN}/__reset`);
    before = await bill();
    const id = crypto.randomUUID();
    r = await send(`Quiero oír tu voz ${marker}`, id);
    j = await r.json();
    after = await bill();
    const h = after.holds.find((x) => x.key === `voice-${id}`);
    const [, written, notice] = j.messages ?? [];
    check(`6. TTS ${marker} (${code === "content_policy" ? "rechazo de contenido" : "fallo técnico"}): 1 sola llamada TTS, respuesta escrita (sin audio) + aviso breve propio con código de soporte`,
      r.status() === 200 && !j.audio && j.messages.length === 3 && (await ven("/__state")).speech.length === 1
        && written.role === "assistant" && written.status !== "failed" && !written.audioUrl && /TTSPROHIBITED|TTS500/.test(written.content)
        && notice.status === "failed" && notice.notice?.layer === "tts" && /^[0-9a-f]{8}$/.test(notice.notice?.ref ?? "") && notice.content.length <= 110
        && notice.content === (code === "content_policy" ? "El servicio de voz no admitió esta respuesta. Sandy te responde por escrito; la nota no se ha cobrado." : "La nota de voz de Sandy falló por un error temporal. Te responde por escrito; no se ha cobrado.")
        && notice.notice?.code === code,
      `${j.messages?.length} «${notice?.content}» ${JSON.stringify(notice?.notice)}`);
    check(`   ${marker}: nota del plan devuelta (reserva liberada), 0 créditos; la respuesta escrita entregada cuenta como un turno (0025)`,
      h?.status === "released" && after.audioPlan === before.audioPlan && after.balance === before.balance && after.reserved === before.reserved
        && after.turnsOk === before.turnsOk + 1,
      `${h?.status} plan ${before.audioPlan}→${after.audioPlan} turnos ${before.turnsOk}→${after.turnsOk}`);
    // 7. Reintento con el MISMO id (red de móvil que reenvía): devuelve lo guardado, sin llamadas de pago ni duplicados.
    await fetch(`${VEN}/__reset`);
    const n = (await stored()).length;
    const b2 = await bill();
    const r2 = await send(`Quiero oír tu voz ${marker}`, id);
    const j2 = await r2.json();
    const a2 = await bill();
    check(`7. reintento ${marker}: replay con respuesta y aviso, 0 llamadas de pago, 0 mensajes nuevos, sin cargos`,
      r2.status() === 200 && j2.replay === true && paid(await ven("/__state")) === 0 && (await stored()).length === n
        && j2.messages.map((m) => m.id).join() === j.messages.map((m) => m.id).join() && JSON.stringify(a2.holds) === JSON.stringify(b2.holds)
        && a2.turnsOk === b2.turnsOk && a2.audioPlan === b2.audioPlan && a2.balance === b2.balance,
      `${r2.status()} replay=${j2.replay} ids=${j2.messages?.length}`);
  }
  // Historial del modelo: el aviso de la app no entra; la respuesta escrita sí.
  await fetch(`${VEN}/__reset`);
  await send("¿Sigues ahí?");
  const sys = (await ven("/__state")).chat.at(-1);
  check("8. el aviso no entra en el historial del modelo", !!sys && !/no admitió esta respuesta|falló por un error temporal/.test(JSON.stringify(sys)));

  // 8b. Fallo técnico con una respuesta larga: la respuesta escrita es el texto completo del modelo, no el recorte hablado.
  await fetch(`${VEN}/__reset`);
  r = await send("Quiero oír tu voz [[long_tts_fail]]");
  j = await r.json();
  vs = await ven("/__state");
  check("8b. la respuesta escrita de respaldo es el texto completo (no el recorte para el TTS) y acaba en frase completa",
    r.status() === 200 && !j.audio && vs.speech.length === 1 && j.messages.at(-2).content.length > vs.speech[0].length && /frase número 40 de una respuesta larga\.$/.test(j.messages.at(-2).content),
    `escrita=${j.messages?.at(-2)?.content.length} tts=${vs.speech[0]?.length}`);

  // 9. Doble envío simultáneo del mismo «Voz» (doble toque en iPhone): 1 TTS, 1 reserva, sin duplicados.
  await fetch(`${VEN}/__reset`);
  before = await bill();
  const idD = crypto.randomUUID();
  const pair = await Promise.all([send("Voz", idD), send("Voz", idD)]);
  const pj = await Promise.all(pair.map((x) => x.json()));
  after = await bill();
  const holdsD = after.holds.filter((x) => x.key === `voice-${idD}`);
  const msgs = await stored();
  check("9. doble envío simultáneo: 1 TTS, 1 reserva cobrada, 1 nota del plan, mensaje guardado una vez",
    pair.every((x) => x.status() === 200) && (await ven("/__state")).speech.length === 1 && holdsD.length === 1 && holdsD[0].status === "captured"
      && after.audioPlan === before.audioPlan - 1 && msgs.filter((m) => m.id === idD).length === 1,
    `${pair.map((x) => x.status())} tts=${(await ven("/__state")).speech.length} holds=${holdsD.map((h) => h.status)} replay=${pj.map((x) => x.replay)}`);

  // 9b. Cuenta sin Premium que paga la voz con créditos (autorización activada): el rechazo de contenido no cobra créditos
  // y el mensaje no cuenta en la prueba; la siguiente nota que sí se genera cobra 1 crédito una sola vez.
  const B = await account(2);
  await fetch(`${SB}/__plan?user=${B.uid}&id=none`);
  // 0025: sin suscripción (antes Premium) = credits_only, sin tiempo incluido; tiene 1 hora comprada para conversar.
  await fetch(`${SB}/__time?user=${B.uid}&extra=3600`);
  await fetch(`${SB}/__voice?user=${B.uid}&plan=0`);
  await fetch(`${SB}/__credits?user=${B.uid}&n=3`);
  const billB = () => sb(`/__billing?user=${B.uid}`);
  const sendB = (content, id = crypto.randomUUID()) => B.api.post("/api/chat", { data: { partnerId: B.pid, message: { id, content } } });
  await fetch(`${VEN}/__reset`);
  let bB = await billB();
  const idB = crypto.randomUUID();
  r = await sendB("Quiero oír tu voz [[tts_prohibited]]", idB);
  j = await r.json();
  let aB = await billB();
  // Rediseño (0030): sin notas incluidas no se reserva nada al responder; la nota solo se genera si se pulsa
  // «Escuchar en voz» (/api/chat/voice/listen) y, si el TTS la rechaza, se libera la reserva y no se cobra.
  const offerB = j.messages?.at(-1)?.offer;
  check("9b. créditos sin notas incluidas: audio bloqueado (tarjeta «audio», sin texto en el navegador), sin reservar ni cobrar nada",
    r.status() === 200 && !j.audio && offerB?.kind === "audio" && j.messages.at(-1).status === "locked" && j.messages.at(-1).content === "" && !aB.holds.some((x) => x.key === `voice-${idB}`) && aB.balance === bB.balance && aB.reserved === 0 && aB.turnsOk === bB.turnsOk + 1,
    `${JSON.stringify(offerB)} saldo ${bB.balance}/${bB.reserved}→${aB.balance}/${aB.reserved}`);
  const listenB = (offerId) => B.api.post("/api/chat/voice/listen", { data: { partnerId: B.pid, offerId, expectedCredits: 1 } });
  let lr = await listenB(offerB?.id);
  let a1B = await billB();
  const hB = a1B.holds.filter((x) => x.kind?.startsWith("audio")).at(-1);
  check("   «Escuchar en voz» con el TTS rechazando el contenido: error sin cobro, reserva liberada y la oferta se puede reintentar",
    lr.status() >= 400 && lr.status() !== 402 && hB?.status === "released" && a1B.balance === bB.balance && a1B.reserved === 0,
    `${lr.status()} ${hB?.status} ${a1B.balance}/${a1B.reserved}`);
  const lockedB = (await (await B.api.get(`/api/companion?partner=${B.pid}`)).json()).state?.messages?.find((m) => m.id === j.messages.at(-1).id);
  check("   tras el fallo, la tarjeta sigue BLOQUEADA (no se sustituye por una respuesta escrita) y sin texto en el navegador",
    lockedB?.status === "locked" && lockedB.content === "" && lockedB.offer?.status === "open" && !lockedB.audioUrl, JSON.stringify(lockedB));
  await fetch(`${VEN}/__reset`);
  const r2B = await sendB("Quiero oír tu voz [[tts_prohibited]]", idB);
  const a2B = await billB();
  check("   reintento del mismo mensaje: replay, 0 llamadas de pago, saldo y reservas iguales",
    (await r2B.json()).replay === true && paid(await ven("/__state")) === 0 && a2B.balance === a1B.balance && JSON.stringify(a2B.holds) === JSON.stringify(a1B.holds));
  await fetch(`${VEN}/__reset`);
  bB = await billB();
  r = await sendB("Quiero oír tu voz");
  j = await r.json();
  lr = await listenB(j.messages?.at(-1)?.offer?.id);
  const lj = await lr.json().catch(() => ({}));
  aB = await billB();
  check("   después, «Escuchar en voz» sí genera la nota en el mismo mensaje y cobra 1 crédito (3 → 2)",
    r.status() === 200 && lr.status() === 200 && lj.audio?.status === "ok" && lj.audio?.messageId === j.messages.at(-1).id && (await ven("/__state")).speech.length === 1 && aB.balance === bB.balance - 1 && aB.reserved === 0,
    `${lr.status()} ${bB.balance}→${aB.balance}/${aB.reserved}`);
  const unlocked = lj.messages?.[0];
  check("   desbloqueado: el MISMO mensaje pasa a «ready» con su texto y su audio (sin respuesta nueva)",
    unlocked?.id === j.messages.at(-1).id && unlocked.status === "ready" && unlocked.content.length > 0 && !!unlocked.audioUrl && !unlocked.offer, JSON.stringify(unlocked));
  const reloadedB = (await (await B.api.get(`/api/companion?partner=${B.pid}`)).json()).state?.messages?.find((m) => m.id === unlocked?.id);
  check("   recargado (otro dispositivo): mensaje entregado con su texto, sin tarjeta", reloadedB?.status === "ready" && reloadedB.content === unlocked?.content && !reloadedB.offer, JSON.stringify(reloadedB));
  await fetch(`${VEN}/__reset`);
  const again = await listenB(j.messages.at(-1).offer.id);
  const aj = await again.json().catch(() => ({}));
  const a3B = await billB();
  check("   segundo toque (doble toque u otro dispositivo): el mismo audio, 0 TTS y ningún cobro más",
    again.status() === 200 && aj.replay === true && aj.audio?.url === unlocked?.audioUrl && (await ven("/__state")).speech.length === 0 && a3B.balance === aB.balance && a3B.reserved === 0,
    `${again.status()} ${aj.replay} ${a3B.balance}`);

  // 10. Móvil (iPhone 390 px y 320 px): «Quiero oír tu voz» → reproductor; fallo del TTS → texto + aviso breve, sin desbordes.
  const browser = await chromium.launch();
  for (const [label, dev] of [["390", devices["iPhone 13"]], ["320", { ...devices["iPhone SE"], viewport: { width: 320, height: 640 } }]]) {
    const ctx = await browser.newContext({ ...dev, baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN } });
    await ctx.addCookies((await A.api.storageState()).cookies);
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(e.message));
    await page.goto(`/chat?p=${A.pid}`);
    await page.getByLabel("Mensaje para Sandy").waitFor();
    await page.waitForTimeout(1500);
    await fetch(`${VEN}/__reset`);
    const players = await page.locator('[aria-label^="Reproducir audio de Sandy"], [aria-label^="Pausar audio de Sandy"]').count();
    await page.getByLabel("Mensaje para Sandy").fill("Quiero oír tu voz");
    await page.getByRole("button", { name: "Enviar" }).click();
    await page.waitForFunction((n) => document.querySelectorAll('[aria-label^="Reproducir audio de Sandy"], [aria-label^="Pausar audio de Sandy"]').length > n, players, { timeout: 20000 }).catch(() => {});
    check(`10.${label} iPhone ${label}px: «Quiero oír tu voz» muestra un reproductor nuevo (1 TTS)`,
      (await page.locator('[aria-label^="Reproducir audio de Sandy"], [aria-label^="Pausar audio de Sandy"]').count()) === players + 1 && (await ven("/__state")).speech.length === 1,
      `${players}→${await page.locator('[aria-label^="Reproducir audio de Sandy"], [aria-label^="Pausar audio de Sandy"]').count()} tts=${(await ven("/__state")).speech.length}`);
    await fetch(`${VEN}/__reset`);
    const nNotices = await page.getByText("El servicio de voz no admitió esta respuesta").count();
    await page.getByLabel("Mensaje para Sandy").fill("Quiero oír tu voz [[tts_prohibited]]");
    await page.getByRole("button", { name: "Enviar" }).click();
    await page.waitForFunction((n) => [...document.querySelectorAll("p, div, span")].filter((e) => e.childElementCount === 0 && e.textContent.includes("El servicio de voz no admitió esta respuesta")).length > n, nNotices, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(800);
    const notice = page.getByText("El servicio de voz no admitió esta respuesta").last();
    const box = await notice.boundingBox().catch(() => null);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    const visibleCode = await page.getByText(/Código de soporte/).last().isVisible().catch(() => false);
    check(`10.${label} fallo del TTS: respuesta escrita visible + aviso breve con código, sin desbordamiento horizontal ni errores`,
      (await ven("/__state")).speech.length === 1 && (await page.getByText("El servicio de voz no admitió esta respuesta").count()) === nNotices + 1
        && (await notice.isVisible().catch(() => false)) && (await page.getByText("TTSPROHIBITED").last().isVisible().catch(() => false)) && visibleCode
        && !overflow && box && box.x >= 0 && box.x + box.width <= (dev.viewport.width + 1) && errs.length === 0 && !(await page.getByText("content_policy").count()),
      `overflow=${overflow} box=${box && Math.round(box.x + box.width)} errs=${errs.join("|")}`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/voice-incident-${label}.png` });
    await page.reload();
    await page.getByLabel("Mensaje para Sandy").waitFor();
    await page.waitForTimeout(1500);
    check(`10.${label} tras recargar: la respuesta escrita y el aviso siguen (guardados), sin nueva llamada TTS`,
      (await page.getByText("El servicio de voz no admitió esta respuesta").count()) === nNotices + 1 && (await ven("/__state")).speech.length === 1);
    await ctx.close();
  }
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
