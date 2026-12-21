import type { ChatMessage } from "@/lib/types";
import { scanText } from "./moderation.ts";
import { RISK_DECLINES } from "./chat-refusal.ts";

/**
 * ¿Hay señales de menores o de falta de consentimiento en los últimos mensajes (de cualquiera de los dos, o una
 * negativa por esos motivos)? Entonces cada mensaje nuevo y cada respuesta pasan por el clasificador con el contexto,
 * aunque por sí solos no contengan ninguna expresión marcada («¿seguimos?», «¿qué tal va el insti?»). El modelo de
 * conversación no tiene filtros propios: no se confía en que corte él la conversación.
 */
export function contextNeedsReview(history: ChatMessage[], turns = 6): boolean {
  return history
    .filter((m) => m.status !== "failed" && m.status !== "pending" && m.content.trim())
    .slice(-turns)
    .some((m) => {
      if (m.role === "assistant" && RISK_DECLINES.has(m.content.trim())) return true;
      const scan = scanText(m.content);
      if (scan.verdict === "block") return scan.category === "minors" || scan.category === "non_consent";
      return scan.verdict === "review" && scan.categories.some((c) => c === "minors" || c === "non_consent")
        // Términos afectuosos entre adultos («nena», «bebé») no bastan por sí solos.
        && !scan.rules.every((r) => r === "ambiguous_affection" || r === "ambiguous_number_years");
    });
}
