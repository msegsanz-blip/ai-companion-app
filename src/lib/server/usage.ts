import "server-only";
import { VeniceError } from "@/lib/venice/config";

/**
 * Registro técnico de uso. Los límites REALES de las notas de voz (cuota de Premium y créditos autorizados) los aplica
 * la base de datos al reservar cada nota (`reserveVoice`, migración 0022); la transcripción cuenta como un mensaje
 * (`chatMessage`). Este módulo ya no limita nada: `assertWithinLimit` queda como salvaguarda sin efecto.
 */
export type UsageFeature = "voice_tts" | "voice_asr";
export type Plan = "free" | "plus" | "premium";

/** null = sin límite. Valores provisionales hasta definir los planes. */
export const PLAN_LIMITS: Record<Plan, Record<UsageFeature, number | null>> = {
  free: { voice_tts: null, voice_asr: null },
  plus: { voice_tts: null, voice_asr: null },
  premium: { voice_tts: null, voice_asr: null },
};

export function planFor(): Plan {
  return "free";
}

/** Lanza un error 429 si el usuario ha agotado su cupo. Hoy todos los límites son null. */
export async function assertWithinLimit(feature: UsageFeature, used = 0): Promise<void> {
  const limit = PLAN_LIMITS[planFor()][feature];
  if (limit !== null && used >= limit) {
    throw new VeniceError("Has alcanzado el límite de notas de voz de tu plan.", 429, "rate_limited");
  }
}

/**
 * Registro de uso y coste estimado (para facturación y límites futuros). Solo metadatos:
 * nunca el texto, la transcripción ni el audio.
 */
export function recordUsage(data: { ref: string; feature: UsageFeature; units: number; unit: "chars" | "bytes"; estUsd?: number }) {
  console.info(JSON.stringify({ event: "usage", ...data }));
}
