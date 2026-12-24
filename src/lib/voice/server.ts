import "server-only";
import { synthesizeSpeech } from "@/lib/venice/client";
import { synthesizeElevenLabs } from "@/lib/elevenlabs/client";
import { VeniceError, veniceModels, voiceLimits } from "@/lib/venice/config";
import { assertWithinLimit, recordUsage } from "@/lib/server/usage";
import { ttsCost } from "@/lib/server/costs";
import { audioDurationSeconds, shortenForDuration } from "./duration";
import { logSafety } from "@/lib/safety/log";
import { voiceById, providerVoice, ttsProvider, type TtsProvider, type VoiceProfile } from "./catalog";
import { legacyVoice } from "./assign";
import { ttsRejectReason } from "./text";
import { spokenReplyRule } from "./spoken-rule";
import { stripSpeechTags } from "./speech-tags";

/**
 * Voz de la pareja: el perfil guardado al crearla. Las parejas creadas antes de existir la voz
 * reciben un perfil determinista a partir de su descripción, así que tampoco cambia entre sesiones.
 */
export function partnerVoice(
  character: { voiceId?: string; appearance: string },
  provider: TtsProvider = ttsProvider,
): { profile: VoiceProfile; voice: string; language?: string } {
  const profile = voiceById(character.voiceId) ?? legacyVoice(character.appearance);
  return { profile, ...providerVoice(profile, provider) };
}

/** Registro técnico de las notas de voz: sin texto, transcripción ni audio. */
export function logVoice(data: Record<string, unknown>) {
  console.info(JSON.stringify({ event: "voice", ...data }));
}

/** Regla de las respuestas habladas del proveedor activo (texto y motivos en ./spoken-rule.ts). */
export const SPOKEN_REPLY_RULE = spokenReplyRule(voiceLimits.noteTargetChars);

/**
 * Tokens máximos de una respuesta que se va a hablar (≈ 260-300 caracteres en español: una nota de 20 s como mucho).
 * Con xAI y ElevenLabs, unos pocos más para sus etiquetas de expresión, que no son texto hablado.
 */
export const SPOKEN_REPLY_MAX_TOKENS = ttsProvider === "gemini" ? 110 : 125;

export type SpokenReply =
  | { ok: true; bytes: Uint8Array; mime: string; text: string; seconds: number | null; chars: number; retried: boolean }
  | { ok: false; code: string; chars: number; reason?: string };

/**
 * Convierte en voz el texto de la respuesta (ya preparado con `toSpokenText`). Formato único: 20 s como máximo. Se mide
 * la duración REAL del audio; si la supera, se repite UNA vez con un texto más corto (a cargo de Kascai: el usuario paga
 * una sola nota) y, si aún la supera, no se entrega (la respuesta va escrita y no se cobra). Si Venice o Gemini lo
 * rechazan o no responden a tiempo, devuelve el código, sin reintentos ni cambio de proveedor. `chars` suma los
 * caracteres enviados al TTS (coste real). El registro nunca guarda el texto del mensaje.
 */
export async function synthesizeReply(opts: { ref: string; text: string; speech?: string; character: { voiceId?: string; appearance: string } }): Promise<SpokenReply> {
  const { ref } = opts;
  let text = opts.text;
  // Con xAI o ElevenLabs, el mismo texto con sus etiquetas de expresión (./speech-tags.ts). Solo se envía al TTS: lo que se devuelve
  // y se guarda es siempre `text`. Si el audio se rehace más corto, va sin etiquetas.
  let speech = opts.speech && opts.speech.length <= voiceLimits.ttsMaxChars && stripSpeechTags(opts.speech) === text ? opts.speech : text;
  const voice = partnerVoice(opts.character);
  const started = Date.now();
  if (!text.trim()) {
    logVoice({ ref, op: "tts", outcome: "empty" });
    return { ok: false, code: "empty", chars: 0 };
  }
  if (text.length > voiceLimits.ttsMaxChars) {
    logVoice({ ref, op: "tts", outcome: "too_long", chars: text.length });
    return { ok: false, code: "too_long", chars: 0 };
  }
  try {
    await assertWithinLimit("voice_tts");
  } catch {
    logVoice({ ref, op: "tts", outcome: "limit" });
    return { ok: false, code: "limit", chars: 0 };
  }
  let chars = 0;
  try {
    for (let attempt = 1; ; attempt++) {
      const audio =
        ttsProvider === "elevenlabs"
          ? await synthesizeElevenLabs({ text: speech, voice: voice.voice, timeoutMs: voiceLimits.ttsTimeoutMs })
          : await synthesizeSpeech({ text: speech, voice: voice.voice, language: voice.language, timeoutMs: voiceLimits.ttsTimeoutMs });
      chars += speech.length;
      const tags = speech === text ? 0 : (speech.match(/\[[a-z-]+\]|<[a-z-]+>/g) ?? []).length;
      const seconds = audioDurationSeconds(audio.bytes, audio.mime);
      const tooLong = seconds !== null && seconds > voiceLimits.noteMaxSeconds + 0.5;
      logVoice({ ref, op: "tts", outcome: tooLong ? "too_long_audio" : "ok", attempt, model: veniceModels.tts, voice: voice.profile.id, chars: speech.length, tags, bytes: audio.bytes.length, seconds: seconds === null ? null : +seconds.toFixed(2), ms: Date.now() - started });
      recordUsage({ ref, feature: "voice_tts", units: speech.length, unit: "chars", estUsd: ttsCost(veniceModels.tts, speech.length) ?? undefined });
      if (!tooLong) return { ok: true, ...audio, text, seconds, chars, retried: attempt > 1 };
      const shorter = shortenForDuration(text, seconds!, voiceLimits.noteMaxSeconds);
      if (attempt >= 2 || shorter.length < 20 || shorter.length >= text.length) return { ok: false, code: "too_long_audio", chars };
      text = shorter;
      speech = shorter;
    }
  } catch (e) {
    const code = e instanceof VeniceError ? e.code : "internal";
    const status = e instanceof VeniceError ? e.status : undefined;
    // Motivo del proveedor (p. ej. «TTS 400: … PROHIBITED_CONTENT»): no contiene el texto del mensaje.
    const detail = e instanceof Error ? e.message.slice(0, 200) : undefined;
    // Motivo en vocabulario cerrado: se guarda también con el aviso, para diagnosticar sin los registros en directo.
    const reason = code === "content_policy" ? ttsRejectReason(detail) : undefined;
    logVoice({ ref, op: "tts", outcome: code === "content_policy" ? "rejected" : "failed", code, reason, status, detail, model: veniceModels.tts, voice: voice.profile.id, chars: speech.length, ms: Date.now() - started });
    logSafety({ ref, stage: "tts", system: "tts", rule: code, outcome: code === "content_policy" ? "rejected" : "failed", ms: Date.now() - started });
    if (!(e instanceof VeniceError)) console.error(e);
    return { ok: false, code, chars, ...(reason ? { reason } : {}) };
  }
}
