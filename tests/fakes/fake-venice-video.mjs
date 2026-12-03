// Fake Venice for free video tests: scene planner, moderation, age check, photo edit and video queue.
// Records exactly what /video/queue receives. Never contacts the real API.
// Usage: node fake-venice-video.mjs <port> <photoForEdit.webp>
import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";
const [PORT, EDIT_IMG] = process.argv.slice(2);
const editImg = fs.readFileSync(EDIT_IMG);
const state = { queue: [], plans: [], edits: 0 };
const json = (res, status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
const reply = (content) => ({ choices: [{ message: { content } }] });

function plan(body) {
  const sys = body.messages[0].content;
  const user = body.messages.at(-1).content;
  const req = (user.match(/VIDEO REQUEST: (.*)$/s)?.[1] ?? "").toLowerCase();
  const photos = [...sys.matchAll(/^#(\d+): (.*)$/gm)].filter((m) => m[1] !== "0").map((m) => ({ n: +m[1], scene: m[2].toLowerCase() }));
  state.plans.push({ request: req, photos: photos.length });
  if (req.includes("failplan")) return "not json at all";
  const latest = photos.length ? Math.max(...photos.map((p) => p.n)) : 0;
  let ref = latest;
  if (req.includes("cafeter")) ref = photos.find((p) => p.scene.includes("café"))?.n ?? latest;
  if (req.includes("vestido rojo")) ref = photos.find((p) => p.scene.includes("red dress"))?.n ?? latest;
  if (req.includes("playa")) return JSON.stringify({ reference_photo: ref, scene: "walks on the beach", feasible: false, limitation: "El vídeo parte de tu última foto, en el salón, y no puede cambiar a la playa. Pídeme primero una foto en la playa y luego el vídeo." });
  const scene = req.includes("baila") ? "dances gently in place, smiling at the camera" : "waves at the camera and smiles warmly";
  return JSON.stringify({ reference_photo: ref, scene, feasible: true, limitation: "" });
}

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks);
  const path = req.url.replace(/^\/api\/v1/, "");
  if (path === "/__state") return json(res, 200, state);
  if (path === "/__reset") { state.queue = []; state.plans = []; state.edits = 0; return json(res, 200, {}); }
  const body = raw.length ? JSON.parse(raw.toString()) : {};
  if (path === "/chat/completions") {
    const name = body.response_format?.json_schema?.name;
    if (name === "video_plan") return json(res, 200, reply(plan(body)));
    if (name === "moderation") return json(res, 200, reply('{"minor":"no","non_consensual":false,"real_person":false,"illegal":false}'));
    if (name === "age_check") return json(res, 200, reply('{"person_present":true,"image_clear":true,"minor_indicators":false,"verdict":"clearly_adult","confidence":"high"}'));
    if (name === "scene") return json(res, 200, reply('{"scene":"sitting at an outdoor café table with a latte, beige linen shirt"}'));
    if (name === "media_intent") return json(res, 200, reply('{"intent":"none"}'));
    return json(res, 200, reply("Aquí tienes 😊"));
  }
  if (path === "/image/edit") {
    state.edits++;
    res.writeHead(200, { "Content-Type": "image/webp" });
    return res.end(editImg);
  }
  if (path === "/video/queue") {
    const m = /^data:([^;]+);base64,(.*)$/.exec(body.image_url ?? "");
    const bytes = m ? Buffer.from(m[2], "base64") : Buffer.alloc(0);
    state.queue.push({ model: body.model, prompt: body.prompt, negative: !!body.negative_prompt, duration: body.duration, resolution: body.resolution, imageMime: m?.[1], imageSha: crypto.createHash("sha256").update(bytes).digest("hex"), imageBytes: bytes.length });
    return json(res, 200, { queue_id: `q${state.queue.length}`, model: body.model });
  }
  json(res, 404, { error: `fake: ${path}` });
}).listen(Number(PORT), () => console.log(`fake venice (video) on ${PORT}`));
