/**
 * Oferta comercial de Kascai: UNA sola forma de presentar planes, prueba gratuita y créditos en la landing, la FAQ,
 * /planes y el chat. Los datos vienen SIEMPRE de la base de datos (plans, credit_packs, content_prices y app_settings,
 * migraciones 0008/0010/0019); aquí solo se redactan. No hay precios ni prestaciones escritos a mano.
 * Sin dependencias de servidor: lo usan componentes de servidor y de cliente, y las pruebas.
 */

export type OfferPlan = {
  id: string;
  name: string;
  price_cents: number;
  currency: string;
  monthly_photos: number;
  monthly_audio: number;
  monthly_videos: number;
  max_partners?: number | null;
  chat_daily_fair_use?: number | null;
};
export type OfferPack = { id: string; price_cents: number; currency: string; credits: number };
export type OfferPrice = { kind: string; credits: number };
export type TrialRules = { chatMessages: number | null; freePhotos: number; previewPhotos: number; partners: number };
export type Offer = { plans: OfferPlan[]; packs: OfferPack[]; prices: OfferPrice[]; trial: TrialRules };

/** Plan destacado y su etiqueta (decisión (e) 2026-12-13): la misma en todas las pantallas. */
export const POPULAR_PLAN_ID = "basic";
export const POPULAR_LABEL = "Popular";

export const euros = (cents: number, currency = "EUR") =>
  new Intl.NumberFormat("es-ES", { style: "currency", currency, minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const creditsText = (n: number) => plural(n, "crédito", "créditos");

/** Reglas de la prueba gratuita a partir de app_settings (valores JSON numéricos). */
export function trialRulesFromSettings(rows: { key: string; value: unknown }[]): TrialRules {
  const num = (key: string, fallback: number | null) => {
    const v = Number(rows.find((r) => r.key === key)?.value);
    return Number.isFinite(v) ? v : fallback;
  };
  return {
    chatMessages: num("trial.chat_messages", null),
    freePhotos: num("trial.visible_photos", 0) ?? 0,
    previewPhotos: num("trial.blurred_photos", 0) ?? 0,
    partners: num("partners.trial_max", 1) ?? 1,
  };
}

const partnersText = (n: number) => (n === 1 ? "1 pareja" : `Hasta ${n} parejas activas`);

/** Prestaciones de un plan de pago, redactadas a partir de sus columnas. */
export function planFeatures(p: OfferPlan): string[] {
  const f = [partnersText(p.max_partners ?? 1)];
  f.push(p.chat_daily_fair_use ? `Hasta ${p.chat_daily_fair_use} mensajes al día` : "Mensajes sin límite diario (uso razonable)");
  f.push(`${p.monthly_photos} fotos al mes`);
  f.push(p.monthly_audio > 0 ? `${p.monthly_audio} notas de voz suyas al mes` : "Sus notas de voz, con créditos");
  f.push(p.monthly_videos > 0 ? `${plural(p.monthly_videos, "vídeo", "vídeos")} de 5 s al mes` : "Vídeos, con créditos");
  return f;
}

/** Prestaciones de la prueba gratuita. */
export function trialFeatures(t: TrialRules): string[] {
  const f = [partnersText(t.partners)];
  if (t.chatMessages) f.push(`${t.chatMessages} mensajes de prueba`);
  if (t.freePhotos > 0) f.push(t.freePhotos === 1 ? "Tu primera foto, gratis" : `${t.freePhotos} fotos gratis`);
  f.push("Más fotos, notas de voz y vídeos, con créditos");
  return f;
}

/** Lo que incluyen todos los planes, también la prueba (la memoria es igual para todos, decisión D1). */
export const COMMON_FEATURES = "Todos incluyen su memoria de vuestras conversaciones, retrato propio y notas de voz que tú le envías.";

const PRICE_LABEL: Record<string, string> = { photo: "Foto", audio: "Nota de voz", video_5s: "Vídeo de 5 s" };

/** «Foto: 1 crédito · Nota de voz: 1 crédito (2 si es larga) · Vídeo de 5 s: 5 créditos» con las tarifas activas. */
export function creditPricesLine(prices: OfferPrice[]): string {
  const by = (k: string) => prices.find((p) => p.kind === k)?.credits;
  return ["photo", "audio", "video_5s"]
    .filter((k) => by(k) !== undefined)
    .map((k) => {
      const long = k === "audio" ? by("audio_long") : undefined;
      return `${PRICE_LABEL[k]}: ${creditsText(by(k)!)}${long && long !== by(k) ? ` (${long} si es larga)` : ""}`;
    })
    .join(" · ");
}

/** Respuesta de la FAQ sobre parejas por plan. */
export function partnersByPlanText(o: Offer): string {
  const parts = [`${o.trial.partners === 1 ? "1 pareja" : `hasta ${o.trial.partners} parejas`} con la prueba gratuita`];
  for (const p of o.plans) parts.push(`hasta ${p.max_partners ?? 1} con ${p.name}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}` : parts[0];
}

/** Respuesta de la FAQ sobre planes y créditos, generada desde el catálogo. */
export function plansFaqText(o: Offer): string {
  const trial = o.trial.chatMessages ? `La prueba gratuita incluye ${o.trial.chatMessages} mensajes, sin tarjeta.` : "Puedes empezar gratis, sin tarjeta.";
  const plans = o.plans.map((p) => `${p.name} (${euros(p.price_cents, p.currency)} al mes)`).join(" y ");
  const packs = o.packs.length ? ` También puedes comprar créditos sin suscripción, desde ${euros(Math.min(...o.packs.map((p) => p.price_cents)), o.packs[0].currency)}.` : "";
  return `${trial} Para seguir conversando sin límite de mensajes, elige ${plans}. Se paga con tarjeta a través de Stripe y puedes cancelar cuando quieras desde «Planes»: el plan sigue activo hasta el final del periodo pagado.${packs} Los créditos no caducan y siempre te pedimos confirmación antes de gastarlos.`;
}

/* ------------------------------------------------------------------------------------- Prueba gratuita */

export type TrialUsage = { used: number; limit: number };

/** Cuándo y qué mostrar del contador de la prueba (decisión (f): en el chat, desde el 80 % consumido). */
export function trialView(t: TrialUsage | null | undefined) {
  if (!t || !(t.limit > 0)) return null;
  const used = Math.min(Math.max(0, t.used), t.limit);
  const remaining = t.limit - used;
  return {
    used,
    limit: t.limit,
    remaining,
    exhausted: remaining === 0,
    showInChat: used >= Math.ceil(t.limit * 0.8),
    text: remaining === 0 ? "Has usado todos los mensajes de tu prueba gratuita" : `Te ${remaining === 1 ? "queda 1 mensaje" : `quedan ${remaining} mensajes`} de prueba`,
  };
}
