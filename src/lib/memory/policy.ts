/** Parámetros de la memoria (D1). Iguales para la prueba gratuita, Basic y Premium: la memoria no depende del plan. */

/** Se actualiza cuando hay al menos este número de mensajes NUEVOS del usuario desde el cursor. */
export const MEMORY_EVERY = 4;
/** Máximo de datos guardados por conversación (pareja). */
export const MEMORY_MAX = 25;
/** Longitud máxima de un dato. */
export const FACT_MAX_CHARS = 200;
/** Máximo de mensajes nuevos que se leen en una actualización (los más recientes). */
export const TRANSCRIPT_MAX = 40;
/** Mensajes ya incorporados que se añaden antes de los nuevos, solo como contexto. */
export const TRANSCRIPT_CONTEXT = 4;
/** Caracteres máximos por mensaje en la transcripción. */
export const TRANSCRIPT_MESSAGE_CHARS = 600;
/** Tope de la respuesta del extractor: 25 datos de 200 caracteres caben con margen (antes 600 podía cortar el JSON). */
export const EXTRACTION_MAX_TOKENS = 1200;
/** Zona horaria si el navegador no envía una válida (ver timezone.ts). */
export const DEFAULT_TIME_ZONE = "UTC";
/** Duración de la reserva de una actualización (segundos). */
export const MEMORY_LEASE_SECONDS = 90;

/**
 * Presupuesto de tiempo de la actualización en segundo plano (after → waitUntil, dentro de maxDuration). El extractor
 * solo empieza si quedan al menos 12 s, y su tope (como mucho 25 s) acaba 7 s antes del límite de la función.
 */
export function extractionBudget(deadline: number, now: number) {
  const budget = deadline - now - 5_000;
  return budget < 12_000 ? { run: false as const, timeoutMs: 0 } : { run: true as const, timeoutMs: Math.min(25_000, budget - 2_000) };
}
