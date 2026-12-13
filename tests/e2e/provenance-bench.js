// Comparativa de rendimiento (SIMULADA) de la creación de pareja, las fotos y los vídeos: tiempo de servidor de la app,
// consultas a Supabase y llamadas a Venice. Supabase y Venice simulados responden al instante, así que los tiempos
// medidos son los de la APP (lógica, hash, lecturas de archivos), NO los de Venice ni la red real hacia Supabase.
// Uso: node tests/e2e/provenance-bench.js <etiqueta> <salida.json> [N]
const { request } = require("playwright");
const fs = require("fs");
const crypto = require("crypto");
const [LABEL, OUT] = process.argv.slice(2, 4);
const N = Number(process.argv[4] ?? 12);
const BASE = "http://localhost:3100", SB = "http://127.0.0.1:3904", VEN = "http://127.0.0.1:3903/api/v1";
const j = async (u) => (await fetch(u)).json();
const sbCalls = async () => (await j(SB + "/__state")).calls.filter((c) => !c.includes(" /__")).length; // sin rutas de control
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const r2 = (x) => Math.round(x * 100) / 100;

async function measure(fn) {
  const c0 = await sbCalls();
  const v0 = await j(VEN + "/__state");
  const t = performance.now();
  const res = await fn();
  const ms = performance.now() - t;
  const v1 = await j(VEN + "/__state");
  return { ms, ok: res.ok(), sb: (await sbCalls()) - c0, ageChecks: v1.ageChecks - v0.ageChecks, venice: v1.classifier.length + v1.composer.length + v1.plans.length + v1.chat.length + v1.ageChecks + v1.edits.length + v1.generates.length + v1.queue.length - (v0.classifier.length + v0.composer.length + v0.plans.length + v0.chat.length + v0.ageChecks + v0.edits.length + v0.generates.length + v0.queue.length) };
}

(async () => {
  const rows = { create: [], photo: [], video: [] };
  for (let i = 0; i < N; i++) {
    // Una IP simulada por usuario: el límite real de 10 códigos por IP cada 15 min sigue intacto.
    const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin, "x-forwarded-for": `10.77.${LABEL.length}.${i + 1}` } });
    const email = `bench-${LABEL}-${i}-${Date.now()}@test.local`;
    await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
    await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
    await api.post("/api/auth/verify", { data: { email, code: (await j(SB + "/__state")).codes[email], acceptTerms: true } });
    const uid = (await j(SB + "/__state")).users.find((u) => u.email === email).id;
    await fetch(`${SB}/__credits?user=${uid}&n=50`);
    const character = { name: "Lucy", appearance: "Mujer morena de pelo ondulado y ojos verdes, complexión atlética", age: 30, identity: "woman" };
    const gen = await (await api.post("/api/companion/portrait", { data: character })).json();
    let partnerId;
    rows.create.push(await measure(async () => {
      const r = await api.post("/api/companion", { data: { ...character, portrait: gen.image, token: gen.token, voiceId: gen.voice?.id } });
      partnerId = (await r.json()).partnerId;
      return r;
    }));
    // 1.ª foto: gratuita y visible (sin vídeo previo). La reserva de la prueba no depende de esta medición.
    rows.photo.push(await measure(() => api.post("/api/chat/photo", { data: { partnerId, request: "una foto en el sofá", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: true } })));
    rows.video.push(await measure(() => api.post("/api/chat/video", { data: { partnerId, request: "haz un vídeo de la última foto", fromChat: true, idempotencyKey: crypto.randomUUID(), confirmCredits: true } })));
    await api.dispose();
  }
  const sum = (k) => ({
    n: rows[k].length,
    ok: rows[k].filter((x) => x.ok).length,
    medianMs: r2(median(rows[k].map((x) => x.ms))),
    supabaseCalls: median(rows[k].map((x) => x.sb)),
    veniceCalls: median(rows[k].map((x) => x.venice)),
    ageChecks: median(rows[k].map((x) => x.ageChecks)),
  });
  const out = { label: LABEL, create: sum("create"), photo: sum("photo"), video: sum("video") };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out));
})();
