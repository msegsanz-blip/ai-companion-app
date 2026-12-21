import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DEFAULT_MODELS, RETIRED_MODELS, audioExt, checkModels, deprecationFromHeaders, resolveModel, sniffAudioMime, ttsFormat, type CatalogModel } from "../../src/lib/venice/models.ts";
import { audioDurationSeconds, wavDurationSeconds } from "../../src/lib/voice/duration.ts";
import { ttsCost } from "../../src/lib/server/costs.ts";

/** Ficha real de tts-gemini-3-8-flash en el catálogo público de Venice (2026-12-21). */
const GEMINI_38 = JSON.parse(fs.readFileSync(new URL("../fixtures/venice-tts-gemini-3-8.json", import.meta.url), "utf8")).data[0] as CatalogModel;
const catalogTs = fs.readFileSync(new URL("../../src/lib/voice/catalog.ts", import.meta.url), "utf8");
const KASCAI_VOICES = [...new Set([...catalogTs.matchAll(/gemini: "([A-Za-z]+)"/g)].map((m) => m[1]))];

const wav = (seconds: number, opts: { dataSize?: number; extraChunk?: boolean } = {}) => {
  const data = Math.round(48000 * seconds);
  const extra = opts.extraChunk ? 8 + 4 : 0;
  const b = Buffer.alloc(44 + extra + data);
  b.write("RIFF", 0); b.writeUInt32LE(36 + extra + data, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  let o = 36;
  if (opts.extraChunk) { b.write("LIST", o); b.writeUInt32LE(4, o + 4); o += 12; }
  b.write("data", o); b.writeUInt32LE(opts.dataSize ?? data, o + 4);
  return new Uint8Array(b);
};

test("voz: el modelo por defecto es Gemini 3.8 Flash TTS y el retirado se sustituye", () => {
  assert.equal(DEFAULT_MODELS.tts, "tts-gemini-3-8-flash");
  assert.deepEqual(resolveModel("tts-gemini-3-1-flash"), { model: "tts-gemini-3-8-flash", retiredFrom: "tts-gemini-3-1-flash" });
  assert.deepEqual(resolveModel("tts-gemini-3-8-flash"), { model: "tts-gemini-3-8-flash", retiredFrom: null });
  for (const [old, r] of Object.entries(RETIRED_MODELS)) assert.ok(!(r.replacement in RETIRED_MODELS), `${old}: el sustituto no puede estar retirado`);
});

test("voz: se pide WAV a Gemini 3.8 (el único formato que admite) y MP3 al resto", () => {
  assert.equal(ttsFormat("tts-gemini-3-8-flash"), "wav");
  assert.ok(GEMINI_38.model_spec!.supported_formats!.includes(ttsFormat(DEFAULT_MODELS.tts)));
  assert.equal(ttsFormat("tts-kokoro"), "mp3");
});

test("voz: todas las voces del catálogo de Kascai existen en Gemini 3.8 (las parejas conservan su voz)", () => {
  assert.equal(KASCAI_VOICES.length, 8);
  for (const v of KASCAI_VOICES) assert.ok(GEMINI_38.model_spec!.voices!.includes(v), `falta ${v}`);
});

test("audio: tipo por los bytes y duración real de un WAV (límite de 20 s)", () => {
  assert.equal(sniffAudioMime(wav(1), "application/octet-stream"), "audio/wav");
  assert.equal(sniffAudioMime(new Uint8Array([0xff, 0xfb, 0x90, 0x64]), null), "audio/mpeg");
  assert.equal(sniffAudioMime(new Uint8Array([0x49, 0x44, 0x33, 4]), null), "audio/mpeg");
  assert.equal(sniffAudioMime(new Uint8Array([1, 2, 3]), "audio/wav; codecs=1"), "audio/wav");
  assert.equal(audioExt("audio/wav"), "wav");
  assert.equal(audioExt("audio/mpeg"), "mp3");
  assert.equal(wavDurationSeconds(wav(12.5)), 12.5);
  assert.equal(audioDurationSeconds(wav(21), "audio/wav"), 21);
  assert.equal(wavDurationSeconds(wav(3, { extraChunk: true })), 3, "salta bloques intermedios");
  assert.equal(wavDurationSeconds(wav(2, { dataSize: 0xffffffff })), 2, "tamaño de flujo: usa los bytes recibidos");
  assert.equal(wavDurationSeconds(wav(2, { dataSize: 0 })), 2);
  assert.equal(wavDurationSeconds(new Uint8Array(60)), null);
});

test("coste estimado por nota: Gemini 3.8 a 56,25 $ por millón de caracteres", () => {
  assert.equal(GEMINI_38.model_spec!.pricing!.input!.usd, 56.25);
  assert.equal(ttsCost("tts-gemini-3-8-flash", 300), 0.016875); // nota máxima (~20 s)
  assert.equal(ttsCost("tts-gemini-3-8-flash", 150), 0.008438); // nota típica
});

test("retiradas: cabeceras x-venice-deprecated", () => {
  const h = new Map([["x-venice-deprecated", "true"], ["x-venice-deprecated-replacement", "tts-nuevo"], ["x-venice-model-deprecation-date", "2027-01-15"], ["x-venice-model-deprecation-warning", "aviso"]]);
  assert.deepEqual(deprecationFromHeaders((n) => h.get(n) ?? null), { deprecated: true, replacement: "tts-nuevo", date: "2027-01-15", warning: "aviso" });
  assert.equal(deprecationFromHeaders(() => null), null);
});

test("retiradas: comprobación del catálogo (lo que habría detectado el 18-12-2026)", () => {
  const cfg = { tts: "tts-gemini-3-1-flash" };
  const [gone] = checkModels([GEMINI_38], cfg, { voices: KASCAI_VOICES });
  assert.equal(gone.level, "error");
  assert.match(gone.message, /retirado el 2026-12-18; sustituto: tts-gemini-3-8-flash/);

  assert.deepEqual(checkModels([GEMINI_38], { tts: DEFAULT_MODELS.tts }, { voices: KASCAI_VOICES }).map((c) => c.level), ["ok"]);

  const levels = (m: CatalogModel, extra: Partial<Parameters<typeof checkModels>[2]> = {}) =>
    checkModels([m], { tts: m.id }, { voices: KASCAI_VOICES, ...extra }).map((c) => `${c.level}:${c.message}`);
  const spec = GEMINI_38.model_spec!;
  assert.match(levels({ ...GEMINI_38, model_spec: { ...spec, deprecation: { date: "2027-01-15", replacement: "tts-x" } } })[0], /^warn:retirada programada el 2027-01-15; sustituto: tts-x/);
  assert.match(levels({ ...GEMINI_38, model_spec: { ...spec, offline: true } })[0], /^error:fuera de servicio/);
  assert.match(levels({ ...GEMINI_38, model_spec: { ...spec, voices: spec.voices!.filter((v) => v !== "Sulafat") } })[0], /^error:faltan voces: Sulafat/);
  assert.match(levels({ ...GEMINI_38, model_spec: { ...spec, supported_formats: ["mp3"] } })[0], /^error:no admite wav/);
  // gemma-4-uncensored: retirado el 2026-12-01 y servido por GLM 5.3 Flash Uncensored. Aviso (decisión pendiente), y
  // error si el modelo que lo sirve también desaparece.
  const glm: CatalogModel = { id: "glm-5-3-flash-uncensored", model_spec: {} };
  const routed = checkModels([glm], { chat: "gemma-4-uncensored" })[0];
  assert.equal(routed.level, "warn");
  assert.match(routed.message, /retirado el 2026-12-01; Venice lo sirve con glm-5-3-flash-uncensored/);
  assert.equal(checkModels([], { chat: "gemma-4-uncensored" })[0].level, "error");
  assert.equal(resolveModel("gemma-4-uncensored").model, "gemma-4-uncensored", "no se cambia el modelo de conversación sin autorización");
  assert.match(checkModels([], { chat: "otro" })[0].message, /no existe/);
});
