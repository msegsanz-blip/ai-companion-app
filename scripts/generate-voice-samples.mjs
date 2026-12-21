// Genera las muestras de voz de «Editar pareja» (public/voices/<voz>.mp3): UNA por voz de Gemini del catálogo
// (src/lib/voice/catalog.ts), con la misma frase neutra para poder compararlas. Son archivos estáticos: escucharlas
// no consume créditos ni llama al proveedor.
// ES DE PAGO (Gemini 3.8 Flash TTS vía Venice, 56,25 $ por millón de caracteres): úsalo solo con autorización.
// El modelo solo devuelve WAV: se convierte a MP3 con ffmpeg (las muestras son archivos estáticos ligeros).
// - Por defecto solo muestra el plan y el coste estimado. Con --apply genera las que faltan (--force: todas).
// - Tope de gasto (--max-usd, por defecto 0,20): no se hace ninguna llamada que pudiera superarlo.
// - Duración esperada 4–7 s (ffprobe); si una queda fuera, se repite UNA vez como máximo, dentro del tope.
// Uso: VENICE_API_KEY=... node scripts/generate-voice-samples.mjs [--apply] [--force] [--max-usd 0.20] [--out <dir>]
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const catalog = fs.readFileSync(path.join(root, "src/lib/voice/catalog.ts"), "utf8");
const TEXT = /VOICE_SAMPLE_TEXT = "([^"]+)"/.exec(catalog)?.[1];
const voices = [...new Set([...catalog.matchAll(/gemini: "([A-Za-z]+)"/g)].map((m) => m[1]))];
const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const FORCE = args.includes("--force");
const MAX_USD = Number(args[args.indexOf("--max-usd") + 1]) || 0.2;
const USD_PER_CHAR = 56.25 / 1e6;
const BASE = process.env.VENICE_BASE_URL ?? "https://api.venice.ai/api/v1";
const MODEL = process.env.VENICE_TTS_MODEL ?? "tts-gemini-3-8-flash";
const FORMAT = MODEL === "tts-gemini-3-8-flash" ? "wav" : "mp3";
// --out <dir>: genera en otra carpeta (p. ej. para revisarlas antes de sustituir las de public/voices).
const OUT = args.includes("--out") ? path.resolve(args[args.indexOf("--out") + 1]) : path.join(root, "public/voices");
if (!TEXT || !voices.length) throw new Error("No se encontró la frase o las voces en el catálogo.");

const perCall = TEXT.length * USD_PER_CHAR;
const todo = voices.filter((v) => FORCE || !fs.existsSync(path.join(OUT, `${v.toLowerCase()}.mp3`)));
console.log(`Frase (${TEXT.length} caracteres): «${TEXT}»`);
console.log(`Voces de Gemini: ${voices.join(", ")} · pendientes: ${todo.length} · coste estimado ${(todo.length * perCall).toFixed(4)} $ (tope ${MAX_USD} $)`);
if (!APPLY) process.exit(0);

fs.mkdirSync(OUT, { recursive: true });
const duration = (file) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim());
let spent = 0;
const report = [];
for (const voice of todo) {
  const file = path.join(OUT, `${voice.toLowerCase()}.mp3`);
  let seconds = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (spent + perCall > MAX_USD + 1e-9) { console.log(`${voice}: omitida (superaría el tope de ${MAX_USD} $)`); break; }
    const res = await fetch(`${BASE}/audio/speech`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.VENICE_API_KEY ?? "proxy"}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: MODEL, voice, input: TEXT, response_format: FORMAT }),
    });
    spent += perCall; // se cuenta aunque falle: el tope nunca se supera
    if (res.status === 401 || res.status === 402 || res.status === 403) {
      // Sin saldo o sin permiso: no se reintenta nada más (las que faltan se generan en otra ejecución).
      console.log(`${voice}: error ${res.status}; se detiene la generación`);
      console.log(JSON.stringify({ calls: Math.round(spent / perCall), estimatedUsd: +spent.toFixed(4), report }, null, 1));
      process.exit(1);
    }
    if (!res.ok) { console.log(`${voice}: error ${res.status} (intento ${attempt})`); continue; }
    const raw = Buffer.from(await res.arrayBuffer());
    if (FORMAT === "wav") {
      const tmp = `${file}.wav`;
      fs.writeFileSync(tmp, raw);
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", tmp, "-codec:a", "libmp3lame", "-b:a", "96k", file]);
      fs.unlinkSync(tmp);
    } else fs.writeFileSync(file, raw);
    seconds = duration(file);
    console.log(`${voice}: ${seconds.toFixed(2)} s, ${fs.statSync(file).size} bytes (intento ${attempt})`);
    if (seconds >= 4 && seconds <= 7) break;
  }
  report.push({ voice, file: path.relative(root, file), seconds });
}
console.log(JSON.stringify({ calls: Math.round(spent / perCall), estimatedUsd: +spent.toFixed(4), report }, null, 1));
