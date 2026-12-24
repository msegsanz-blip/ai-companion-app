import { test } from "node:test";
import assert from "node:assert/strict";
import { INLINE_TAGS, MAX_SPEECH_TAGS, WRAP_TAGS, hasSpeechTags, speechMarkup, stripSpeechTags } from "../../src/lib/voice/speech-tags.ts";
import { toSpokenText } from "../../src/lib/voice/text.ts";
import { spokenReplyRule } from "../../src/lib/voice/spoken-rule.ts";

// Lo que hace la ruta del chat: quita las etiquetas para todo lo visible y prepara el texto para xAI con ellas.
const pipeline = (raw: string, max = 320) => {
  const spoken = toSpokenText(stripSpeechTags(raw), max);
  return { spoken, ...speechMarkup(raw, spoken) };
};

test("solo las etiquetas validadas en español (prueba real de 32 audios)", () => {
  assert.deepEqual([...INLINE_TAGS], ["pause", "sigh", "chuckle", "giggle", "exhale"]);
  assert.deepEqual([...WRAP_TAGS], ["soft", "slow", "emphasis", "lower-pitch"]);
  assert.equal(MAX_SPEECH_TAGS, 4);
});

test("las etiquetas van al audio y el texto visible conserva exactamente las mismas palabras", () => {
  const raw = "Todavía estoy temblando… [sigh] Me ha encantado. <soft>Quédate así, abrazados.</soft> [pause] Dentro de un rato… [chuckle] quiero repetirlo.";
  const r = pipeline(raw);
  assert.equal(r.spoken, "Todavía estoy temblando… Me ha encantado. Quédate así, abrazados. Dentro de un rato… quiero repetirlo.");
  assert.equal(r.text, raw);
  assert.equal(r.tags, 4);
  assert.equal(stripSpeechTags(r.text), r.spoken);
});

test("sin etiquetas: el texto para el audio es el visible, idéntico al de antes", () => {
  for (const raw of ["Hola, cariño. ¿Qué tal el día?", "Te echo de menos 😘 *sonríe*", "Mmm… ven aquí."]) {
    const r = pipeline(raw);
    assert.equal(r.spoken, toSpokenText(raw, 320));
    assert.equal(r.text, r.spoken);
    assert.equal(r.tags, 0);
  }
});

test("etiquetas desconocidas, mal cerradas, anidadas o demasiadas: nunca se envían ni se muestran", () => {
  const cases = [
    "Hola [whisper] cariño <whisper>ven</whisper> aquí.", // fuera de la lista
    "<soft>Sin cerrar, cariño.", // envolvente sin cerrar
    "<soft>Una <slow>dentro</slow> de otra.</soft>", // anidadas
    "Fin sin abrir.</soft>",
    "[pause] Uno. [pause] Dos. [pause] Tres. [pause] Cuatro. [pause] Cinco.", // más de 4
  ];
  for (const raw of cases) {
    const r = pipeline(raw);
    assert.equal(hasSpeechTags(r.spoken), false, raw);
    assert.equal(r.text, r.spoken, raw);
  }
});

test("una etiqueta puntual dentro de una envolvente se quita y la envolvente válida se conserva", () => {
  assert.equal(pipeline("<soft>[pause] Dentro de una envolvente.</soft>").text, "<soft>Dentro de una envolvente.</soft>");
});

test("una etiqueta al final se descarta; si no queda ninguna, va el texto limpio", () => {
  assert.equal(pipeline("Hasta luego, guapo. [chuckle]").text, "Hasta luego, guapo.");
  assert.equal(pipeline("[giggle] Hola. [pause]").text, "[giggle] Hola.");
});

test("acotaciones, emojis y formato se limpian igual en el texto con etiquetas", () => {
  const r = pipeline("*sonríe* [giggle] ¿Te apetece? **Mucho**. <slow>Despacio.</slow> 💋");
  assert.equal(r.spoken, "¿Te apetece? Mucho. Despacio.");
  assert.equal(r.text, "[giggle] ¿Te apetece? Mucho. <slow>Despacio.</slow>");
});

test("si el texto visible se recorta por longitud, el audio va sin etiquetas (mismo contenido que se muestra)", () => {
  const raw = "[sigh] " + "Esta es una frase bastante larga para la nota. ".repeat(10);
  const r = pipeline(raw, 120);
  assert.ok(r.spoken.length <= 121);
  assert.equal(r.text, r.spoken);
});

test("el texto visible nunca contiene etiquetas, por raras que sean", () => {
  for (const raw of ["[laugh] Jaja, qué tonto eres.", "<emphasis>Ven</emphasis> ya.", "[long-pause] Vale.", "<higher-pitch>¡Sí!</higher-pitch>"]) {
    assert.equal(hasSpeechTags(pipeline(raw).spoken), false, raw);
  }
  // Corchetes con mayúsculas o espacios no son etiquetas de voz: los quita `toSpokenText`, como siempre.
  assert.equal(pipeline("Mira [Foto] esto.").spoken, "Mira esto.");
});

test("regla hablada: con xAI ofrece solo las etiquetas permitidas y pide pocas; con Gemini no cambia", () => {
  const xai = spokenReplyRule(240, "xai");
  for (const t of INLINE_TAGS) assert.ok(xai.includes(`[${t}]`));
  for (const t of WRAP_TAGS) assert.ok(xai.includes(`<${t}>`));
  assert.match(xai, /Úsalas poco/);
  assert.match(xai, /sin repetir siempre las mismas ni ponerlas por costumbre/);
  assert.doesNotMatch(xai, /whisper|breath|susurr/);
  const gemini = spokenReplyRule(240, "gemini");
  assert.doesNotMatch(gemini, /\[pause\]|<soft>|etiqueta|Puntúa como hablas/);
  assert.match(gemini, /insinúa en lugar de detallar/);
});

test("tarjeta bloqueada: el texto guardado con etiquetas se recupera igual al desbloquearla; los antiguos, tal cual", () => {
  // Al crear la tarjeta (xAI) se guarda `speech`; al leerla, la app ve `stripSpeechTags(speech)`; al desbloquearla, el
  // TTS recibe `speechMarkup(guardado, toSpokenText(visible))`.
  const raw = "[giggle] ¿Te apetece? Te vendo los ojos… <slow>Parando justo antes.</slow> [pause] Prometido.";
  const { spoken, text: stored } = pipeline(raw);
  const visible = stripSpeechTags(stored);
  assert.equal(visible, spoken);
  assert.equal(speechMarkup(stored, toSpokenText(visible, 320)).text, stored);
  // Mensaje anterior o de Gemini, sin etiquetas: se lee y se locuta exactamente igual que antes.
  const old = "Hola, mi vida. Te echaba de menos.";
  assert.equal(stripSpeechTags(old), old);
  assert.equal(speechMarkup(old, toSpokenText(old, 320)).text, toSpokenText(old, 320));
  // Guardado manipulado o desincronizado (otras palabras): se locuta el texto visible, nunca otro contenido.
  assert.equal(speechMarkup("[sigh] Otro texto distinto.", "Hola, mi vida.").text, "Hola, mi vida.");
});
