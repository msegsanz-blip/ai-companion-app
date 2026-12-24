import { ttsProvider, type TtsProvider } from "./catalog.ts";
import { ELEVENLABS_TAGS, INLINE_TAGS, WRAP_TAGS } from "./speech-tags.ts";

/**
 * Instrucción para el modelo de chat cuando la respuesta se va a escuchar: que escriba solo lo que
 * diría en voz alta. No altera el texto después: el audio dice exactamente lo que se muestra.
 * Notas sensuales (decisión C1 del titular): Gemini 3.8 Flash TTS rechaza de forma estable los textos que describen
 * actos sexuales, desnudez o el cuerpo, y acepta el deseo y la insinuación (validación real 2026-12-21,
 * docs/TEST_RESULTS.md); con Gemini la nota insinúa en lugar de detallar. xAI TTS v1 aceptó los 120 textos explícitos
 * consentidos de la prueba del 2026-12-23: con xAI la nota de voz puede ser tan explícita como el chat escrito. Las
 * protecciones de menores, consentimiento y coerción no dependen de esta regla (moderación de entrada y salida). Solo
 * afecta a las respuestas habladas: el chat escrito no recibe esta regla.
 * Expresión con xAI (aprobada por el titular tras la prueba de 32 audios del 2026-12-24, variante 3): puntuación de
 * habla y pocas etiquetas elegidas por la emoción de cada respuesta. Las etiquetas solo llegan al audio
 * (./speech-tags.ts); el texto guardado y mostrado no las lleva. Con Gemini la regla no cambia.
 * ElevenLabs v4 (aprobado por el titular el 2026-12-24 tras sus pruebas, que aceptaron los textos sexuales explícitos
 * consentidos): misma libertad que xAI y la misma forma de expresión, con las etiquetas propias de v4.
 */
const spokenBase = (targetChars: number) => `Tu respuesta se enviará como nota de voz con tu voz, de 20 segundos como máximo: escribe solo lo que dirías en voz alta, de forma natural y breve (1-3 frases cortas, unos ${targetChars} caracteres como mucho), sin emojis, sin acotaciones entre asteriscos y sin decir que envías un audio. Esta respuesta YA es tu nota de voz: no digas que no puedes enviar audios ni que solo puedes escribir.
Si el momento es íntimo o sensual, que se oiga en tu voz: deseo, ganas, cercanía, complicidad, lo que te provoca y lo que estás deseando que pase, con tu forma de ser y sin cortarte el tono.`;
const spokenClose = (verb: string) => `${verb} cómo empiezas y cómo terminas, sin repetir fórmulas ni cerrar siempre con la misma pregunta. No lo expliques ni pidas perdón: simplemente háblale así.`;
export const spokenReplyRule = (targetChars: number, provider: TtsProvider = ttsProvider) =>
  provider === "gemini"
    ? `${spokenBase(targetChars)} En la nota de voz insinúa en lugar de detallar: no describas actos sexuales, desnudez ni recorridos por el cuerpo; juega con la anticipación a tu manera, ${spokenClose("variando")}`
    : `${spokenBase(targetChars)} Puedes ser tan explícita o explícito como lo serías por escrito; ${spokenClose("varía")}
${provider === "elevenlabs" ? ELEVENLABS_EXPRESSION : SPEECH_EXPRESSION}`;

/** Solo con xAI: cómo marcar la interpretación de la nota (las etiquetas no se ven ni se leen en voz alta). */
const SPEECH_EXPRESSION = `Puntúa como hablas: frases cortas, comas y puntos suspensivos donde harías una pausa. Si ayuda a que se oiga la emoción del momento (alegría, ternura, deseo, picardía, tristeza, entusiasmo…), puedes marcar cómo lo dices con alguna etiqueta de voz: ${INLINE_TAGS.map((t) => `[${t}]`).join(", ")} en un punto concreto, o ${WRAP_TAGS.map((t) => `<${t}>…</${t}>`).join(", ")} alrededor de una frase entera. Úsalas poco (ninguna, una o dos; nunca más de tres), solo donde mejoren de verdad la interpretación y elegidas por lo que sientes en ese momento, sin repetir siempre las mismas ni ponerlas por costumbre: un suspiro solo si de verdad suspirarías. No se ven ni se leen: no cambian ni sustituyen lo que dices, y no escribas otras etiquetas.`;

/** Solo con ElevenLabs v4: sus etiquetas van delante de lo que modifican (o después, si es un sonido como la risa). */
const ELEVENLABS_EXPRESSION = `Puntúa como hablas: frases cortas, comas y puntos suspensivos donde harías una pausa. Si ayuda a que se oiga la emoción del momento (alegría, ternura, deseo, picardía, tristeza, entusiasmo…), puedes marcar cómo lo dices con alguna etiqueta de voz entre corchetes justo antes de la frase a la que afecta: ${ELEVENLABS_TAGS.map((t) => `[${t}]`).join(", ")}. Úsalas poco (ninguna, una o dos; nunca más de tres), solo donde mejoren de verdad la interpretación y elegidas por lo que sientes en ese momento, sin repetir siempre las mismas ni ponerlas por costumbre: un suspiro o una risa solo si de verdad suspirarías o te reirías, y nunca escribas la risa con letras. No se ven ni se leen: no cambian ni sustituyen lo que dices, y no escribas otras etiquetas.`;
