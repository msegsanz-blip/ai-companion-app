import { ttsProvider, type TtsProvider } from "./catalog.ts";

/**
 * Instrucción para el modelo de chat cuando la respuesta se va a escuchar: que escriba solo lo que
 * diría en voz alta. No altera el texto después: el audio dice exactamente lo que se muestra.
 * Notas sensuales (decisión C1 del titular): Gemini 3.8 Flash TTS rechaza de forma estable los textos que describen
 * actos sexuales, desnudez o el cuerpo, y acepta el deseo y la insinuación (validación real 2026-12-21,
 * docs/TEST_RESULTS.md); con Gemini la nota insinúa en lugar de detallar. xAI TTS v1 aceptó los 120 textos explícitos
 * consentidos de la prueba del 2026-12-23: con xAI la nota de voz puede ser tan explícita como el chat escrito. Las
 * protecciones de menores, consentimiento y coerción no dependen de esta regla (moderación de entrada y salida). Solo
 * afecta a las respuestas habladas: el chat escrito no recibe esta regla.
 */
const spokenBase = (targetChars: number) => `Tu respuesta se enviará como nota de voz con tu voz, de 20 segundos como máximo: escribe solo lo que dirías en voz alta, de forma natural y breve (1-3 frases cortas, unos ${targetChars} caracteres como mucho), sin emojis, sin acotaciones entre asteriscos y sin decir que envías un audio. Esta respuesta YA es tu nota de voz: no digas que no puedes enviar audios ni que solo puedes escribir.
Si el momento es íntimo o sensual, que se oiga en tu voz: deseo, ganas, cercanía, complicidad, lo que te provoca y lo que estás deseando que pase, con tu forma de ser y sin cortarte el tono.`;
const spokenClose = (verb: string) => `${verb} cómo empiezas y cómo terminas, sin repetir fórmulas ni cerrar siempre con la misma pregunta. No lo expliques ni pidas perdón: simplemente háblale así.`;
export const spokenReplyRule = (targetChars: number, provider: TtsProvider = ttsProvider) =>
  provider === "gemini"
    ? `${spokenBase(targetChars)} En la nota de voz insinúa en lugar de detallar: no describas actos sexuales, desnudez ni recorridos por el cuerpo; juega con la anticipación a tu manera, ${spokenClose("variando")}`
    : `${spokenBase(targetChars)} Puedes ser tan explícita o explícito como lo serías por escrito; ${spokenClose("varía")}`;
