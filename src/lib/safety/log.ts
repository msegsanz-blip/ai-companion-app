import "server-only";
import type { SafetySystem } from "@/lib/types";

/**
 * Registro estructurado de cada decisión de seguridad, para saber exactamente qué sistema ha
 * bloqueado una petición. Solo metadatos: nunca textos, prompts, conversaciones ni imágenes.
 */
export function logSafety(data: {
  ref: string;
  /** Fase del proceso: moderation, chat_reply, age_check, generation, tts… */
  stage: string;
  system: SafetySystem;
  /** Identificador de la regla o motivo (p. ej. ambiguous_affection, minor, content_policy). */
  rule: string;
  outcome: "blocked" | "review" | "passed" | "failed" | "rejected";
  /** Parte revisada: request, scene, appearance, reply… (nunca su contenido). */
  part?: string;
  ms?: number;
}) {
  console.info(JSON.stringify({ event: "safety", ...data }));
}
