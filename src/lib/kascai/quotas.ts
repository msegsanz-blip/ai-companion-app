/**
 * Cuotas y consumo para la interfaz (migración 0025). Puro: sin red ni React, con pruebas unitarias.
 * Las cifras vienen SIEMPRE del servidor; aquí solo se interpretan y se redactan.
 */

export type AccountState = "plan" | "trial" | "credits_only";

/** Tiempo de conversación: cuota incluida del periodo (plan o prueba) y horas adicionales compradas (no caducan). */
export type TimeStatus = {
  state: AccountState;
  planId: string | null;
  periodEnd: string | null;
  includedTotal: number;
  includedUsed: number;
  includedRemaining: number;
  extraRemaining: number;
  totalRemaining: number;
};

const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : null);

/** Fila de chat_time_status (snake_case) → TimeStatus; null si no tiene la forma esperada. */
export function timeStatusFromRow(row: Record<string, unknown> | null | undefined): TimeStatus | null {
  if (!row || !["plan", "trial", "credits_only"].includes(row.state as string)) return null;
  const n = ["included_total", "included_used", "included_remaining", "extra_remaining", "total_remaining"].map((k) => int(row[k]));
  if (n.some((x) => x === null)) return null;
  const [includedTotal, includedUsed, includedRemaining, extraRemaining, totalRemaining] = n as number[];
  return {
    state: row.state as AccountState,
    planId: typeof row.plan_id === "string" ? row.plan_id : null,
    periodEnd: typeof row.period_end === "string" ? row.period_end : null,
    includedTotal,
    includedUsed,
    includedRemaining,
    extraRemaining,
    totalRemaining,
  };
}

/** TimeStatus recibido del servidor por JSON (camelCase); null si no es válido. */
export function timeStatusFromJson(v: unknown): TimeStatus | null {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return null;
  return timeStatusFromRow({
    state: o.state,
    plan_id: o.planId,
    period_end: o.periodEnd,
    included_total: o.includedTotal,
    included_used: o.includedUsed,
    included_remaining: o.includedRemaining,
    extra_remaining: o.extraRemaining,
    total_remaining: o.totalRemaining,
  });
}

/** «50 h», «1 h 20 min», «25 min», «menos de 1 min». */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s === 0) return "0 min";
  if (s < 60) return "menos de 1 min";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Umbral de aviso (rediseño): queda alrededor del 10 % del tiempo incluido (o 6 min de la última hora añadida). */
const LOW_FRACTION = 0.1;
const LOW_EXTRA_SECONDS = 360;

/**
 * Qué mostrar del tiempo en el chat. Siempre se informa en /planes; en el chat solo cuando queda poco (aviso discreto
 * que se puede cerrar) o se ha agotado, para no presionar. Con horas adicionales, el aviso solo aparece cuando también
 * se están acabando.
 */
export function timeView(t: TimeStatus | null | undefined) {
  if (!t) return null;
  const exhausted = t.totalRemaining <= 0;
  const threshold = t.includedTotal > 0 ? t.includedTotal * LOW_FRACTION : LOW_EXTRA_SECONDS;
  const low = !exhausted && t.totalRemaining <= threshold;
  const what = t.state === "trial" && t.extraRemaining === 0 ? "de tu prueba gratuita" : "de conversación";
  const text = exhausted
    ? t.state === "trial"
      ? "Has usado los 30 minutos de tu prueba gratuita"
      : "Has utilizado el tiempo incluido en tu plan"
    : `Te ${t.totalRemaining < 120 ? "queda" : "quedan"} ${formatDuration(t.totalRemaining)} ${what}`;
  const lowText = t.state === "trial" && t.extraRemaining === 0 ? "Te queda poco tiempo de tu prueba gratuita" : "Te queda poco tiempo de conversación este mes";
  return { exhausted, low, showInChat: exhausted || low, text, lowText, remaining: t.totalRemaining };
}

/* ------------------------------------------------------------------------------ Prestaciones del plan */

export type PlanQuota = { photos: number; audio: number; videos: number; usage: { kind: string; used: number }[] };

/**
 * Filas del panel «Tu consumo»: horas, imágenes, notas de voz y vídeos del periodo. Las cuotas son de la cuenta (todas
 * las parejas comparten las mismas). Sin plan, solo el tiempo (prueba u horas adicionales); el resto, con créditos.
 */

/** «2 de 3 parejas activas en tu plan» (solo cuando el plan limita algo o hay que elegir). */
export function partnersLine(p: { held: number; allowance: number; active: number; state: AccountState }): string | null {
  if (p.held <= 0) return null;
  if (p.state === "credits_only") return p.active > 0 ? "1 pareja activa con créditos · el resto se conservan" : "Elige 1 pareja para seguir con créditos";
  const where = p.state === "trial" ? "en tu prueba" : "en tu plan";
  if (p.held > p.allowance) return p.active > 0 ? `${p.active} de ${p.allowance} parejas activas ${where}` : `Elige ${p.allowance === 1 ? "1 pareja" : `${p.allowance} parejas`} para seguir ${where}`;
  return `${p.held} de ${p.allowance} ${p.allowance === 1 ? "pareja" : "parejas"} ${where}`;
}

/* ------------------------------------------------------------------------------ «Mis prestaciones» (Planes) */

export type BenefitRow = { key: "chat" | "photo" | "audio" | "video"; label: string; value: string; detail: string | null };

const unitsLeft = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Lo disponible ahora, con su total: «Conversación · 18 h 40 min disponibles · de 20 h este mes». Lo incluido se usa
 * siempre antes que los créditos. Una prestación que el plan no incluye se indica sin más («No incluidas»).
 */
export function benefitRows(time: TimeStatus | null, plan: PlanQuota | null, trialPhotos?: { used: number; total: number } | null): BenefitRow[] {
  const rows: BenefitRow[] = [];
  const period = time?.state === "trial" ? "en tu prueba gratuita" : "este mes";
  if (time) {
    const extra = time.extraRemaining > 0 ? `${formatDuration(time.extraRemaining)} añadidas con créditos (no caducan)` : null;
    rows.push({
      key: "chat",
      label: "Conversación",
      value: time.totalRemaining > 0 ? `${formatDuration(time.totalRemaining)} disponibles` : "Sin tiempo disponible",
      detail: [time.includedTotal > 0 ? `de ${formatDuration(time.includedTotal)} incluidas ${period}` : null, extra].filter(Boolean).join(" · ") || null,
    });
  }
  const counted = (key: "photo" | "audio" | "video", label: string, total: number, used: number, one: string, many: string) => {
    if (total <= 0) return rows.push({ key, label, value: key === "video" ? "No incluidos" : "No incluidas", detail: null });
    const left = Math.max(0, total - used);
    const included = key === "video" ? (total === 1 ? "incluido" : "incluidos") : total === 1 ? "incluida" : "incluidas";
    rows.push({ key, label, value: unitsLeft(left, one, many), detail: `de ${total} ${included} ${period}` });
  };
  if (plan) {
    const u = (k: string) => plan.usage.find((x) => x.kind === k)?.used ?? 0;
    counted("photo", "Fotos", plan.photos, u("photo"), "disponible", "disponibles");
    counted("audio", "Notas de voz", plan.audio, u("audio"), "disponible", "disponibles");
    counted("video", "Vídeos", plan.videos, u("video"), "disponible", "disponibles");
  } else {
    counted("photo", "Fotos", trialPhotos?.total ?? 0, trialPhotos?.used ?? 0, "disponible", "disponibles");
    counted("audio", "Notas de voz", 0, 0, "", "");
    counted("video", "Vídeos", 0, 0, "", "");
  }
  return rows;
}
