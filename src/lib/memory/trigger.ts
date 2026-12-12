import type { ChatMessage } from "../types.ts";
import { MEMORY_EVERY, TRANSCRIPT_CONTEXT, TRANSCRIPT_MAX } from "./policy.ts";

/**
 * Disparador por cursor (corrige D-1). Antes: «número de mensajes del usuario en la ventana de 60 % 4 === 0», que
 * con la ventana llena deja de cambiar y la memoria no vuelve a actualizarse. Ahora: se cuentan los mensajes del
 * usuario POSTERIORES al cursor (último mensaje ya incorporado). Funciona igual tras 10 o tras 10.000 mensajes.
 */

/** Mensajes que cuentan para la memoria: texto y notas de voz (su transcripción), ya entregados. */
export const memoryEligible = (m: ChatMessage) =>
  (m.kind === "text" || m.kind === "audio") && m.status !== "failed" && m.status !== "pending" && m.content.trim().length > 0;

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);

/** Mensajes posteriores al cursor (sin cursor: todos los de la ventana). */
export function sinceCursor(history: ChatMessage[], cursor: string | null) {
  const c = time(cursor);
  return history.filter((m) => memoryEligible(m) && (!Number.isFinite(c) || time(m.createdAt) > c));
}

export function memoryDue(history: ChatMessage[], cursor: string | null, every = MEMORY_EVERY) {
  const pending = sinceCursor(history, cursor).filter((m) => m.role === "user").length;
  return { due: pending >= every, pending };
}

/**
 * Transcripción para el extractor: los mensajes nuevos (como mucho los `max` más recientes) precedidos de unos pocos
 * ya incorporados como contexto. El nuevo cursor es el último mensaje incluido.
 */
export function memoryTranscript(history: ChatMessage[], cursor: string | null, max = TRANSCRIPT_MAX, context = TRANSCRIPT_CONTEXT) {
  const eligible = history.filter(memoryEligible).filter((m) => Number.isFinite(time(m.createdAt)));
  const c = time(cursor);
  const firstNew = Number.isFinite(c) ? eligible.findIndex((m) => time(m.createdAt) > c) : 0;
  if (firstNew < 0) return { messages: [] as ChatMessage[], newCount: 0, cursor: null, overflow: false };
  const fresh = eligible.slice(firstNew);
  const kept = fresh.slice(-max);
  const before = kept.length === fresh.length ? eligible.slice(Math.max(0, firstNew - context), firstNew) : [];
  return {
    messages: [...before, ...kept],
    newCount: kept.length,
    cursor: kept[kept.length - 1].createdAt,
    // Había más mensajes nuevos de los que caben: los más antiguos no se leen (D2: resúmenes de conversación).
    overflow: fresh.length > kept.length,
  };
}

/** Último mensaje anterior al actual (para el contexto temporal). */
export function previousMessageAt(history: ChatMessage[]): string | null {
  const prev = history.slice(0, -1).filter((m) => m.status !== "pending");
  return prev.length ? prev[prev.length - 1].createdAt : null;
}
