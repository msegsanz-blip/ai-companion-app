/**
 * Retención técnica interna (0025: partners.retention_days = 7) de una pareja eliminada en una bajada de plan, solo como
 * protección ante errores operativos antes de la purga. No se ofrece al usuario como recuperación.
 */
export const RETENTION_DAYS = 7;
const DAY = 86_400_000;

/** Fecha a partir de la cual una pareja eliminada se purga (filas y archivos). */
export const purgeDate = (deletedAt: string) => new Date(new Date(deletedAt).getTime() + RETENTION_DAYS * DAY).toISOString();
