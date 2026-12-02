import "server-only";
import { synthesizeSpeech } from "@/lib/venice/client";
import { VeniceError, veniceModels, voiceLimits } from "@/lib/venice/config";
import { assertWithinLimit, recordUsage } from "@/lib/server/usage";
import { logSafety } from "@/lib/safety/log";
import { voiceById, geminiVoice, type VoiceProfile } from "./catalog";
import { heuristicVoice } from "./assign";

/**
 * Voz de la pareja: el perfil guardado al crearla. Las parejas creadas antes de existir la voz
 * reciben un perfil determinista a partir de su descripción, así que tampoco cambia entre sesiones.
 */
export function partnerVoice(character: { voiceId?: string; appearance: string }): { profile: VoiceProfile; gemini: string } {
  const profile = voiceById(character.voiceId) ?? heuristicVoice(character.appearance);
  return { profile, gemini: geminiVoice(profile) };
}

/** Registro técnico de las notas de voz: sin texto, transcripción ni audio. */
export function logVoice(data: Record<string, unknown>) {
  console.info(JSON.stringify({ event: "voice", ...data }));
}

/** Precio de Gemini TTS en Venice: 187,50 $ por millón de caracteres (solo para el registro de uso). */
const TTS_USD_PER_CHAR = 187.5 / 1e6;

export const SPOKEN_REPLY_FAILED = "No se ha podido generar el audio. El mensaje de texto sigue disponible.";

/**
 * Instrucción para el modelo de chat cuando la respuesta se va a escuchar: que escriba solo lo que
 * diría en voz alta. No altera el texto después: el audio dice exactamente lo que se muestra.
 */
export const SPOKEN_REPLY_RULE =
  "Tu respuesta se enviará como nota de voz con tu voz: escribe solo lo que dirías en voz alta, de forma natural y breve (2-4 frases), sin emojis, sin acotaciones entre asteriscos y sin decir que envías un audio.";

export type SpokenReply = { ok: true; bytes: Uint8Array; mime: string } | { ok: false; reason: string; code: string };

/**
 * Convierte en voz el texto exacto de la respuesta, una sola vez. Si Venice o Gemini lo rechazan,
 * devuelve el motivo: sin reintentos automáticos, sin cambiar de proveedor y sin tocar el texto.
 */
export async function synthesizeReply(opts: { ref: string; text: string; character: { voiceId?: string; appearance: string } }): Promise<SpokenReply> {
  const { ref, text } = opts;
  const voice = partnerVoice(opts.character);
  const started = Date.now();
  if (text.length > voiceLimits.ttsMaxChars) {
    logVoice({ ref, op: "tts", outcome: "too_long", chars: text.length });
    return { ok: false, reason: SPOKEN_REPLY_FAILED, code: "too_long" };
  }
  try {
    await assertWithinLimit("voice_tts");
  } catch (e) {
    logVoice({ ref, op: "tts", outcome: "limit" });
    return { ok: false, reason: e instanceof Error ? e.message : SPOKEN_REPLY_FAILED, code: "limit" };
  }
  try {
    const audio = await synthesizeSpeech({ text, voice: voice.gemini });
    logVoice({ ref, op: "tts", outcome: "ok", model: veniceModels.tts, voice: voice.profile.id, chars: text.length, bytes: audio.bytes.length, ms: Date.now() - started });
    recordUsage({ ref, feature: "voice_tts", units: text.length, unit: "chars", estUsd: +(text.length * TTS_USD_PER_CHAR).toFixed(5) });
    return { ok: true, ...audio };
  } catch (e) {
    const code = e instanceof VeniceError ? e.code : "internal";
    logVoice({ ref, op: "tts", outcome: code === "content_policy" ? "rejected" : "failed", code, model: veniceModels.tts, voice: voice.profile.id, chars: text.length, ms: Date.now() - started });
    logSafety({ ref, stage: "tts", system: "tts", rule: code, outcome: code === "content_policy" ? "rejected" : "failed", ms: Date.now() - started });
    if (!(e instanceof VeniceError)) console.error(e);
    return { ok: false, reason: SPOKEN_REPLY_FAILED, code };
  }
}
