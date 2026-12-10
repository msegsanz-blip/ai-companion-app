import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanTranscript, toSpokenText, voiceFailureNotice } from "../../src/lib/voice/text.ts";
import { wantsSpokenReply } from "../../src/lib/voice/intent.ts";

test("transcripción: «Gracias. Gracias.» inventado al final se quita; el resto del mensaje se conserva", () => {
  assert.deepEqual(cleanTranscript("Hola, ¿qué tal tu día? Mándame un audio. Gracias. Gracias."), { text: "Hola, ¿qué tal tu día? Mándame un audio.", removed: true });
  assert.equal(cleanTranscript("Te echo de menos. ¡Gracias! Gracias. gracias").text, "Te echo de menos.");
  assert.equal(cleanTranscript("Cuéntame algo. Gracias por ver el video. Gracias por ver el video.").text, "Cuéntame algo.");
});

test("transcripción: un «gracias» dicho una vez es habla real y se conserva", () => {
  assert.deepEqual(cleanTranscript("Me ha encantado la foto, gracias."), { text: "Me ha encantado la foto, gracias.", removed: false });
  assert.equal(cleanTranscript("Te mandé el libro. Gracias.").text, "Te mandé el libro. Gracias.");
  assert.equal(cleanTranscript("Muchas gracias por escucharme hoy.").text, "Muchas gracias por escucharme hoy.");
});

test("transcripción: solo relleno o créditos de subtítulos → vacía (no se entendió)", () => {
  assert.equal(cleanTranscript("Gracias.").text, "");
  assert.equal(cleanTranscript("¡Gracias por ver el vídeo!").text, "");
  assert.equal(cleanTranscript("Subtítulos realizados por la comunidad de Amara.org").text, "");
  assert.equal(cleanTranscript("Hola guapa. Subtítulos por la comunidad de Amara.org").text, "Hola guapa.");
  assert.equal(cleanTranscript("[Música]").text, "");
});

test("transcripción: una frase repetida en bucle se deja una vez", () => {
  assert.equal(cleanTranscript("Te quiero. Te quiero. Te quiero. Te quiero.").text, "Te quiero. Te quiero.");
});

test("texto hablado: sin acotaciones, emojis ni formato; lo que se dice es lo que se guarda", () => {
  assert.equal(toSpokenText("*sonríe* Hola cariño 😊, ¿cómo estás? **Te echaba de menos** ❤️", 1200), "Hola cariño, ¿cómo estás? Te echaba de menos");
  assert.equal(toSpokenText("Claro [risas] que sí.", 1200), "Claro que sí.");
  assert.equal(toSpokenText("😘💋", 1200), "");
});

test("texto hablado: si se pasa del límite, se corta al final de una frase (nunca a medias)", () => {
  const long = "Primera frase completa. Segunda frase también completa. Tercera frase que ya no cabe en el límite.";
  assert.equal(toSpokenText(long, 60), "Primera frase completa. Segunda frase también completa.");
  const noStop = "palabra ".repeat(40).trim();
  const cut = toSpokenText(noStop, 50);
  assert.ok(cut.length <= 51 && cut.endsWith("…") && !cut.includes("palabr…"), cut);
});

test("aviso de fallo de voz: dice el motivo, que no hay respuesta escrita en su lugar y que no cuenta", () => {
  const n = voiceFailureNotice("Lucy", "content_policy");
  assert.match(n, /nota de voz de Lucy/);
  assert.match(n, /rechazado/);
  assert.match(n, /No se ha enviado ninguna respuesta escrita/);
  assert.match(voiceFailureNotice("Lucy", "timeout"), /tardado demasiado/);
  assert.match(voiceFailureNotice("Lucy", "upstream"), /no ha respondido correctamente/);
});

test("intención: audio solo si se pide expresamente; conversación normal, solo texto", () => {
  for (const t of ["Mándame un audio", "¿Me mandas una nota de voz?", "Quiero oír tu voz", "audio porfa", "Respóndeme con tu voz"]) assert.equal(wantsSpokenReply(t), true, t);
  for (const t of ["Hola, ¿qué tal?", "El audio de la película era malo", "No me mandes audios, prefiero leer", "Cuéntame tu día"]) assert.equal(wantsSpokenReply(t), false, t);
});
