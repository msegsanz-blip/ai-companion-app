/**
 * ElevenLabs v4 como tercer proveedor de voz (reversible). Las parejas siguen guardando solo su perfil (`voice_id`):
 * con `NEXT_PUBLIC_VOICE_TTS_PROVIDER=elevenlabs` suenan con las ocho voces aprobadas el 2026-12-24 y la interfaz muestra
 * solo su descripción (sin acento, país ni proveedor). Gemini y xAI no cambian.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ELEVENLABS_VOICES, XAI_VOICES, isLatinVoice, parseTtsProvider, presentVoice, profilesFor, providerVoice, supportsSpeechTags, voiceById, voiceSample, voiceSummary } from "../../src/lib/voice/catalog.ts";
import { spokenReplyRule } from "../../src/lib/voice/spoken-rule.ts";
import { ELEVENLABS_TAGS, speechMarkup, stripSpeechTags } from "../../src/lib/voice/speech-tags.ts";
import { ttsCost } from "../../src/lib/server/costs.ts";
import { ELEVENLABS_TTS_MODEL } from "../../src/lib/venice/models.ts";

const APPROVED: Record<string, string> = {
  KDG2CWzkFgcZz4Vqbu8m: "Dulce",
  "1eHrpOW5l98cxiSRjbzJ": "Alegre",
  Ir1QNHvhaJXbAGhT50w3: "Sensual",
  "9EU0h6CVtEDS6vriwwq5": "Latina",
  W5JElH3dK1UYYAiHH7uh: "Cercano",
  "1MxuWc12WPRxDkgfT3kj": "Sereno",
  o0SveC0zgHFuCsEO3vHR: "Profundo",
  htFfPSZGJwjBv1CL0aMD: "Latino",
};

test("proveedor: elevenlabs solo con su valor exacto; cualquier otro sigue siendo Gemini", () => {
  assert.equal(parseTtsProvider("elevenlabs"), "elevenlabs");
  assert.equal(parseTtsProvider(" ElevenLabs "), "elevenlabs");
  assert.equal(parseTtsProvider("eleven"), "gemini");
  assert.equal(parseTtsProvider("xai"), "xai");
  assert.equal(parseTtsProvider(undefined), "gemini");
  assert.equal(supportsSpeechTags("elevenlabs"), true);
  assert.equal(supportsSpeechTags("xai"), true);
  assert.equal(supportsSpeechTags("gemini"), false);
});

test("las ocho voces aprobadas, con su descripción exacta y sin acento, país ni proveedor en la interfaz", () => {
  assert.deepEqual(Object.fromEntries(Object.entries(ELEVENLABS_VOICES).map(([id, v]) => [id, v.label])), APPROVED);
  const shown = profilesFor("elevenlabs");
  const woman = shown.filter((v) => v.identity === "woman").map((v) => v.label);
  const man = shown.filter((v) => v.identity === "man").map((v) => v.label);
  assert.deepEqual(woman, ["Dulce", "Alegre", "Sensual", "Latina"]);
  assert.deepEqual(man, ["Cercano", "Sereno", "Profundo", "Latino"]);
  for (const v of shown.filter((x) => x.identity !== "nonbinary")) {
    assert.equal(v.description, "", v.id);
    assert.equal(voiceSummary(v), v.label);
    assert.doesNotMatch(`${v.label} ${v.description}`, /españ|latin[oa]a|acento|elevenlabs|méxic|argent/i);
  }
  // Una voz distinta por perfil de Mujer y de Hombre; las tres primeras de España y la cuarta latinoamericana.
  for (const id of ["woman", "man"] as const) {
    const g = shown.filter((v) => v.identity === id);
    assert.equal(new Set(g.map((v) => v.providers.elevenlabs)).size, 4, id);
    assert.deepEqual(g.map((v) => isLatinVoice(v, "elevenlabs")), [false, false, false, true], id);
  }
});

test("reparto por perfil: continuidad con xAI donde coincide la etiqueta y voces latinas fuera del perfil por defecto", () => {
  const map = Object.fromEntries(profilesFor("elevenlabs").map((v) => [v.id, ELEVENLABS_VOICES[v.providers.elevenlabs].label]));
  assert.deepEqual(map, {
    "f-calida": "Dulce", "f-alegre": "Alegre", "f-profunda": "Sensual", "f-serena": "Latina",
    "m-calido": "Cercano", "m-sereno": "Sereno", "m-grave": "Profundo", "m-alegre": "Latino",
    "nb-claro": "Alegre", "nb-suave": "Dulce", "nb-cercano": "Cercano", "nb-sereno": "Sereno",
  });
  for (const id of ["f-alegre", "f-profunda", "m-calido", "m-sereno", "m-grave"]) {
    const v = voiceById(id)!;
    assert.equal(ELEVENLABS_VOICES[v.providers.elevenlabs].label, XAI_VOICES[v.providers.xai].label, id);
  }
  // «No binario» conserva sus etiquetas y reutiliza voces de España.
  for (const v of profilesFor("elevenlabs").filter((x) => x.identity === "nonbinary")) {
    assert.equal(v.label, voiceById(v.id)!.label);
    assert.equal(isLatinVoice(v, "elevenlabs"), false);
    assert.ok(!ELEVENLABS_VOICES[v.providers.elevenlabs].latin, v.id);
  }
});

test("voz real y muestra con ElevenLabs; Gemini y xAI exactamente igual que antes", () => {
  const calida = voiceById("f-calida")!;
  assert.deepEqual(providerVoice(calida, "elevenlabs"), { voice: "KDG2CWzkFgcZz4Vqbu8m" });
  assert.deepEqual(providerVoice(calida, "xai"), { voice: "luna", language: "es-ES" });
  assert.deepEqual(providerVoice(calida, "gemini"), { voice: "Sulafat" });
  assert.equal(voiceSample(calida, "elevenlabs"), "/voices/elevenlabs/KDG2CWzkFgcZz4Vqbu8m.mp3");
  assert.equal(voiceSample(calida, "xai"), "/voices/xai/luna.mp3");
  assert.equal(voiceSample(calida, "gemini"), "/voices/sulafat.mp3");
  assert.equal(presentVoice(calida, "gemini").label, "Cálida");
  assert.equal(presentVoice(calida, "xai").label, "Cálida");
  assert.equal(presentVoice(calida, "elevenlabs").label, "Dulce");
  // Mismos ids en los tres proveedores: nada que migrar.
  for (const p of ["gemini", "xai", "elevenlabs"] as const) assert.deepEqual(profilesFor(p).map((v) => v.id).sort(), profilesFor("gemini").map((v) => v.id).sort());
});

test("regla hablada de ElevenLabs: sin la limitación de Gemini y solo con sus etiquetas", () => {
  const e = spokenReplyRule(220, "elevenlabs");
  assert.doesNotMatch(e, /insinúa|no describas/);
  assert.match(e, /tan explícita o explícito como lo serías por escrito/);
  for (const t of ELEVENLABS_TAGS) assert.ok(e.includes(`[${t}]`), t);
  assert.doesNotMatch(e, /\[pause\]|<soft>|<\/?[a-z]/);
  assert.match(e, /Úsalas poco/);
  assert.match(e, /nunca escribas la risa con letras/);
  // xAI y Gemini no cambian.
  assert.match(spokenReplyRule(220, "xai"), /\[pause\]/);
  assert.doesNotMatch(spokenReplyRule(220, "xai"), /\[warmly\]/);
  assert.match(spokenReplyRule(220, "gemini"), /insinúa en lugar de detallar/);
});

test("etiquetas de ElevenLabs: solo llegan al audio y el texto visible conserva las mismas palabras", () => {
  const raw = "[warmly] Me ha encantado verte. [whispers] Quédate así, conmigo. [laughs]";
  const spoken = stripSpeechTags(raw);
  assert.equal(spoken, "Me ha encantado verte. Quédate así, conmigo.");
  assert.deepEqual(speechMarkup(raw, spoken, "elevenlabs"), { text: raw, tags: 3 });
  // Las etiquetas de xAI no valen con ElevenLabs (y viceversa): se envía el texto limpio.
  const xai = "Me ha encantado verte. <soft>Quédate así, conmigo.</soft> [pause]";
  assert.deepEqual(speechMarkup(xai, stripSpeechTags(xai), "elevenlabs"), { text: stripSpeechTags(xai), tags: 0 });
  assert.equal(speechMarkup(raw, spoken, "xai").tags, 0);
  // Gemini nunca recibe etiquetas.
  assert.deepEqual(speechMarkup(raw, spoken, "gemini"), { text: spoken, tags: 0 });
  // Demasiadas o desconocidas → texto limpio.
  const many = "[warmly] Uno. [softly] Dos. [sighs] Tres. [breathy] Cuatro. [laughs] Cinco.";
  assert.equal(speechMarkup(many, stripSpeechTags(many), "elevenlabs").tags, 0);
  const unknown = "[shouting] Hola, cariño.";
  assert.deepEqual(speechMarkup(unknown, stripSpeechTags(unknown), "elevenlabs"), { text: "Hola, cariño.", tags: 0 });
});

test("coste estimado de Eleven v4: 0,08 $ por 1.000 caracteres (GET /v1/models de ElevenLabs)", () => {
  assert.equal(ELEVENLABS_TTS_MODEL, "eleven_v4");
  assert.equal(ttsCost("eleven_v4", 1000), 0.08);
  assert.equal(ttsCost("eleven_v4", 250), 0.02);
  assert.equal(ttsCost("tts-xai-v1", 1_000_000), 18.75);
});

test("muestras de ElevenLabs: una por voz aprobada, MP3 reales con la misma frase neutra", async () => {
  const { existsSync, readFileSync } = await import("node:fs");
  const shown = profilesFor("elevenlabs");
  assert.equal(new Set(shown.map((v) => voiceSample(v, "elevenlabs"))).size, 8);
  for (const v of shown) {
    const f = `public${voiceSample(v, "elevenlabs")}`;
    assert.ok(existsSync(f), f);
    const b = readFileSync(f);
    assert.ok(b.subarray(0, 3).toString("latin1") === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0), f);
    assert.ok(b.length > 30_000, `${f}: demasiado pequeño`);
  }
});
