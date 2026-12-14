import "server-only";
import { synthesizeSpeech } from "@/lib/venice/client";
import { VeniceError, veniceModels, voiceLimits } from "@/lib/venice/config";
import { assertWithinLimit, recordUsage } from "@/lib/server/usage";
import { logSafety } from "@/lib/safety/log";
import { voiceById, geminiVoice, type VoiceProfile } from "./catalog";
import { legacyVoice } from "./assign";

/**
 * Voz de la pareja: el perfil guardado al crearla. Las parejas creadas antes de existir la voz
 * reciben un perfil determinista a partir de su descripción, así que tampoco cambia entre sesiones.
 */
export function partnerVoice(character: { voiceId?: string; appearance: string }): { profile: VoiceProfile; gemini: string } {
  const profile = voiceById(character.voiceId) ?? legacyVoice(character.appearance);
  return { profile, gemini: geminiVoice(profile) };
}

/** Registro técnico de las notas de voz: sin texto, transcripción ni audio. */
export function logVoice(data: Record<string, unknown>) {
  console.info(JSON.stringify({ event: "voice", ...data }));
}

/** Precio de Gemini TTS en Venice: 187,50 $ por millón de caracteres (solo para el registro de uso). */
const TTS_USD_PER_CHAR = 187.5 / 1e6;

/**
 * Instrucción para el modelo de chat cuando la respuesta se va a escuchar: que escriba solo lo que
 * diría en voz alta. No altera el texto después: el audio dice exactamente lo que se muestra.
 */
export const SPOKEN_REPLY_RULE =
  "Tu respuesta se enviará como nota de voz con tu voz: escribe solo lo que dirías en voz alta, de forma natural y breve (2-4 frases), sin emojis, sin acotaciones entre asteriscos y sin decir que envías un audio. Esta respuesta YA es tu nota de voz: no digas que no puedes enviar audios ni que solo puedes escribir.";

/** Tokens máximos de una respuesta que se va a hablar (≈ 1.000-1.200 caracteres en español, dentro del límite del TTS). */
export const SPOKEN_REPLY_MAX_TOKENS = 300;

export type SpokenReply = { ok: true; bytes: Uint8Array; mime: string } | { ok: false; code: string };

/**
 * Convierte en voz el texto exacto de la respuesta (ya preparado con `toSpokenText`), una sola vez. Si Venice o Gemini
 * lo rechazan o no responden a tiempo, devuelve el código: sin reintentos, sin cambiar de proveedor y sin tocar el texto.
 * El registro guarda el estado HTTP y el motivo del proveedor, nunca el texto del mensaje.
 */
export async function synthesizeReply(opts: { ref: string; text: string; character: { voiceId?: string; appearance: string } }): Promise<SpokenReply> {
  const { ref, text } = opts;
  const voice = partnerVoice(opts.character);
  const started = Date.now();
  if (!text.trim()) {
    logVoice({ ref, op: "tts", outcome: "empty" });
    return { ok: false, code: "empty" };
  }
  if (text.length > voiceLimits.ttsMaxChars) {
    logVoice({ ref, op: "tts", outcome: "too_long", chars: text.length });
    return { ok: false, code: "too_long" };
  }
  try {
    await assertWithinLimit("voice_tts");
  } catch {
    logVoice({ ref, op: "tts", outcome: "limit" });
    return { ok: false, code: "limit" };
  }
  try {
    const audio = await synthesizeSpeech({ text, voice: voice.gemini, timeoutMs: voiceLimits.ttsTimeoutMs });
    logVoice({ ref, op: "tts", outcome: "ok", model: veniceModels.tts, voice: voice.profile.id, chars: text.length, bytes: audio.bytes.length, ms: Date.now() - started });
    recordUsage({ ref, feature: "voice_tts", units: text.length, unit: "chars", estUsd: +(text.length * TTS_USD_PER_CHAR).toFixed(5) });
    return { ok: true, ...audio };
  } catch (e) {
    const code = e instanceof VeniceError ? e.code : "internal";
    const status = e instanceof VeniceError ? e.status : undefined;
    // Motivo del proveedor (p. ej. «TTS 400: … PROHIBITED_CONTENT»): no contiene el texto del mensaje.
    const detail = e instanceof Error ? e.message.slice(0, 200) : undefined;
    logVoice({ ref, op: "tts", outcome: code === "content_policy" ? "rejected" : "failed", code, status, detail, model: veniceModels.tts, voice: voice.profile.id, chars: text.length, ms: Date.now() - started });
    logSafety({ ref, stage: "tts", system: "tts", rule: code, outcome: code === "content_policy" ? "rejected" : "failed", ms: Date.now() - started });
    if (!(e instanceof VeniceError)) console.error(e);
    return { ok: false, code };
  }
}
