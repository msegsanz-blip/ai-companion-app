// E2E (SIMULADO) de la auditoría de fotos: (1) cada petición genera una foto NUEVA (nunca se reutiliza un resultado
// anterior) y el prompt prioriza la escena pedida usando el retrato solo para la identidad; (2) la misma petición por
// nota de voz y por escrito sigue exactamente la misma lógica (intención, escena, prompt y generación); (3) el prompt
// declara adultas a TODAS las personas de la imagen y el control de edad sigue bloqueando. Sin coste: Supabase y Venice
// simulados. Uso: VOICE_SAMPLE=<mp3> node tests/e2e/photo-audit-e2e.js [app] [supabase-fake] [venice-fake]
const { request } = require("playwright");
const crypto = require("crypto");
const fs = require("fs");
const MP3 = process.env.VOICE_SAMPLE;
const BASE = process.argv[2] ?? "http://localhost:3100";
const SB = process.argv[3] ?? "http://127.0.0.1:3904";
const VEN = process.argv[4] ?? "http://127.0.0.1:3903/api/v1";
const ORIGIN = new URL(BASE).origin;
const get = async (base, path) => (await fetch(base + path)).json();
const sb = (path) => get(SB, path);
const ven = (path) => get(VEN, path);
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };

const REQUEST = "Hola cariño, mándame una foto tuya en la playa con un vestido rojo.";

async function account(label) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": `10.79.0.${label}` } });
  const email = `photo-audit-${label}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  const character = { name: "Lucía", appearance: "Mujer de pelo castaño ondulado y ojos verdes", age: 31, identity: "woman" };
  const gen = await (await api.post("/api/companion/portrait", { data: character })).json();
  const cj = await (await api.post("/api/companion", { data: { ...character, portrait: gen.image, token: gen.token } })).json();
  // Premium activo: fotos incluidas en el plan (sin créditos).
  await fetch(`${SB}/__plan?user=${uid}&id=premium`);
  await fetch(`${SB}/__voice?user=${uid}&plan=30`);
  return { api, uid, pid: cj.partnerId };
}

(async () => {
  const A = await account(1);
  // La nota de voz va en otra conversación idéntica (sin fotos anteriores): así los dos canales parten del mismo estado.
  const V = await account(2);
  const chat = (message, X = A) => X.api.post("/api/chat", { data: { partnerId: X.pid, message: { id: crypto.randomUUID(), ...message } }, timeout: 60000 });
  const photo = (request, fromChat, X = A) => X.api.post("/api/chat/photo", { timeout: 60000, data: { partnerId: X.pid, request, fromChat, idempotencyKey: crypto.randomUUID() } });
  const audio = (tag) => `data:audio/mpeg;base64,${Buffer.concat([fs.readFileSync(MP3), Buffer.from(tag)]).toString("base64")}`;
  const fresh = async () => { await fetch(`${VEN}/__reset`); await fetch(`${VEN}/__intent?mode=auto`); };
  const captured = (b) => b.holds.filter((h) => h.kind === "photo" && h.status === "captured").length;
  const stored = async () => (await sb("/__messages")).messages;

  // Recorrido completo (mensaje del chat → intención → foto) por un canal; devuelve lo que recibió Venice.
  async function viaChat(message, X = A) {
    await fresh();
    const r = await chat(message, X);
    const j = await r.json();
    const routed = j.media?.kind === "image";
    const p = routed ? await photo(j.media.request, true, X) : null;
    const pj = p ? await p.json() : null;
    const s = await ven("/__state");
    return { status: r.status(), routed, request: j.media?.request, photoStatus: p?.status(), photo: pj?.messages?.find((m) => m.kind === "image"), composer: s.composer.at(-1)?.user, edit: s.edits.at(-1), edits: s.edits.length, transcriptions: s.transcriptions, intents: s.intents ?? [] };
  }

  // 2. Texto y nota de voz con la MISMA frase: misma intención, misma escena pedida, mismo prompt y una foto cada uno.
  const text = await viaChat({ content: REQUEST });
  const voice = await viaChat({ audio: audio("ASRPHOTO") }, V);
  check("2.1 por escrito: se detecta la petición y se genera la foto (200)", text.status === 200 && text.routed && text.photoStatus === 200 && !!text.photo && text.edits === 1, `${text.status} routed=${text.routed} foto=${text.photoStatus} edits=${text.edits}`);
  check("2.2 por nota de voz: se transcribe, se detecta la petición y se genera la foto (200)", voice.status === 200 && voice.transcriptions === 1 && voice.routed && voice.photoStatus === 200 && !!voice.photo && voice.edits === 1, `${voice.status} asr=${voice.transcriptions} routed=${voice.routed} foto=${voice.photoStatus} edits=${voice.edits}`);
  check("2.3 la petición que llega a la foto es idéntica por los dos canales", text.request === REQUEST && voice.request === REQUEST, `«${text.request}» / «${voice.request}»`);
  const reqLine = (c) => (c ?? "").slice((c ?? "").lastIndexOf("REQUEST:"));
  check("2.4 el compositor de la escena recibe la misma petición por los dos canales", !!text.composer && reqLine(text.composer) === reqLine(voice.composer), `${reqLine(text.composer)} | ${reqLine(voice.composer)}`);
  check("2.5 el prompt de imagen es idéntico por los dos canales", !!text.edit && text.edit === voice.edit);
  // La nota de voz se guarda como audio con su transcripción: el compositor ve el mismo texto del usuario.
  check("2.6 el compositor ve en la conversación el mismo texto del usuario por los dos canales", text.composer?.includes(`USER: ${REQUEST}`) && voice.composer?.includes(`USER: ${REQUEST}`));

  // 1. Sin reutilización: cada petición (también la misma repetida) llama al generador y guarda un mensaje nuevo.
  await fresh();
  const ids = [];
  for (let i = 0; i < 3; i++) {
    const r = await photo("en la playa con un vestido rojo", false);
    const j = await r.json();
    ids.push(j.messages?.find((m) => m.kind === "image")?.id);
  }
  const s1 = await ven("/__state");
  const all = await stored();
  check("1.1 tres peticiones iguales → 3 generaciones nuevas en Venice (ninguna reutilizada)", s1.edits.length === 3, `edits=${s1.edits.length}`);
  check("1.2 tres fotos distintas guardadas, cada una con su mensaje", ids.every(Boolean) && new Set(ids).size === 3 && ids.every((id) => all.some((m) => m.id === id && m.kind === "image")), JSON.stringify(ids));
  const p0 = s1.edits[0] ?? "";
  check("1.3 el prompt empieza por la escena nueva (lo pedido va primero)", /^New photo:|^A new photograph/i.test(p0), p0.slice(0, 90));
  check("1.4 el prompt indica que el retrato es SOLO referencia de identidad y que no se copien su pose, fondo, ropa ni encuadre", /only (for|as a reference for) (the person's )?identity/i.test(p0) && /do not (copy|reuse)/i.test(p0), p0.slice(0, 400));

  // 3. Edad: todas las personas de la imagen, adultas; el control de edad sigue bloqueando (sin cobrar).
  check("3.1 el prompt declara que TODAS las personas de la imagen son adultas y que no hay menores en ninguna parte", /every(one| person) in the (image|photo)/i.test(p0) && /no (children|minors)/i.test(p0), p0.slice(-400));
  await fresh();
  await fetch(`${VEN}/__agecheck?verdict=minor`);
  const before = await sb(`/__billing?user=${A.uid}`);
  const blocked = await photo("en un bar con amigos", false);
  const bj = await blocked.json();
  const after = await sb(`/__billing?user=${A.uid}`);
  await fetch(`${VEN}/__agecheck?verdict=adult`);
  check("3.2 con indicios de menor, la foto se descarta (422), no se guarda y no se cobra", blocked.status() === 422 && /menor de edad/.test(bj.error ?? "") && (await ven("/__state")).ageChecks >= 1 && captured(after) === captured(before), `${blocked.status()} ${bj.error}`);
  const s3 = await ven("/__state");
  check("3.3 descartada por edad: sin reintento automático (1 sola generación)", s3.edits.length === 1, `edits=${s3.edits.length}`);

  // 4. Foto casi igual que el retrato (el modelo de edición devolvió la imagen de entrada): UN reintento como máximo.
  await fresh();
  let b0 = await sb(`/__billing?user=${A.uid}`);
  const d1 = await photo("en la cocina preparando café [[duplicate]]", false);
  const d1j = await d1.json();
  let s4 = await ven("/__state");
  let b1 = await sb(`/__billing?user=${A.uid}`);
  check("4.1 sale igual que el retrato → 1 reintento con la instrucción reforzada → foto nueva entregada (200), cobrada una vez",
    d1.status() === 200 && s4.edits.length === 2 && !s4.edits[0].includes("came out almost identical") && s4.edits[1].includes("came out almost identical") && captured(b1) === captured(b0) + 1,
    `${d1.status()} edits=${s4.edits.length} cobros ${captured(b0)}→${captured(b1)}`);
  await fresh();
  b0 = await sb(`/__billing?user=${A.uid}`);
  const m0 = (await stored()).filter((m) => m.kind === "image").length;
  const d2 = await photo("en el gimnasio [[duplicate_always]]", false);
  const d2j = await d2.json();
  s4 = await ven("/__state");
  b1 = await sb(`/__billing?user=${A.uid}`);
  const m1 = (await stored()).filter((m) => m.kind === "image").length;
  check("4.2 vuelve a salir igual → no se envía ni se guarda, no se cobra, y nunca más de 2 generaciones",
    d2.status() === 502 && /casi igual que una anterior/.test(d2j.error ?? "") && s4.edits.length === 2 && captured(b1) === captured(b0) && m1 === m0,
    `${d2.status()} «${d2j.error}» edits=${s4.edits.length} cobros ${captured(b0)}→${captured(b1)} fotos ${m0}→${m1}`);
  check("4.3 la petición con duplicado no deja la reserva a medias (liberada)", b1.holds.filter((h) => h.kind === "photo" && h.status === "reserved").length === 0);
  void d1j;

  // 5. Variedad: la misma petición repetida no reutiliza la escena anterior (el compositor la repetía: prueba real).
  const C = await account(3);
  await fresh();
  const v1 = await photo("en la playa con un vestido rojo [[same_scene]]", false, C);
  const v1j = await v1.json();
  let s5 = await ven("/__state");
  const firstScene = v1j.messages?.find((m) => m.kind === "image")?.scene;
  check("5.1 primera foto: una sola escena, sin escenas anteriores; el compositor recibe las reglas de variedad y fidelidad y los elementos pedidos",
    v1.status() === 200 && s5.composer.length === 1 && !s5.composer[0].user.includes("SCENES OF PHOTOS ALREADY SENT") && /VARIETY: every photo is a new photo/.test(s5.composer[0].system) && /NEVER CHANGE WHAT THE USER ASKED FOR/.test(s5.composer[0].system) && s5.composer[0].user.includes("REQUIRED ELEMENTS") && s5.composer[0].user.includes("on a sandy beach; wearing a red dress"),
    `${v1.status()} composer=${s5.composer.length}`);
  await fresh();
  const bv0 = await sb(`/__billing?user=${C.uid}`);
  const v2 = await photo("en la playa con un vestido rojo [[same_scene]]", false, C);
  const v2j = await v2.json();
  s5 = await ven("/__state");
  const bv1 = await sb(`/__billing?user=${C.uid}`);
  const secondScene = v2j.messages?.find((m) => m.kind === "image")?.scene;
  check("5.2 misma petición otra vez: el compositor recibe la escena ya enviada", s5.composer[0]?.user.includes("SCENES OF PHOTOS ALREADY SENT") && s5.composer[0].user.includes(firstScene ?? "@@"));
  check("5.3 repite la escena → UNA recomposición (solo texto) → escena distinta y fiel, 1 sola generación de imagen, cobrada una vez",
    v2.status() === 200 && s5.composer.length === 2 && s5.composer[1].user.includes("Your previous answer repeated") && !!secondScene && secondScene !== firstScene && /sandy beach/.test(secondScene) && /red dress/.test(secondScene) && s5.edits.length === 1 && s5.edits[0].includes(secondScene) && captured(bv1) === captured(bv0) + 1,
    `${v2.status()} composer=${s5.composer.length} edits=${s5.edits.length} «${secondScene}» cobros ${captured(bv0)}→${captured(bv1)}`);
  await fresh();
  await photo("una foto tuya tranquila", false, C);
  await fresh();
  const v3 = await photo("una foto tuya tranquila [[same_scene_always]]", false, C);
  s5 = await ven("/__state");
  check("5.4 si el compositor insiste en repetir: nunca más de 2 composiciones y la foto se entrega igualmente (1 generación)",
    v3.status() === 200 && s5.composer.length === 2 && s5.edits.length === 1, `${v3.status()} composer=${s5.composer.length} edits=${s5.edits.length}`);

  // 6. Fidelidad: la variedad nunca cambia lo pedido expresamente (prueba real: la playa se convirtió en un embarcadero).
  const D = await account(4);
  const BEACH = "Hola cariño, ¿me mandas una foto tuya en la playa al atardecer con un vestido rojo?";
  const keeps = (p) => /sandy beach/.test(p) && /at sunset/.test(p) && /red dress/.test(p);
  const sceneOf = (p) => (p ?? "").slice(0, (p ?? "").indexOf(" Realistic photograph"));
  const beachPrompts = [];
  let beachComposer = 0;
  for (let i = 0; i < 3; i++) {
    await fresh();
    const r = await photo(BEACH, false, D);
    const st = await ven("/__state");
    beachComposer += st.composer.length;
    beachPrompts.push(r.status() === 200 ? st.edits[0] : null);
  }
  check("6.1 tres fotos iguales de playa al atardecer con vestido rojo: las tres conservan playa, atardecer y vestido rojo",
    beachPrompts.every((p) => p && keeps(p)), beachPrompts.map((p) => sceneOf(p)).join(" | "));
  check("6.2 …y las tres tienen una composición distinta (pose, encuadre o ángulo), sin recomposiciones ni fotos extra",
    new Set(beachPrompts.map(sceneOf)).size === 3 && beachComposer === 3, `escenas distintas=${new Set(beachPrompts.map(sceneOf)).size} composiciones=${beachComposer}`);

  await fresh();
  const dr = await photo(`${BEACH} [[scene_drift]]`, false, D);
  let s6 = await ven("/__state");
  check("6.3 la escena cambia la playa por un embarcadero → se detecta ANTES de generar → 1 recomposición señalando el fallo → foto fiel (1 generación)",
    dr.status() === 200 && s6.composer.length === 2 && /did not respect the request/.test(s6.composer[1].user) && /"pier" contradicts the request/.test(s6.composer[1].user) && s6.edits.length === 1 && keeps(s6.edits[0]) && !/pier/.test(s6.edits[0]),
    `${dr.status()} composer=${s6.composer.length} edits=${s6.edits.length} «${sceneOf(s6.edits[0])}»`);
  await fresh();
  const bd0 = await sb(`/__billing?user=${D.uid}`);
  const da = await photo(`${BEACH} [[scene_drift_always]]`, false, D);
  s6 = await ven("/__state");
  const bd1 = await sb(`/__billing?user=${D.uid}`);
  check("6.4 si la recomposición también falla: corrección sin modelo (sin el embarcadero, con lo pedido), sin más llamadas; 1 generación, cobrada una vez",
    da.status() === 200 && s6.composer.length === 2 && s6.edits.length === 1 && /^New photo: As requested: on a sandy beach/.test(s6.edits[0]) && keeps(s6.edits[0]) && !/pier/.test(s6.edits[0]) && captured(bd1) === captured(bd0) + 1,
    `${da.status()} composer=${s6.composer.length} edits=${s6.edits.length} «${sceneOf(s6.edits[0])}»`);

  await fresh();
  const fu = await photo("Mándame otra igual desde otro ángulo", false, D);
  s6 = await ven("/__state");
  check("6.5 «otra igual desde otro ángulo»: conserva playa, atardecer y vestido rojo y cambia solo el ángulo (sin recomposición)",
    fu.status() === 200 && s6.composer.length === 1 && s6.edits.length === 1 && keeps(s6.edits[0]) && /different angle/.test(s6.edits[0]), `${fu.status()} composer=${s6.composer.length} «${sceneOf(s6.edits[0])}»`);

  await fresh();
  const pool = await photo("Ahora mándame una foto en la piscina", false, D);
  s6 = await ven("/__state");
  check("6.6 cambio explícito de playa a piscina: se respeta la nueva petición (piscina, sin playa) sin tratarlo como fallo",
    pool.status() === 200 && s6.composer.length === 1 && /swimming pool/.test(s6.edits[0]) && !/beach|sand/.test(sceneOf(s6.edits[0])), `${pool.status()} composer=${s6.composer.length} «${sceneOf(s6.edits[0])}»`);

  await fresh();
  const friends = await photo("Mándame una foto tuya en un bar tomando cócteles con dos amigas", false, D);
  s6 = await ven("/__state");
  check("6.7 foto con dos amigas adultas: exactamente dos amigas adultas en la escena, todas las personas adultas en el prompt y control de edad ejecutado",
    friends.status() === 200 && /two adult female friends/.test(s6.edits[0]) && /Everyone in the image is a clearly adult person/.test(s6.edits[0]) && s6.ageChecks >= 1,
    `${friends.status()} age=${s6.ageChecks} «${sceneOf(s6.edits[0])}»`);

  await fresh();
  const kit = await photo("Mándame una foto en la cocina cocinando con un delantal [[carry_over]]", false, D);
  s6 = await ven("/__state");
  check("6.8 nueva escena sin arrastre: el compositor arrastra el bar anterior → se detecta → recomposición → cocina con delantal, sin bar ni playa",
    kit.status() === 200 && s6.composer.length === 2 && /"bar" contradicts/.test(s6.composer[1].user) && /in a kitchen/.test(s6.edits[0]) && /apron/.test(s6.edits[0]) && !/\bbar\b|beach/.test(sceneOf(s6.edits[0])),
    `${kit.status()} composer=${s6.composer.length} «${sceneOf(s6.edits[0])}»`);

  await fresh();
  const vv = await chat({ audio: audio("ASRPHOTO") }, D);
  const vvj = await vv.json();
  const vp = vvj.media?.kind === "image" ? await photo(vvj.media.request, true, D) : null;
  s6 = await ven("/__state");
  check("6.9 por nota de voz se aplica la misma comprobación (playa y vestido rojo conservados)", vp?.status() === 200 && /sandy beach/.test(s6.edits.at(-1) ?? "") && /red dress/.test(s6.edits.at(-1) ?? ""), `${vp?.status()} «${sceneOf(s6.edits.at(-1))}»`);

  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
