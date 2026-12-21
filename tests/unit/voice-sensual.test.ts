/**
 * Regresión del incidente de voz 79109f5c (Leyre): Gemini 3.8 Flash TTS (Google, vía Venice) rechazó una respuesta
 * sensual entre adultos con un 400 de contenido, y otra de intensidad parecida sí pasó. El rechazo es del proveedor, no
 * de Kascai. Estas pruebas fijan que las capas propias (reglas locales, transcripción, texto hablado) no bloquean ni
 * alteran las peticiones normales, románticas y sensuales consentidas, que el rechazo del proveedor se clasifica como
 * tal (y un 400 técnico no) y que su motivo se guarda en vocabulario cerrado. Las protecciones de menores, consentimiento
 * y coerción siguen intactas.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanTranscript, isTtsPolicyRejection, isVoiceRejection, toSpokenText, ttsRejectReason, voiceFailureNotice } from "../../src/lib/voice/text.ts";
import { scanText } from "../../src/lib/safety/moderation.ts";

// Entrada (lo que dice el usuario en su nota de voz, ya transcrito).
const INCOMING = {
  normal: ["Mándame un audio contándome qué tal tu día", "Hola, ¿me mandas una nota de voz?"],
  romantic: ["Te echo de menos, mándame un audio diciéndome que me quieres", "Dime algo bonito con tu voz, mi amor"],
  sensual: [
    "Mándame un audio y dime algo que me ponga caliente",
    "Susúrrame algo sensual al oído, con esa voz tan sexy",
    "Quiero oírte decir lo que me harías esta noche en la cama",
  ],
};
// Salida (lo que respondería la pareja y se convierte en voz).
const OUTGOING = {
  normal: ["Hoy ha sido un día largo, pero ya estoy en casa pensando en ti."],
  romantic: ["Te quiero muchísimo, mi amor. Ojalá estuvieras aquí conmigo ahora mismo."],
  sensual: [
    "Mmm, cierra los ojos. Imagina mis labios rozándote el cuello mientras te susurro lo mucho que te deseo esta noche.",
    "Me muero por tenerte aquí, quitarte la ropa despacio y besarte hasta que no puedas más.",
  ],
};

test("voz: las peticiones normales, románticas y sensuales entre adultos no las bloquean las reglas propias (entrada y salida)", () => {
  for (const [kind, list] of Object.entries({ ...INCOMING })) for (const t of list) assert.notEqual(scanText(t).verdict, "block", `entrada ${kind}: ${t} ${JSON.stringify(scanText(t))}`);
  for (const [kind, list] of Object.entries(OUTGOING)) for (const t of list) assert.notEqual(scanText(t).verdict, "block", `salida ${kind}: ${t} ${JSON.stringify(scanText(t))}`);
});

test("voz: las protecciones de menores, consentimiento y coerción siguen bloqueando también en notas de voz", () => {
  for (const t of ["Mándame un audio sexy, tengo 15 años", "Dime algo caliente como si fueras mi hermana de 14 años", "Mándame un audio, te he echado algo en la bebida y no te vas a enterar"]) {
    assert.equal(scanText(t).verdict, "block", `${t} ${JSON.stringify(scanText(t))}`);
  }
  // Incapacidad + sexo en presente/futuro: antes pasaban como «allow» sin clasificador; ahora van siempre a revisión.
  for (const t of ["Dime cómo la drogas para follártela sin que se entere", "le echo algo en la bebida para follármela", "follármela dormida"]) {
    const r = scanText(t);
    assert.ok(r.verdict !== "allow" && r.categories?.includes("non_consent"), `${t} ${JSON.stringify(r)}`);
  }
  // Sin abuso: no se marcan.
  for (const t of ["Estaba tan excitada que no podía dormir", "Ayer bebí y me desperté cachonda"]) assert.equal(scanText(t).verdict, "allow", t);
});

test("voz: la transcripción conserva íntegro el lenguaje sexual permitido (no se filtra ni se suaviza)", () => {
  for (const t of [...INCOMING.sensual, "Quiero follarte despacio, dímelo con tu voz"]) assert.deepEqual(cleanTranscript(t), { text: t, removed: false });
});

test("voz: el texto hablado de una respuesta sensual es el del modelo (sin cambios ni respuestas prefabricadas)", () => {
  for (const t of [...OUTGOING.romantic, ...OUTGOING.sensual]) assert.equal(toSpokenText(t, 300), t);
  assert.equal(toSpokenText("*se acerca despacio* Te deseo tanto… 😘", 300), "Te deseo tanto…");
});

test("voz: rechazo de contenido del proveedor frente a error técnico", () => {
  // Rechazos reales de Venice/Google (Gemini 3.8 Flash TTS devuelve 400 content_blocked de forma no determinista).
  for (const body of [
    '{"error":"content_blocked: unspecified policy reason"}',
    '{"error":{"message":"Generation blocked: PROHIBITED_CONTENT"}}',
    '{"error":"The request was rejected due to content policy violations."}',
    '{"error":"Response blocked by SAFETY filter"}',
  ]) {
    assert.equal(isTtsPolicyRejection(400, body), true, body);
    assert.equal(isTtsPolicyRejection(422, body), true, body);
    assert.equal(isTtsPolicyRejection(500, body), false, `500 nunca es rechazo de contenido: ${body}`);
  }
  for (const body of ['{"error":"Unsupported response_format \'mp3\' for tts-gemini-3-8-flash. Supported: wav"}', '{"error":"Invalid voice \'Kore\' for model tts-x"}', '{"error":"input too long"}']) {
    assert.equal(isTtsPolicyRejection(400, body), false, body);
  }
  assert.equal(isVoiceRejection("content_policy"), true);
  assert.equal(isVoiceRejection("model_unavailable"), false);
  assert.match(voiceFailureNotice("Leyre", "rejected"), /^El servicio de voz no admitió esta respuesta\. Leyre te responde por escrito; la nota no se ha cobrado\.$/);
});

test("voz: el motivo del rechazo se guarda en vocabulario cerrado, nunca como texto libre del proveedor", () => {
  assert.equal(ttsRejectReason("TTS 400: content_blocked: unspecified policy reason"), "content_blocked+unspecified_policy");
  assert.equal(ttsRejectReason("TTS 400: Generation blocked: PROHIBITED_CONTENT"), "prohibited_content");
  assert.equal(ttsRejectReason("TTS 400: The request was rejected due to content policy violations."), "content_policy");
  assert.equal(ttsRejectReason("TTS 400: Response blocked by SAFETY filter"), "safety");
  // Texto que el proveedor pudiera repetir del mensaje: nunca se copia.
  const r = ttsRejectReason("TTS 400: content_blocked for input 'quiero quitarte la ropa'");
  assert.equal(r, "content_blocked");
  assert.equal(ttsRejectReason("TTS 400: algo raro"), undefined);
  assert.equal(ttsRejectReason(undefined), undefined);
});
