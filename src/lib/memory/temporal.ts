import { DEFAULT_TIME_ZONE } from "./policy.ts";

/**
 * Contexto temporal para el personaje y para el extractor de memoria, en la zona horaria del navegador del usuario
 * (validada en el servidor: timezone.ts) o en UTC si no se conoce.
 */
export function formatNow(now: Date, timeZone = DEFAULT_TIME_ZONE) {
  const date = new Intl.DateTimeFormat("es-ES", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(now);
  const time = new Intl.DateTimeFormat("es-ES", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(now));
  return { date, time, partOfDay: partOfDay(hour) };
}

export function partOfDay(hour: number) {
  if (hour < 6) return "madrugada";
  if (hour < 13) return "mañana";
  if (hour < 21) return "tarde";
  return "noche";
}

/** Tiempo transcurrido en palabras («hace 3 días»); null si es menos de 30 minutos (conversación seguida). */
export function elapsedText(fromMs: number, nowMs: number): string | null {
  const min = Math.floor((nowMs - fromMs) / 60_000);
  if (!Number.isFinite(min) || min < 30) return null;
  if (min < 120) return "hace un rato";
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} horas`;
  const d = Math.floor(h / 24);
  if (d === 1) return "hace un día";
  if (d < 14) return `hace ${d} días`;
  if (d < 60) return `hace ${Math.floor(d / 7)} semanas`;
  const m = Math.floor(d / 30);
  return m < 24 ? `hace ${m} meses` : `hace más de ${Math.floor(m / 12)} años`;
}

/**
 * Bloque del prompt del personaje: fecha y hora actuales y, si la conversación se retoma tras una pausa, cuánto
 * tiempo ha pasado desde el último mensaje anterior.
 */
export function temporalBlock(now: Date, previousMessageAt?: string | null, timeZone = DEFAULT_TIME_ZONE, known = timeZone !== DEFAULT_TIME_ZONE) {
  const { date, time, partOfDay: part } = formatNow(now, timeZone);
  const prev = previousMessageAt ? Date.parse(previousMessageAt) : NaN;
  const gap = Number.isFinite(prev) ? elapsedText(prev, now.getTime()) : null;
  // El nombre de la zona no se incluye: es un dato del navegador y no aporta nada al personaje.
  const where = known ? `${part}, hora local del usuario` : "hora UTC; no se conoce la hora local del usuario, no supongas la parte del día";
  return `Momento actual: ${date}, ${time} (${where}).${
    gap
      ? `\nEl mensaje anterior de esta conversación fue ${gap}: si viene a cuento, nótalo con naturalidad (sin reproches) y no continúes como si no hubiera pasado el tiempo.`
      : ""
  }`;
}

/** Marca de tiempo breve para la transcripción del extractor («12 dic 18:40»). */
export function shortStamp(iso: string, timeZone = DEFAULT_TIME_ZONE) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  return new Intl.DateTimeFormat("es-ES", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(new Date(t))
    .replace(",", "");
}
