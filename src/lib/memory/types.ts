/**
 * Memoria conversacional de Kascai.
 *
 * D1 (actual): cada conversación (usuario + pareja) guarda una lista de datos breves SOBRE EL USUARIO en
 * `conversations.memory` (jsonb, lista de textos), con cursor, versión, fallos y reserva temporal (migración 0023).
 *
 * D2 (preparado, NO implementado): recuerdos estructurados por categoría, con identificador propio para que el
 * usuario pueda consultarlos, corregirlos y borrarlos uno a uno desde el perfil de cada pareja, y resúmenes de las
 * conversaciones antiguas. Los tipos de abajo fijan ese contrato para que D1 no tenga que rehacerse:
 *   · Un dato de D1 equivale a un `MemoryItem` de categoría "user" sin id (se migrará a filas propias en D2).
 *   · Toda la memoria pertenece a UNA conversación (una pareja): nunca se comparte entre parejas.
 */

/** Las tres categorías de la memoria futura. */
export type MemoryCategory =
  /** Información sobre el usuario (nombre, gustos, trabajo, personas importantes, planes…). D1 solo guarda esta. */
  | "user"
  /** Información sobre la propia pareja que ya ha aparecido en la conversación (su historia, gustos, opiniones). */
  | "partner"
  /** Experiencias y acontecimientos compartidos (primera cita imaginada, un viaje contado, una fecha especial…). */
  | "shared";

export const MEMORY_CATEGORIES: readonly MemoryCategory[] = ["user", "partner", "shared"];

/** Recuerdo individual (D2). El usuario podrá verlo, corregirlo o borrarlo. */
export type MemoryItem = {
  id: string;
  category: MemoryCategory;
  text: string;
  /** 1 = detalle, 2 = relevante, 3 = esencial (no se descarta al llegar al máximo). */
  importance: 1 | 2 | 3;
  /** Fecha del acontecimiento si la tiene (ISO, absoluta). */
  happenedAt?: string;
  /** Mensaje del que procede (trazabilidad para el usuario). */
  sourceMessageId?: string;
  /** Escrito o corregido por el usuario: la extracción automática nunca lo modifica ni lo borra. */
  userEdited: boolean;
  createdAt: string;
  updatedAt: string;
};

/** Estado de la memoria de una conversación tal como lo guarda D1 (0023). */
export type MemoryState = {
  facts: string[];
  /** Fecha (ISO) del último mensaje ya incorporado a la memoria; null = nunca. */
  cursor: string | null;
  version: number;
  /** Momento a partir del cual se puede reintentar tras un fallo; null = sin espera. */
  retryAt: string | null;
};

/** Resultado de un intento de actualización (para registros y pruebas; nunca incluye el contenido). */
export type MemoryOutcome =
  | "updated" // memoria nueva guardada
  | "unchanged" // mismos datos; solo avanza el cursor
  | "not_due" // menos de MEMORY_EVERY mensajes nuevos del usuario
  | "busy" // otra petición la está actualizando
  | "backoff" // en espera tras un fallo
  | "conflict" // la versión o la reserva cambiaron entretanto: no se pisa nada
  | "failed" // el modelo falló o devolvió algo inválido: se anota y se reintenta más tarde
  | "not_found"
  | "deferred"; // no queda tiempo suficiente en la función: queda pendiente y se reintenta más tarde

export type MemoryResult = {
  outcome: MemoryOutcome;
  /** Motivo técnico del fallo (sin contenido). */
  code?: string;
  facts?: string[];
  cursor?: string;
  pending?: number;
  /** Datos descartados por el saneado (inyección, moderación, formato, duplicados). */
  rejected?: number;
  failures?: number;
  retryAt?: string | null;
  /** El hueco desde el cursor superaba la transcripción: los mensajes más antiguos no se leyeron (D2: resúmenes). */
  overflow?: boolean;
};
