/**
 * Fecha de nacimiento a partir de los tres selectores de la puerta de edad (día, mes, año).
 * Devuelve la fecha en formato ISO (AAAA-MM-DD) o null si está incompleta o no existe (p. ej. 31 de febrero).
 * Sin dependencias de navegador: se usa en el cliente y en las pruebas.
 */
export function birthdateFromParts(day: string, month: string, year: string): string | null {
  const d = Number(day);
  const m = Number(month);
  const y = Number(year);
  if (!Number.isInteger(d) || !Number.isInteger(m) || !Number.isInteger(y) || !d || !m || !y) return null;
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(m, y)) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function daysInMonth(month: number, year: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export const MONTHS_ES = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
] as const;

/** Años del selector, del más reciente al más antiguo: desde el año actual hasta 100 años atrás. */
export function yearOptions(now = new Date()): number[] {
  const current = now.getFullYear();
  return Array.from({ length: 101 }, (_, i) => current - i);
}
