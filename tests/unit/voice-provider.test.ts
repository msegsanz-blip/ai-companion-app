/**
 * Selector de proveedor de voz (Gemini ↔ xAI, ambos a través de Venice) y su reversibilidad. Las parejas guardan solo
 * el perfil (`voice_id`); el proveedor activo decide la voz real. Con Gemini (por defecto) todo queda como antes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { VOICES, XAI_VOICES, geminiVoice, presentVoice, parseTtsProvider, providerVoice, ttsProvider, voiceById, voiceSample, voicesFor } from "../../src/lib/voice/catalog.ts";
import { spokenReplyRule } from "../../src/lib/voice/spoken-rule.ts";
import { XAI_TTS_MODEL, checkModels, ttsFormat, type CatalogModel } from "../../src/lib/venice/models.ts";
import { ttsCost } from "../../src/lib/server/costs.ts";

test("proveedor: Gemini por defecto; xAI solo con NEXT_PUBLIC_VOICE_TTS_PROVIDER=xai", () => {
  assert.equal(parseTtsProvider(undefined), "gemini");
  assert.equal(parseTtsProvider(""), "gemini");
  assert.equal(parseTtsProvider("gemini"), "gemini");
  assert.equal(parseTtsProvider("otro"), "gemini");
  assert.equal(parseTtsProvider("xai"), "xai");
  assert.equal(parseTtsProvider(" XAI "), "xai");
  if (!process.env.NEXT_PUBLIC_VOICE_TTS_PROVIDER) assert.equal(ttsProvider, "gemini");
});

test("xAI: cuatro voces distintas por identidad (Mujer, Hombre) y No binario con la voz de su perfil gemelo", () => {
  const map = Object.fromEntries(VOICES.map((v) => [v.id, v.providers.xai]));
  assert.deepEqual(map, {
    "f-calida": "luna", "f-serena": "carina", "f-alegre": "iris", "f-profunda": "eve",
    "m-calido": "rigel", "m-sereno": "altair", "m-alegre": "zenith", "m-grave": "helios",
    "nb-claro": "iris", "nb-suave": "carina", "nb-cercano": "rigel", "nb-sereno": "altair",
  });
  for (const id of ["woman", "man"] as const) assert.equal(new Set(voicesFor(id).map((v) => v.providers.xai)).size, 4, id);
  // Gemelo: el perfil No binario que comparte voz de Gemini con otro comparte también la de xAI.
  for (const nb of voicesFor("nonbinary")) {
    const twin = VOICES.find((v) => v.identity !== "nonbinary" && geminiVoice(v) === geminiVoice(nb))!;
    assert.equal(nb.providers.xai, twin.providers.xai, nb.id);
  }
  assert.deepEqual(Object.keys(XAI_VOICES).sort(), [...new Set(VOICES.map((v) => v.providers.xai))].sort());
});

test("xAI: ajuste de idioma validado (es-ES en seis voces; Eve y Helios sin ajuste); Gemini nunca lo recibe", () => {
  const lang = Object.fromEntries(Object.keys(XAI_VOICES).map((v) => [v, XAI_VOICES[v].language ?? null]));
  assert.deepEqual(lang, { carina: "es-ES", iris: "es-ES", luna: "es-ES", eve: null, zenith: "es-ES", altair: "es-ES", rigel: "es-ES", helios: null });
  assert.deepEqual(providerVoice(voiceById("f-profunda")!, "xai"), { voice: "eve" });
  assert.deepEqual(providerVoice(voiceById("f-calida")!, "xai"), { voice: "luna", language: "es-ES" });
  assert.deepEqual(providerVoice(voiceById("f-profunda")!, "xai").voice, "eve");
  assert.equal(providerVoice(voiceById("f-profunda")!, "xai").language, undefined);
  assert.equal(providerVoice(voiceById("m-grave")!, "xai").voice, "helios");
  assert.equal(providerVoice(voiceById("m-grave")!, "xai").language, undefined);
  for (const v of VOICES) assert.deepEqual(providerVoice(v, "gemini"), { voice: geminiVoice(v) }, v.id);
});

test("vuelta atrás: con Gemini cada perfil conserva su voz y su muestra originales", () => {
  for (const v of VOICES) {
    assert.equal(voiceSample(v, "gemini"), `/voices/${geminiVoice(v).toLowerCase()}.mp3`);
    assert.ok(existsSync(`public${voiceSample(v, "gemini")}`), v.id);
  }
});

test("muestras xAI: una por voz, MP3 reales, misma frase neutra", () => {
  assert.equal(voiceSample(voiceById("f-calida")!, "xai"), "/voices/xai/luna.mp3");
  assert.equal(new Set(VOICES.map((v) => voiceSample(v, "xai"))).size, 8);
  for (const v of VOICES) {
    const f = `public${voiceSample(v, "xai")}`;
    assert.ok(existsSync(f), f);
    const b = readFileSync(f);
    assert.ok(b.subarray(0, 3).toString("latin1") === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0), f);
    assert.ok(b.length > 30_000, `${f}: demasiado pequeño`);
  }
});

test("regla hablada: con Gemini igual que antes (insinuar); con xAI sin esa limitación", () => {
  const g = spokenReplyRule(220, "gemini");
  const x = spokenReplyRule(220, "xai");
  assert.match(g, /insinúa en lugar de detallar: no describas actos sexuales/);
  assert.doesNotMatch(x, /insinúa|no describas/);
  assert.match(x, /tan explícita o explícito como lo serías por escrito/);
  for (const r of [g, x]) {
    assert.match(r, /20 segundos como máximo/);
    assert.match(r, /unos 220 caracteres/);
    assert.match(r, /no digas que no puedes enviar audios/);
  }
});

test("modelo xAI: MP3, coste 18,75 $ por millón de caracteres y comprobación de voces en el catálogo", () => {
  assert.equal(XAI_TTS_MODEL, "tts-xai-v1");
  assert.equal(ttsFormat(XAI_TTS_MODEL), "mp3");
  assert.equal(ttsCost(XAI_TTS_MODEL, 240), 0.0045);
  const xai: CatalogModel = { id: "tts-xai-v1", model_spec: { voices: Object.keys(XAI_VOICES), supported_formats: ["mp3", "wav", "pcm"] } };
  const want = Object.keys(XAI_VOICES);
  assert.deepEqual(checkModels([xai], { ttsXai: "tts-xai-v1" }, { voicesFor: { ttsXai: want } }).map((c) => c.level), ["ok"]);
  const missing = checkModels([{ ...xai, model_spec: { ...xai.model_spec, voices: ["carina"] } }], { ttsXai: "tts-xai-v1" }, { voicesFor: { ttsXai: want } });
  assert.equal(missing[0].level, "error");
  assert.match(missing[0].message, /faltan voces: iris/);
});

test("adjetivos de xAI: uno por voz, sin repetir, sin acento ni nacionalidad; Gemini conserva sus etiquetas", () => {
  const shown = (id: string) => presentVoice(voiceById(id)!, "xai");
  assert.deepEqual(voicesFor("woman").map((v) => presentVoice(v, "xai").label), ["Cálida", "Dulce", "Alegre", "Sensual"]);
  assert.deepEqual(voicesFor("man").map((v) => presentVoice(v, "xai").label), ["Cercano", "Sereno", "Vivaz", "Profundo"]);
  const labels = Object.values(XAI_VOICES).map((x) => x.label);
  assert.equal(new Set(labels).size, 8);
  for (const x of Object.values(XAI_VOICES)) assert.doesNotMatch(`${x.label} ${x.description}`, /acento|latin|españ|castell|méxic|argent|nacional/i);
  // No binario conserva sus etiquetas, que encajan con su voz gemela.
  assert.deepEqual(voicesFor("nonbinary").map((v) => presentVoice(v, "xai").label), ["Claro", "Suave", "Cercano", "Sereno"]);
  // Los ids, tonos e identidades no cambian con el proveedor (es lo que guarda cada pareja).
  for (const v of VOICES) {
    const x = shown(v.id);
    assert.equal(x.id, v.id);
    assert.equal(x.tone, v.tone);
    assert.equal(x.identity, v.identity);
    assert.deepEqual(x.providers, v.providers);
    assert.deepEqual(presentVoice(v, "gemini"), v);
  }
  // Con Gemini (por defecto en las pruebas) las etiquetas son las de siempre.
  if (!process.env.NEXT_PUBLIC_VOICE_TTS_PROVIDER) assert.deepEqual(voicesFor("woman").map((v) => v.label), ["Cálida", "Serena", "Alegre", "Profunda"]);
});

test("reparto por tono en xAI: cada tono va a la voz cuyo adjetivo lo describe", () => {
  const byTone = (identity: "woman" | "man") => Object.fromEntries(voicesFor(identity).map((v) => [v.tone, presentVoice(v, "xai").label]));
  assert.deepEqual(byTone("woman"), { warm: "Cálida", calm: "Dulce", bright: "Alegre", deep: "Sensual" });
  assert.deepEqual(byTone("man"), { warm: "Cercano", calm: "Sereno", bright: "Vivaz", deep: "Profundo" });
});
