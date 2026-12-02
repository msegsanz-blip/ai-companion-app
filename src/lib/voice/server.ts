import "server-only";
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
