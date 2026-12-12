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
/** Zona horaria por defecto para el contexto temporal (supuesto: público en España). */
export const DEFAULT_TIME_ZONE = "Europe/Madrid";
/** Duración de la reserva de una actualización (segundos). */
export const MEMORY_LEASE_SECONDS = 90;
