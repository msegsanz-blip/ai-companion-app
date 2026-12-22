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
  /** Tiempo de conversación incluido al mes, en segundos (0025). */
  monthly_chat_seconds?: number | null;
  max_partners?: number | null;
};
export type OfferPack = { id: string; price_cents: number; currency: string; credits: number };
export type OfferPrice = { kind: string; credits: number };
export type TrialRules = { chatSeconds: number | null; freePhotos: number; previewPhotos: number; partners: number };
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
    chatSeconds: num("trial.chat_seconds", null),
    freePhotos: num("trial.visible_photos", 0) ?? 0,
    previewPhotos: num("trial.blurred_photos", 0) ?? 0,
    partners: num("partners.trial_max", 1) ?? 1,
  };
}

const partnersText = (n: number) => (n === 1 ? "1 pareja" : `Hasta ${n} parejas activas`);

/** «20 horas», «30 minutos», «1 hora y 30 minutos» (texto comercial; sin abreviaturas). */
export function durationText(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  const hs = h ? plural(h, "hora", "horas") : "";
  const ms = m ? plural(m, "minuto", "minutos") : "";
  return hs && ms ? `${hs} y ${ms}` : hs || ms || "0 minutos";
}

/** Prestaciones de un plan de pago, redactadas a partir de sus columnas. */
export function planFeatures(p: OfferPlan): string[] {
  const f = [partnersText(p.max_partners ?? 1)];
  if (p.monthly_chat_seconds) f.push(`${durationText(p.monthly_chat_seconds)} de conversación al mes`);
  f.push(`${p.monthly_photos} fotos al mes`);
  f.push(p.monthly_audio > 0 ? `${p.monthly_audio} notas de voz al mes` : "Notas de voz, con créditos");
  f.push(p.monthly_videos > 0 ? `${plural(p.monthly_videos, "vídeo", "vídeos")} de 5 s al mes` : "Vídeos, con créditos");
  return f;
}

/** Prestaciones de la prueba gratuita. */
export function trialFeatures(t: TrialRules): string[] {
  const f = [partnersText(t.partners)];
  if (t.chatSeconds) f.push(`${durationText(t.chatSeconds)} de conversación`);
  if (t.freePhotos > 0) f.push(t.freePhotos === 1 ? "Tu primera foto, gratis" : `${t.freePhotos} fotos gratis`);
  if (t.previewPhotos > 0) f.push(`Y hasta ${plural(t.previewPhotos, "foto más", "fotos más")}, difuminadas`);
  f.push("Más tiempo, fotos, notas de voz y vídeos, con créditos");
  return f;
}

/** Lo que incluyen todos los planes, también la prueba (la memoria es igual para todos, decisión D1). */
export const COMMON_FEATURES = "Todos incluyen su memoria de vuestras conversaciones, retrato propio y notas de voz que tú le envías.";

const PRICE_LABEL: Record<string, string> = { chat_hour: "1 hora más de conversación", photo: "Foto", audio: "Nota de voz (hasta 20 s)", video_5s: "Vídeo de 5 s" };

/** «1 hora más de conversación: 2 créditos · Foto: 1 crédito · Nota de voz (hasta 20 s): 1 crédito · Vídeo de 5 s: 5 créditos». */
export function creditPricesLine(prices: OfferPrice[]): string {
  const by = (k: string) => prices.find((p) => p.kind === k)?.credits;
  return ["chat_hour", "photo", "audio", "video_5s"]
    .filter((k) => by(k) !== undefined)
    .map((k) => `${PRICE_LABEL[k]}: ${creditsText(by(k)!)}`)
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
  const trial = o.trial.chatSeconds ? `La prueba gratuita incluye ${durationText(o.trial.chatSeconds)} de conversación, sin tarjeta.` : "Puedes empezar gratis, sin tarjeta.";
  const plans = o.plans.map((p) => `${p.name} (${euros(p.price_cents, p.currency)} al mes${p.monthly_chat_seconds ? `, ${durationText(p.monthly_chat_seconds)} de conversación` : ""})`).join(" o ");
  const hour = o.prices.find((p) => p.kind === "chat_hour")?.credits;
  const packs = o.packs.length ? ` También puedes comprar créditos sin suscripción, desde ${euros(Math.min(...o.packs.map((p) => p.price_cents)), o.packs[0].currency)}${hour ? `; con ${creditsText(hour)} añades 1 hora más de conversación, que no caduca` : ""}.` : "";
  return `${trial} Para seguir, elige ${plans}. Solo cuenta el tiempo en que conversáis: las pausas no. Se paga con tarjeta a través de Stripe y puedes cancelar cuando quieras desde «Planes»: el plan sigue activo hasta el final del periodo pagado.${packs} Los créditos no caducan y siempre te pedimos confirmación antes de gastarlos, salvo en fotos, vídeos y notas de voz si has activado «Usar mis créditos automáticamente».`;
}
