import "server-only";
import { VeniceError } from "@/lib/venice/config";

/**
 * Límites de uso por plan (estructura preparada; hoy no se limita nada).
 *
 * Cuando existan planes, `planFor` devolverá el plan del usuario y `assertWithinLimit` contará el
 * uso del periodo (p. ej. en una tabla `usage_events`) antes de cada operación de pago. Las rutas
 * ya llaman a `assertWithinLimit` y `recordUsage`, así que activar los límites no cambia el flujo.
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
