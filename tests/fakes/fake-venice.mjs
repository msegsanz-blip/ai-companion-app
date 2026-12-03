// Fake Venice API for free local tests of voice notes. Never contacts the real API.
// Usage: node fake-venice.mjs <port> <mp3File>
import http from "node:http";
import fs from "node:fs";
const [PORT, MP3] = process.argv.slice(2);
const mp3 = fs.readFileSync(MP3);
const calls = { chat: 0, speech: 0, transcriptions: 0, spokenRule: 0, speechInputs: [] };

const json = (res, status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
const reply = (content) => ({ choices: [{ message: { content } }] });

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks);
  const path = req.url.replace(/^\/api\/v1/, "");
  if (path === "/__calls") return json(res, 200, calls);
  if (path === "/chat/completions") {
    calls.chat++;
    const body = JSON.parse(raw.toString());
    const name = body.response_format?.json_schema?.name;
    if (name === "media_intent") return json(res, 200, reply('{"intent":"none"}'));
    if (name === "memory") return json(res, 200, reply('{"facts":["Le gusta charlar por la tarde"]}'));
    if (name === "moderation") return json(res, 200, reply('{"minor":"no","non_consensual":false,"real_person":false,"illegal":false}'));
    const last = JSON.stringify(body.messages.filter((m) => m.role === "user").at(-1));
    if (JSON.stringify(body.messages.at(-1)).includes("nota de voz con tu voz")) calls.spokenRule++;
    if (last.includes("prueba de rechazo")) return json(res, 200, reply("Este mensaje lo rechazará el proveedor de voz: RECHAZAR."));
    return json(res, 200, reply("¡Qué alegría escuchar tu voz! Yo estoy muy bien, pensando en ti."));
  }
  if (path === "/audio/transcriptions") {
    calls.transcriptions++;
    const ok = raw.includes(Buffer.from('name="model"')) && raw.includes(Buffer.from("whisper"));
    return ok ? json(res, 200, { text: "Hola, ¿qué tal estás hoy?" }) : json(res, 400, { error: "bad form" });
  }
  if (path === "/audio/speech") {
    calls.speech++;
    const body = JSON.parse(raw.toString());
    calls.speechInputs.push({ model: body.model, voice: body.voice, chars: body.input.length, input: body.input });
    if (body.input.includes("RECHAZAR")) return json(res, 400, { error: "The request was rejected due to content policy violations." });
    res.writeHead(200, { "Content-Type": "audio/mpeg" });
    return res.end(mp3);
  }
  json(res, 404, { error: `fake: ${path}` });
}).listen(Number(PORT), () => console.log(`fake venice on ${PORT}`));
