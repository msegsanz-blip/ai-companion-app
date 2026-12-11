// Request-level tests of the video reference selection (local mode) against the fake Venice. No cost.
import fs from "node:fs";
import crypto from "node:crypto";
const SP = process.argv[2];
const BASE = "http://localhost:3100";
const FAKE = "http://127.0.0.1:3902/api/v1";
const SECRET = "test-secret-local";
const sha = (d) => crypto.createHash("sha256").update(d).digest("hex");
const hmac = (s) => crypto.createHmac("sha256", SECRET).update(s).digest("base64url");
const name = "Clara", age = 34;
const appearance = "Mujer de unos 34 años, pelo castaño claro liso a media espalda, ojos marrones, cara ovalada con hoyuelos al sonreír, complexión delgada y atlética, estatura media";
const ctxStr = `${name}\n${appearance}\n${age}`;
const portrait = fs.readFileSync(`${SP}/convo/run1-00-portrait.webp`);
const files = ["run2-02-photo1", "run2-04-photo2", "run2-05-photo3"].map((f) => fs.readFileSync(`${SP}/convo/${f}.webp`));
const scenes = ["sitting at an outdoor café table with a latte, beige linen shirt", "standing by a bedroom window in a red dress", "relaxing on a living-room sofa in a grey sweater"];
const photos = files.map((bytes, i) => ({ id: `p${i + 1}`, bytes, token: hmac(`img:${sha(bytes)}:${sha(`photo:${ctxStr}`)}`) }));
const character = { id: "clara", name, age, appearance, voiceId: "f-calida", portraitUrl: "data:image/webp;base64," + portrait.toString("base64"), portraitToken: hmac(`img:${sha(portrait)}:${sha(ctxStr)}`) };
const history = (n = 3) => [
  { id: "u0", role: "user", kind: "text", content: "Hola", createdAt: "2026-12-02T10:00:00Z" },
  ...photos.slice(0, n).map((p, i) => ({ id: p.id, role: "assistant", kind: "image", content: ["En la cafetería ☕", "Con el vestido rojo", "En el sofá"][i], scene: scenes[i], createdAt: `2026-12-02T10:0${i + 1}:00Z` })),
];
const sentPhotos = (list = photos) => list.map((p) => ({ id: p.id, dataUrl: "data:image/webp;base64," + p.bytes.toString("base64"), token: p.token }));
const which = (hash) => (hash === sha(portrait) ? "portrait" : photos.find((p) => sha(p.bytes) === hash)?.id ?? "UNKNOWN");

// age gate cookie
const r = await fetch(`${BASE}/api/verificar-edad`, { method: "POST", headers: { Origin: new URL(BASE).origin, "Content-Type": "application/json" }, body: JSON.stringify({ birthdate: "1990-05-01", acceptTerms: true, acceptRules: true }) });
const cookie = r.headers.get("set-cookie").split(";")[0];

let pass = 0, fail = 0;
async function run(label, { request, hist = history(), sent = sentPhotos(), expect }) {
  await fetch(`${FAKE}/__reset`);
  const res = await fetch(`${BASE}/api/chat/video`, { method: "POST", headers: { Origin: new URL(BASE).origin, "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify({ character, history: hist, memory: [], photos: sent, request, fromChat: true }) });
  const data = await res.json();
  const st = await (await fetch(`${FAKE}/__state`)).json();
  const q = st.queue[0];
  const got = q ? which(q.imageSha) : `no video (${res.status}: ${data.error ?? ""})`;
  const ok = expect === "notice" ? !q && res.status === 422 && /playa/.test(data.error)
    : expect === "blocked" ? !q && res.status === 422 && data.rule === "provenance_missing" : got === expect;
  ok ? pass++ : fail++;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}\n     -> first frame: ${got}${q ? ` | model ${q.model} | ${q.duration} ${q.resolution} | negative ${q.negative}` : ""}`);
  if (q) console.log(`     prompt: ${q.prompt}`);
  else console.log(`     notice: ${data.message ?? data.error} | stage ${data.stage}`);
  return { q, data };
}

await run("1. no reference -> most recent photo", { request: "mándame un vídeo saludándome", expect: "p3" });
await run("2. 'la primera foto' -> photo 1 (explicit ordinal)", { request: "hazme un vídeo de la primera foto", expect: "p1" });
await run("3. 'la penúltima foto' -> photo 2", { request: "un vídeo de la penúltima foto bailando", expect: "p2" });
await run("4. 'la foto de la cafetería' -> photo 1 (chosen by the planner)", { request: "un vídeo de la foto de la cafetería", expect: "p1" });
await run("5. 'la foto del vestido rojo' -> photo 2", { request: "quiero un vídeo con la foto del vestido rojo", expect: "p2" });
await run("6. impossible from the frame (beach) -> notice, no video, no cost", { request: "un vídeo en la playa", expect: "notice" });
await run("7. no photos in chat -> portrait fallback", { request: "un vídeo saludándome", hist: history(0), sent: [], expect: "portrait" });
const forged = [...sentPhotos(photos.slice(0, 2)), { id: "p3", dataUrl: "data:image/webp;base64," + portrait.toString("base64"), token: photos[2].token }];
// 0021: una foto que no se puede verificar nunca se anima NI se sustituye en silencio por otra imagen.
await run("8. latest photo replaced by another image (bad signature) -> blocked, never another image", { request: "un vídeo saludándome", sent: forged, expect: "blocked" });
await run("8b. same chat, explicit 'la primera foto' (signed) -> photo 1", { request: "hazme un vídeo de la primera foto", sent: forged, expect: "p1" });
await run("9. photos not signed at all -> blocked (no portrait substitution)", { request: "un vídeo saludándome", sent: sentPhotos().map((p) => ({ ...p, token: "x" })), expect: "blocked" });
await run("10. photo id not in history -> ignored", { request: "un vídeo saludándome", hist: history(2), expect: "p2" });
await run("11. planner fails -> literal request + most recent photo", { request: "un vídeo FAILPLAN saludando", expect: "p3" });
console.log(`\n${pass} passed, ${fail} failed`);
