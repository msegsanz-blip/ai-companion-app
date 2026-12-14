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

/** Umbral de aviso: queda el 20 % o menos de lo incluido, o menos de 10 minutos en total. */
const LOW_FRACTION = 0.2;
const LOW_SECONDS = 600;

/**
 * Qué mostrar del tiempo en el chat. Siempre se informa en /planes; en el chat solo cuando queda poco o se ha agotado,
 * para no presionar. Con horas adicionales, el aviso solo aparece cuando también se están acabando.
 */
export function timeView(t: TimeStatus | null | undefined) {
  if (!t) return null;
  const exhausted = t.totalRemaining <= 0;
  const lowIncluded = t.includedTotal > 0 && t.includedRemaining <= t.includedTotal * LOW_FRACTION;
  const low = !exhausted && (t.totalRemaining <= LOW_SECONDS || (lowIncluded && t.extraRemaining <= LOW_SECONDS));
  const what = t.state === "trial" && t.extraRemaining === 0 ? "de tu prueba gratuita" : "de conversación";
  const text = exhausted
    ? t.state === "trial"
      ? "Has usado los 30 minutos de tu prueba gratuita"
      : "No te queda tiempo de conversación"
    : `Te ${t.totalRemaining < 120 ? "queda" : "quedan"} ${formatDuration(t.totalRemaining)} ${what}`;
  return { exhausted, low, showInChat: exhausted || low, text, remaining: t.totalRemaining };
}

/* ------------------------------------------------------------------------------ Panel de consumo */

export type UsageRow = {
  key: "chat" | "photo" | "audio" | "video";
  label: string;
  /** Texto principal («12 h 30 min de 20 h», «3 de 30»). */
  value: string;
  used: number;
  total: number;
  /** Queda el 20 % o menos (aviso antes de agotar). */
  low: boolean;
  exhausted: boolean;
  /** Nota secundaria (horas adicionales, cómo seguir…). */
  note?: string;
};

export type PlanQuota = { photos: number; audio: number; videos: number; usage: { kind: string; used: number }[] };

/**
 * Filas del panel «Tu consumo»: horas, imágenes, notas de voz y vídeos del periodo. Las cuotas son de la cuenta (todas
 * las parejas comparten las mismas). Sin plan, solo el tiempo (prueba u horas adicionales); el resto, con créditos.
 */
export function usageRows(time: TimeStatus | null, plan: PlanQuota | null, trialPhotos?: { used: number; total: number } | null): UsageRow[] {
  const rows: UsageRow[] = [];
  if (time) {
    const used = time.includedUsed;
    const total = time.includedTotal;
    const exhausted = total > 0 && time.includedRemaining <= 0;
    rows.push({
      key: "chat",
      label: time.state === "trial" ? "Conversación (prueba)" : "Conversación",
      value: total > 0 ? `${formatDuration(time.includedRemaining)} de ${formatDuration(total)}` : time.extraRemaining > 0 ? formatDuration(time.extraRemaining) : "Sin tiempo incluido",
      used,
      total,
      low: total > 0 && !exhausted && time.includedRemaining <= total * LOW_FRACTION,
      exhausted,
      note: time.extraRemaining > 0 ? `+ ${formatDuration(time.extraRemaining)} adicionales (no caducan)` : total === 0 ? "Añade horas con créditos o elige un plan." : undefined,
    });
  }
  const counted = (key: "photo" | "audio" | "video", label: string, total: number, used: number) => {
    if (total <= 0) return;
    const left = Math.max(0, total - used);
    rows.push({ key, label, value: `${left} de ${total}`, used: Math.min(used, total), total, low: used > 0 && left > 0 && left <= Math.max(1, Math.floor(total * LOW_FRACTION)), exhausted: left === 0 });
  };
  if (plan) {
    const u = (k: string) => plan.usage.find((x) => x.kind === k)?.used ?? 0;
    counted("photo", "Imágenes", plan.photos, u("photo"));
    counted("audio", "Notas de voz", plan.audio, u("audio"));
    counted("video", "Vídeos de 5 s", plan.videos, u("video"));
  } else if (trialPhotos && trialPhotos.total > 0) {
    counted("photo", "Imagen gratis", trialPhotos.total, trialPhotos.used);
  }
  return rows;
}

/** «2 de 3 parejas activas en tu plan» (solo cuando el plan limita algo o hay que elegir). */
export function partnersLine(p: { held: number; allowance: number; active: number; state: AccountState }): string | null {
  if (p.held <= 0) return null;
  if (p.state === "credits_only") return p.active > 0 ? "1 pareja activa con créditos · el resto se conservan" : "Elige 1 pareja para seguir con créditos";
  const where = p.state === "trial" ? "en tu prueba" : "en tu plan";
  if (p.held > p.allowance) return p.active > 0 ? `${p.active} de ${p.allowance} parejas activas ${where}` : `Elige ${p.allowance === 1 ? "1 pareja" : `${p.allowance} parejas`} para seguir ${where}`;
  return `${p.held} de ${p.allowance} ${p.allowance === 1 ? "pareja" : "parejas"} ${where}`;
}
