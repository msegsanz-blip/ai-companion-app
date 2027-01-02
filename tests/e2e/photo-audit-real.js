// E2E REAL (CON COSTE, solo con autorización): fotos del chat contra Venice REAL con la app local y Supabase SIMULADO
// (sin usuarios ni datos reales). Retrato ficticio sembrado en el simulador. Guarda cada imagen, la escena, el prompt,
// los registros de edad/duplicado y el saldo de Venice tras cada petición; se detiene si el gasto supera el tope.
// Uso: node tests/e2e/photo-audit-real.js <etiqueta> <retrato.webp> <nota.wav> <appLog> <carpeta> <tope USD> <casos>
//   casos: lista separada por comas de text:<n>, voice:<n> (índices de SCENES)
const { request } = require("playwright");
const crypto = require("crypto");
const fs = require("fs");
const [LABEL, PORTRAIT, VOICE, APPLOG, OUT, CAP, CASES] = process.argv.slice(2);
const BASE = "http://localhost:3100", SB = "http://127.0.0.1:3904";
const SCENES = [
  "Hola cariño, ¿me mandas una foto tuya en la playa al atardecer con un vestido rojo?",
  "Mándame una foto tuya en la cocina cocinando pasta con un delantal",
  "Mándame una foto tuya en el gimnasio haciendo sentadillas con ropa deportiva",
  "Mándame una foto tuya en un bar tomando cócteles con dos amigas",
  "En la playa al atardecer con vestido rojo",
];
const balance = async () => (await (await fetch("https://api.venice.ai/api/v1/api_keys/rate_limits")).json()).data.balances.USD;
const logs = () => fs.readFileSync(APPLOG, "utf8").split("\n").filter((l) => l.startsWith("{")).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE, "x-forwarded-for": "10.88.0.1" } });
  const email = `photo-real-${LABEL}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await (await fetch(SB + "/__state")).json()).codes[email];
  await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  const uid = (await (await fetch(SB + "/__state")).json()).users.find((u) => u.email === email).id;
  await fetch(`${SB}/__plan?user=${uid}&id=premium`);
  await fetch(`${SB}/__voice?user=${uid}&plan=30`);
  const seeded = await (await fetch(`${SB}/__seed`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user: uid, name: "Lucía", appearance: "Mujer de pelo castaño liso por los hombros, ojos marrones y sonrisa cálida", age: 31, identity: "woman", portrait: fs.readFileSync(PORTRAIT).toString("base64") }) })).json();
  const pid = seeded.character;
  const start = await balance();
  const results = [];
  for (const c of CASES.split(",")) {
    const [via, n] = c.split(":");
    const spent = start - (await balance());
    // Se detiene ANTES de una petición que podría superar el tope (gasto + coste típico de una foto, PER_PHOTO).
    if (spent + Number(process.env.PER_PHOTO ?? 0) > Number(CAP)) { console.log(`TOPE: gastado ${spent.toFixed(4)} $; la siguiente podría superar ${CAP} $: se detiene`); break; }
    const before = await balance();
    const logStart = logs().length;
    const message = via === "voice" ? { audio: `data:audio/wav;base64,${fs.readFileSync(VOICE).toString("base64")}` } : { content: SCENES[Number(n)] };
    // photo:<n> = botón «Pedir foto» con ese detalle (directo a la ruta de fotos, sin pasar por el detector de intención).
    const r = via === "photo" ? null : await api.post("/api/chat", { timeout: 90000, data: { partnerId: pid, message: { id: crypto.randomUUID(), ...message } } });
    const j = r ? await r.json() : { media: { kind: "image", request: SCENES[Number(n)] } };
    const out = { case: c, via, chatStatus: r ? r.status() : null, routed: j.media?.kind ?? null, request: j.media?.request ?? null, reply: j.media ? null : j.messages?.at(-1)?.content ?? j.error };
    if (j.media?.kind === "image") {
      const p = await api.post("/api/chat/photo", { timeout: 150000, data: { partnerId: pid, request: j.media.request, fromChat: via !== "photo", idempotencyKey: crypto.randomUUID() } });
      const pj = await p.json();
      const m = pj.messages?.find((x) => x.kind === "image");
      out.photoStatus = p.status();
      out.error = pj.error ?? null;
      out.ref = pj.ref ?? pj.notice?.ref ?? null;
      out.scene = m?.scene ?? pj.scene ?? null;
      if (m?.mediaUrl) {
        const img = await api.get(m.mediaUrl);
        const file = `${OUT}/${LABEL}-${results.length + 1}-${via}${n}.webp`;
        fs.writeFileSync(file, await img.body());
        out.file = file;
      }
    }
    await new Promise((res) => setTimeout(res, 1500));
    const mine = logs().slice(logStart);
    const gen = mine.filter((l) => l.event === "media_debug_generation");
    out.prompts = gen.map((l) => l.prompt);
    out.debugScene = mine.find((l) => l.event === "media_debug")?.scene ?? null;
    out.ageChecks = mine.filter((l) => l.event === "age_check").map((l) => ({ outcome: l.outcome, verdict: l.verdict, confidence: l.confidence, minorIndicators: l.minorIndicators }));
    out.fidelity = mine.filter((l) => l.event === "media" && /^scene_/.test(l.outcome ?? "")).map((l) => ({ outcome: l.outcome, attempt: l.attempt, missing: l.missing, conflicts: l.conflicts, kept: l.kept }));
    out.repeatedScene = mine.filter((l) => l.event === "media" && l.outcome === "repeated_scene").map((l) => l.attempt);
    out.duplicates = mine.filter((l) => l.event === "media" && l.outcome === "near_duplicate").map((l) => ({ attempt: l.attempt, distance: l.distance }));
    out.media = mine.filter((l) => l.event === "media" && ["sent", "failed"].includes(l.outcome)).map((l) => ({ outcome: l.outcome, stage: l.stage, code: l.code, generations: l.generations }));
    out.transcript = via === "voice" ? (mine.find((l) => l.event === "voice" && l.op === "asr") ?? null) : null;
    out.costUsd = Number((before - (await balance())).toFixed(5));
    results.push(out);
    console.log(JSON.stringify({ case: c, chat: out.chatStatus, routed: out.routed, photo: out.photoStatus, error: out.error, generations: gen.length, age: out.ageChecks.map((a) => a.outcome), dup: out.duplicates, repeatedScene: out.repeatedScene, fidelity: out.fidelity, cost: out.costUsd }));
  }
  const total = Number((start - (await balance())).toFixed(5));
  fs.writeFileSync(`${OUT}/${LABEL}.json`, JSON.stringify({ label: LABEL, start, total, results }, null, 2));
  console.log(`TOTAL ${LABEL}: ${total} $`);
})().catch((e) => { console.error(e); process.exit(1); });
