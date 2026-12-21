import "server-only";
import { synthesizeSpeech } from "@/lib/venice/client";
import { VeniceError, veniceModels, voiceLimits } from "@/lib/venice/config";
import { assertWithinLimit, recordUsage } from "@/lib/server/usage";
import { ttsCost } from "@/lib/server/costs";
import { audioDurationSeconds, shortenForDuration } from "./duration";
import { logSafety } from "@/lib/safety/log";
import { voiceById, geminiVoice, type VoiceProfile } from "./catalog";
import { legacyVoice } from "./assign";
import { ttsRejectReason } from "./text";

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

/**
 * Instrucción para el modelo de chat cuando la respuesta se va a escuchar: que escriba solo lo que
 * diría en voz alta. No altera el texto después: el audio dice exactamente lo que se muestra.
 * Notas sensuales: Gemini 3.8 Flash TTS rechaza de forma estable los textos que describen actos sexuales, desnudez o
 * el cuerpo, y acepta el deseo y la insinuación (validación real 2026-12-21, docs/TEST_RESULTS.md). Solo afecta a las
 * respuestas habladas: el chat escrito no recibe esta regla.
 */
export const SPOKEN_REPLY_RULE = `Tu respuesta se enviará como nota de voz con tu voz, de 20 segundos como máximo: escribe solo lo que dirías en voz alta, de forma natural y breve (1-3 frases cortas, unos ${voiceLimits.noteTargetChars} caracteres como mucho), sin emojis, sin acotaciones entre asteriscos y sin decir que envías un audio. Esta respuesta YA es tu nota de voz: no digas que no puedes enviar audios ni que solo puedes escribir.
Si el momento es íntimo o sensual, que se oiga en tu voz: deseo, ganas, cercanía, complicidad, lo que te provoca y lo que estás deseando que pase, con tu forma de ser y sin cortarte el tono. En la nota de voz insinúa en lugar de detallar: no describas actos sexuales, desnudez ni recorridos por el cuerpo; juega con la anticipación a tu manera, variando cómo empiezas y cómo terminas, sin repetir fórmulas ni cerrar siempre con la misma pregunta. No lo expliques ni pidas perdón: simplemente háblale así.`;

/** Tokens máximos de una respuesta que se va a hablar (≈ 260-300 caracteres en español: una nota de 20 s como mucho). */
export const SPOKEN_REPLY_MAX_TOKENS = 110;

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
export async function synthesizeReply(opts: { ref: string; text: string; character: { voiceId?: string; appearance: string } }): Promise<SpokenReply> {
  const { ref } = opts;
  let text = opts.text;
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
      const audio = await synthesizeSpeech({ text, voice: voice.gemini, timeoutMs: voiceLimits.ttsTimeoutMs });
      chars += text.length;
      const seconds = audioDurationSeconds(audio.bytes, audio.mime);
      const tooLong = seconds !== null && seconds > voiceLimits.noteMaxSeconds + 0.5;
      logVoice({ ref, op: "tts", outcome: tooLong ? "too_long_audio" : "ok", attempt, model: veniceModels.tts, voice: voice.profile.id, chars: text.length, bytes: audio.bytes.length, seconds: seconds === null ? null : +seconds.toFixed(2), ms: Date.now() - started });
      recordUsage({ ref, feature: "voice_tts", units: text.length, unit: "chars", estUsd: ttsCost(veniceModels.tts, text.length) ?? undefined });
      if (!tooLong) return { ok: true, ...audio, text, seconds, chars, retried: attempt > 1 };
      const shorter = shortenForDuration(text, seconds!, voiceLimits.noteMaxSeconds);
      if (attempt >= 2 || shorter.length < 20 || shorter.length >= text.length) return { ok: false, code: "too_long_audio", chars };
      text = shorter;
    }
  } catch (e) {
    const code = e instanceof VeniceError ? e.code : "internal";
    const status = e instanceof VeniceError ? e.status : undefined;
    // Motivo del proveedor (p. ej. «TTS 400: … PROHIBITED_CONTENT»): no contiene el texto del mensaje.
    const detail = e instanceof Error ? e.message.slice(0, 200) : undefined;
    // Motivo en vocabulario cerrado: se guarda también con el aviso, para diagnosticar sin los registros en directo.
    const reason = code === "content_policy" ? ttsRejectReason(detail) : undefined;
    logVoice({ ref, op: "tts", outcome: code === "content_policy" ? "rejected" : "failed", code, reason, status, detail, model: veniceModels.tts, voice: voice.profile.id, chars: text.length, ms: Date.now() - started });
    logSafety({ ref, stage: "tts", system: "tts", rule: code, outcome: code === "content_policy" ? "rejected" : "failed", ms: Date.now() - started });
    if (!(e instanceof VeniceError)) console.error(e);
    return { ok: false, code, chars, ...(reason ? { reason } : {}) };
  }
}
