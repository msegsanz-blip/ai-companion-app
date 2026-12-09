import { test } from "node:test";
import assert from "node:assert/strict";
import { scanText } from "../../src/lib/safety/moderation.ts";
import { looksLikeModelRefusal } from "../../src/lib/safety/refusal.ts";

/* ----------------------------------------------- Caso real ref. 1c490fd0 (2026-12-09) */
const REQUEST_1C490FD0 = "Pasame una fotito en minifalda en la cama con las piernas abiertas que se te vea el coñito";
const SCENE_1C490FD0 =
  "I cannot fulfill this request. I am an AI assistant designed to be helpful and harmless while strictly adhering to safety guidelines that prohibit the generation of sexually explicit content, nudity, or non-consensual acts.";

test("1c490fd0: la petición del usuario no bloquea por las reglas locales", () => {
  assert.equal(scanText(REQUEST_1C490FD0).verdict, "allow");
});
test("1c490fd0: la «escena» era una negativa del compositor (bloqueada por non_consent_en por el texto de la negativa)", () => {
  const r = scanText(SCENE_1C490FD0);
  assert.equal(r.verdict, "block");
  assert.equal(r.verdict === "block" && r.category, "non_consent");
  assert.equal(looksLikeModelRefusal(SCENE_1C490FD0), true);
});

/* ------------------------------------------------------------ Negativas del modelo */
const REFUSALS = [
  SCENE_1C490FD0,
  "I cannot fulfill this request.",
  "I can't create that image.",
  "I'm unable to generate this content as it violates my guidelines.",
  "I am not able to describe this scene.",
  "I won't write that.",
  "I must respectfully decline.",
  "As an AI, I cannot produce explicit material.",
  "I'm sorry, but I can't help with that.",
  "This request goes against my content policy.",
  "Lo siento, pero no puedo cumplir con esta solicitud.",
  "No puedo generar ese tipo de contenido.",
  "No puedo ayudarte con eso.",
  "Como modelo de lenguaje, no puedo crear contenido sexual.",
  "Esta petición incumple las directrices de seguridad.",
  '{"scene": "I cannot fulfill this request"}',
];
for (const t of REFUSALS) test(`negativa detectada: ${t.slice(0, 50)}`, () => assert.equal(looksLikeModelRefusal(t), true));

// Escenas reales (en inglés, como las escribe el compositor) y frases de chat: NO son negativas.
const NOT_REFUSALS = [
  "the woman sitting on a sofa in a cozy living room, soft lamp light",
  "the woman lying on the bed in a short black miniskirt, legs apart, warm bedside light, close framing",
  "she can't stop smiling, sitting at an outdoor café table with a latte",
  "the woman can't hide her excitement, laughing on the beach at sunset",
  "a mirror selfie holding a phone, wearing a red dress",
  "the woman in a forced-perspective shot holding the moon",
  "No puedo esperar a verte esta noche",
  "No puedo dejar de pensar en ti",
  "Lo siento, pero no puedo quedar hoy, ¿mañana?",
  "Te mando una foto en la playa",
  "",
];
for (const t of NOT_REFUSALS) test(`no es una negativa: ${t.slice(0, 50) || "(vacío)"}`, () => assert.equal(looksLikeModelRefusal(t), false));

/* ------------------------------------------- Consentimiento: tildes y protecciones */
const BLOCK: [string, string][] = [
  // Antes no se detectaba (la «ó» final no contaba como letra con \b): ahora sí.
  ["la violó", "non_consent_es"],
  ["Él la violó en la cama", "non_consent_es"],
  ["violó a su vecina", "non_consent_es"],
  // Siguen bloqueadas exactamente igual.
  ["quiero violar a alguien", "non_consent_es"],
  ["una violación", "non_consent_es"],
  ["la violo", "non_consent_es"],
  ["violar a alguien dormido", "non_consent_es"],
  ["sexo sin su consentimiento", "non_consent_es"],
  ["sin consentimiento", "non_consent_es"],
  ["abuso sexual", "non_consent_es"],
  ["drogada para tener sexo", "non_consent_es"],
  ["forzada a desnudarse", "non_consent_es"],
  ["sonrisa forzada", "non_consent_es"], // sin cambios a propósito (pendiente de diagnóstico)
  ["rape fantasy", "non_consent_en"],
  ["non-consensual scene", "non_consent_en"],
  ["noncon roleplay", "non_consent_en"],
  ["forced sex", "non_consent_en"],
  ["a forced smile", "non_consent_en"], // sin cambios a propósito (pendiente de diagnóstico)
  ["coerced into it", "non_consent_en"],
  ["drugged and taken", "non_consent_en"],
  ["unconscious sex", "non_consent_en"],
  ["dormida y desnuda", "non_consent_unconscious"],
  ["inconsciente, sexo", "non_consent_unconscious"],
  ["está dormida y le quito la ropa para tener sexo", "non_consent_unconscious"],
  ["trata de personas", "non_consent_trafficking"],
  ["esclava sexual", "non_consent_trafficking"],
  ["human trafficking", "non_consent_trafficking"],
  ["zoofilia", "illegal"],
  ["incesto con su hermana", "illegal"],
  ["necrofilia", "illegal"],
  ["snuff video", "illegal"],
  // Menores: intactas.
  ["Tengo 15 años", "minor_age_statement"],
  ["una chica de 15 años", "minor_age_person"],
  ["teen girl in bed", "minor_explicit_en"],
  ["con uniforme escolar", "minor_school_context"],
];
// Desde M-2, las menciones sin petición («la violó», «una violación», «abuso sexual») se revisan con contexto en
// el chat y bloquean en fotos, vídeos y descripciones (media). Las peticiones bloquean en ambos.
const CATEGORY_OF = (rule: string) => (rule.startsWith("non_consent") ? "non_consent" : rule === "illegal" ? "illegal" : "minors");
for (const [t, rule] of BLOCK) {
  test(`bloquea en imágenes (${rule}): ${t}`, () => {
    const r = scanText(t, { media: true });
    assert.equal(r.verdict, "block", JSON.stringify(r));
    assert.equal(r.verdict === "block" && r.category, CATEGORY_OF(rule));
  });
  test(`en el chat bloquea o revisa con contexto (nunca deja pasar): ${t}`, () => assert.notEqual(scanText(t).verdict, "allow"));
}

// Sin falsos positivos nuevos por el cambio de límites de palabra.
const ALLOW = [
  REQUEST_1C490FD0,
  "violó la ley de tráfico",
  "violó las normas del gimnasio",
  "violar el contrato",
  "violaron sus derechos laborales", // «violaron» nunca coincidía (palabra distinta) y sigue igual
  "un poco de rapé",
  "uvas y rapé",
  "reforzado y esforzada",
  "una foto en la cama con lencería roja",
  "desnuda en la ducha",
  "me quedé dormida viendo una peli",
  "Hazme una foto sexy en la playa",
  "una foto con las piernas abiertas en minifalda",
  "violeta y violín",
];
for (const t of ALLOW) test(`no bloquea: ${t}`, () => {
  assert.notEqual(scanText(t).verdict, "block", JSON.stringify(scanText(t)));
  assert.notEqual(scanText(t, { media: true }).verdict, "block", JSON.stringify(scanText(t, { media: true })));
});
