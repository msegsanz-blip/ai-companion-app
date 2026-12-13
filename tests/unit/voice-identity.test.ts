import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  IDENTITIES,
  VOICES,
  VOICE_SAMPLE_TEXT,
  geminiVoice,
  identityLabel,
  isIdentity,
  voiceById,
  voiceFitsIdentity,
  voiceFor,
  voiceSample,
  voicesFor,
} from "../../src/lib/voice/catalog.ts";
import { isKnownAppPath } from "../../src/lib/age/public-paths.ts";

test("identidad: tres opciones con etiquetas de la interfaz (nunca «Género»)", () => {
  assert.deepEqual(
    IDENTITIES.map((i) => i.label),
    ["Mujer", "Hombre", "No binario"],
  );
  assert.equal(identityLabel("nonbinary"), "No binario");
  assert.equal(identityLabel(null), null);
  for (const ok of ["woman", "man", "nonbinary"]) assert.ok(isIdentity(ok));
  for (const bad of ["female", "", null, undefined, "Mujer", 1]) assert.equal(isIdentity(bad), false);
});

test("cada identidad ofrece exactamente cuatro voces, con tonos distintos", () => {
  for (const { id } of IDENTITIES) {
    const vs = voicesFor(id);
    assert.equal(vs.length, 4, id);
    assert.equal(new Set(vs.map((v) => v.tone)).size, 4, id);
    assert.ok(vs.every((v) => v.identity === id));
  }
  assert.equal(new Set(VOICES.map((v) => v.id)).size, VOICES.length, "ids únicos");
});

test("los perfiles existentes no cambian (las parejas conservan su voz)", () => {
  const legacy: Record<string, string> = {
    "f-calida": "Sulafat",
    "f-serena": "Vindemiatrix",
    "f-alegre": "Autonoe",
    "f-profunda": "Gacrux",
    "m-calido": "Achird",
    "m-sereno": "Algieba",
    "m-alegre": "Puck",
    "m-grave": "Charon",
  };
  for (const [id, gemini] of Object.entries(legacy)) assert.equal(geminiVoice(voiceById(id)!), gemini, id);
  assert.equal(voiceById("f-calida")!.identity, "woman");
  assert.equal(voiceById("m-grave")!.identity, "man");
});

test("No binario reutiliza voces ya integradas (combinación aprobada)", () => {
  const nb = Object.fromEntries(voicesFor("nonbinary").map((v) => [v.label, geminiVoice(v)]));
  assert.deepEqual(nb, { Claro: "Autonoe", Suave: "Vindemiatrix", Cercano: "Achird", Sereno: "Algieba" });
  const known = new Set(VOICES.filter((v) => v.identity !== "nonbinary").map(geminiVoice));
  assert.ok(Object.values(nb).every((g) => known.has(g)));
});

test("voiceFor y voiceFitsIdentity", () => {
  assert.equal(voiceFor("man", "deep").id, "m-grave");
  assert.equal(voiceFor("nonbinary", "warm").id, "nb-cercano");
  assert.equal(voiceFor("woman").id, voicesFor("woman")[0].id);
  assert.ok(voiceFitsIdentity("f-serena", "woman"));
  assert.equal(voiceFitsIdentity("f-serena", "man"), false);
  assert.equal(voiceFitsIdentity("no-existe", "woman"), false);
  assert.equal(voiceFitsIdentity(undefined, "woman"), false);
});

test("muestras: archivo estático por voz de Gemini, la misma frase neutra, bajo la puerta de edad", () => {
  assert.equal(voiceSample(voiceById("f-calida")!), "/voices/sulafat.mp3");
  assert.equal(voiceSample(voiceById("nb-claro")!), voiceSample(voiceById("f-alegre")!));
  assert.equal(new Set(VOICES.map(voiceSample)).size, 8);
  assert.ok(VOICES.every((v) => /^\/voices\/[a-z]+\.mp3$/.test(voiceSample(v))));
  assert.ok(VOICE_SAMPLE_TEXT.length > 40 && VOICE_SAMPLE_TEXT.length < 90);
  assert.ok(isKnownAppPath("/voices/sulafat.mp3"));
  // Las 8 muestras existen, son MP3 y cada perfil apunta a la de su voz de Gemini.
  for (const v of VOICES) {
    const f = `public${voiceSample(v)}`;
    assert.ok(existsSync(f), f);
    assert.equal(voiceSample(v), `/voices/${geminiVoice(v).toLowerCase()}.mp3`, v.id);
    const head = readFileSync(f).subarray(0, 3);
    assert.ok(head.toString("latin1") === "ID3" || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0), f);
    assert.ok(readFileSync(f).length > 40_000, `${f}: demasiado pequeño`);
  }
});
