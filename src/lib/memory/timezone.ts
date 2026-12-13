/**
 * Zona horaria del usuario. La envía el navegador (Intl), pero es un dato NO fiable: solo se acepta un identificador
 * IANA con forma estricta que el propio motor Intl reconozca, y se usa exclusivamente como parámetro de formato de
 * fechas. Nunca se copia al prompt. Cualquier otro valor (ausente, manipulado, con texto añadido) → UTC.
 */
export const FALLBACK_TIME_ZONE = "UTC";
const IANA_SHAPE = /^(?:UTC|[A-Za-z]{1,32}(?:\/[A-Za-z0-9][A-Za-z0-9_+-]{0,31}){1,2})$/;

export type ResolvedTimeZone = { timeZone: string; known: boolean };

export function resolveTimeZone(input: unknown): ResolvedTimeZone {
  if (typeof input !== "string" || input.length > 64 || !IANA_SHAPE.test(input)) return { timeZone: FALLBACK_TIME_ZONE, known: false };
  try {
    const canonical = new Intl.DateTimeFormat("en-US", { timeZone: input }).resolvedOptions().timeZone;
    if (!canonical || !IANA_SHAPE.test(canonical)) return { timeZone: FALLBACK_TIME_ZONE, known: false };
    return { timeZone: canonical, known: true };
  } catch {
    return { timeZone: FALLBACK_TIME_ZONE, known: false };
  }
}
