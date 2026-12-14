import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanTranscript, deniesVoiceNotes, stripVoiceDenial, toSpokenText, voiceFailureNotice } from "../../src/lib/voice/text.ts";
import { buildSystemPrompt } from "../../src/lib/persona.ts";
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

test("aviso de fallo de voz: breve, sin repetir motivos internos, dice que responde por escrito y que no se cobra", () => {
  const n = voiceFailureNotice("Sandy");
  assert.match(n, /nota de voz de Sandy/);
  assert.match(n, /por escrito/);
  assert.match(n, /no se ha cobrado/);
  assert.ok(n.length <= 110, `demasiado largo (${n.length})`);
  assert.doesNotMatch(n, /proveedor|política|rechazad|servicio de voz/);
});

test("intención: audio solo si se pide expresamente; conversación normal, solo texto", () => {
  for (const t of ["Mándame un audio", "¿Me mandas una nota de voz?", "Quiero oír tu voz", "audio porfa", "Respóndeme con tu voz"]) assert.equal(wantsSpokenReply(t), true, t);
  for (const t of ["Hola, ¿qué tal?", "El audio de la película era malo", "No me mandes audios, prefiero leer", "Cuéntame tu día"]) assert.equal(wantsSpokenReply(t), false, t);
});

test("intención (incidente 2026-12-14): «Voz», «Tu voz», «Quiero escucharte», «Déjame oírte», «Háblame»… piden audio", () => {
  const yes = ["Quiero oír tu voz", "Voz", "voz", "¿Voz?", "Voz 🥺", "Tu voz", "tu voz porfa", "Quiero escucharte", "Déjame oírte", "Me gustaría oír tu voz", "Háblame", "Mándamelo por audio", "Por audio", "Quiero oírte", "Quiero escuchar tu voz", "Quiero oír tu voz 😊", "Me encantaría oírte un ratito", "Quiero tu voz", "Nota de voz, por favor", "Un mensaje de voz?", "Quiero oír tu voz".normalize("NFD")];
  const no = ["tu voz es bonita", "háblame de tu día", "no puedo escucharte ahora", "no quiero oír tu voz", "me gusta tu voz cuando escribes así", "¿Qué tal la voz de tu hermana?", "Perdí la voz ayer", "Mándame una foto"];
  for (const t of yes) assert.equal(wantsSpokenReply(t), true, t);
  for (const t of no) assert.equal(wantsSpokenReply(t), false, t);
});

test("respuesta que niega la voz: se detecta y, como último recurso, se quita solo esa frase", () => {
  const yes = ["Ay, cariño, no puedo enviarte notas de voz, solo dispongo de mensajes escritos 😊", "Lo siento, no puedo mandarte audios.", "No tengo voz, solo puedo escribir.", "Solo puedo escribirte, mi amor.", "solo tengo mensajes de texto", "No puedo hablarte en voz alta, pero te escribo"];
  const no = ["No puedo esperar a verte", "Me encanta tu voz", "No puedo creer que digas eso", "Solo puedo pensar en ti", "No tengo ganas de dormir", "Escríbeme cuando puedas"];
  for (const t of yes) assert.equal(deniesVoiceNotes(t), true, t);
  for (const t of no) assert.equal(deniesVoiceNotes(t), false, t);
  assert.equal(stripVoiceDenial("Hola cielo. No puedo enviarte audios, lo siento. ¿Qué tal tu día?"), "Hola cielo. ¿Qué tal tu día?");
});

test("prompt: con las notas de voz activadas declara la voz y prohíbe negarla o simular el envío; sin ellas, nada", () => {
  const ch = { name: "Sandy", appearance: "Persona de pelo corto", age: 30 };
  const on = buildSystemPrompt(ch, [], [], { voiceNotes: true });
  assert.match(on, /tienes tu propia voz/);
  assert.match(on, /nunca digas que no puedes enviar audios/);
  assert.match(on, /\[Audio\]/);
  const off = buildSystemPrompt(ch, [], []);
  assert.doesNotMatch(off, /Notas de voz/);
});
