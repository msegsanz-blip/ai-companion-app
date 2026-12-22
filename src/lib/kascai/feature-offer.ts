/**
 * Ventana común «Fotos» / «Vídeos» / «Notas de voz» cuando no hay prestaciones incluidas ni créditos suficientes.
 * Puro: sin red ni React, con pruebas unitarias. Las cifras (precios, saldo, planes y lo que incluye cada uno) vienen
 * SIEMPRE del servidor; aquí solo se decide qué se muestra. Nunca se ofrece un plan que no incluya lo que falta.
 */
import { creditsText, type BillingSnapshot, type CatalogPlan } from "./credits.ts";

export type Feature = "photo" | "video" | "voice";

type Copy = {
  title: string;
  description: string;
  /** Unidad para el precio: «por foto». */
  unit: string;
  /** «¿Prefieres tener fotos incluidas en tu suscripción?» (con la concordancia correcta). */
  included: string;
  /** Clave del precio en el catálogo (content_prices). */
  priceKind: "photo" | "video_5s" | "audio";
  /** Contador de la cuota del plan. */
  counter: "photo" | "video" | "audio";
  /** «Has usado las N fotos incluidas…» / «Has usado la foto incluida…». */
  plural: string;
  singular: string;
};

export const FEATURE_COPY: Record<Feature, Copy> = {
  photo: {
    title: "Fotos",
    description: "Tu pareja puede enviarte fotos personalizadas con la escena que tú elijas.",
    unit: "por foto",
    included: "¿Prefieres tener fotos incluidas en tu suscripción?",
    priceKind: "photo",
    counter: "photo",
    plural: "las {n} fotos incluidas",
    singular: "la foto incluida",
  },
  video: {
    title: "Vídeos",
    description: "Tu pareja puede enviarte vídeos personalizados de unos 5 segundos, con la escena que tú elijas.",
    unit: "por vídeo",
    included: "¿Prefieres tener vídeos incluidos en tu suscripción?",
    priceKind: "video_5s",
    counter: "video",
    plural: "los {n} vídeos incluidos",
    singular: "el vídeo incluido",
  },
  voice: {
    title: "Notas de voz",
    description: "Escucha a tu pareja con notas de voz personalizadas.",
    unit: "por nota",
    included: "¿Prefieres tener notas de voz incluidas en tu suscripción?",
    priceKind: "audio",
    counter: "audio",
    plural: "las {n} notas de voz incluidas",
    singular: "la nota de voz incluida",
  },
};

/** Precios de referencia si el servidor aún no los ha enviado (los vigentes del catálogo, 0008/0025). */
const FALLBACK_PRICE: Record<Feature, number> = { photo: 1, video: 5, voice: 1 };

const includedIn = (p: { photos: number; audio: number; videos: number }, f: Feature) => (f === "photo" ? p.photos : f === "video" ? p.videos : p.audio);

/**
 * Planes a los que tiene sentido cambiar para tener esta prestación incluida: los que incluyen MÁS que el plan actual
 * (o alguna, sin plan). Si ninguno la incluye o ya se tiene el que más incluye, lista vacía: no se ofrece «Ver planes».
 */
export function upgradePlans(feature: Feature, snap: Pick<BillingSnapshot, "plan" | "plans"> | null): CatalogPlan[] {
  if (!snap?.plans?.length) return [];
  const current = snap.plan ? includedIn(snap.plan, feature) : 0;
  return snap.plans.filter((p) => p.id !== snap.plan?.id && includedIn(p, feature) > current);
}

export type FeatureView = {
  feature: Feature;
  title: string;
  description: string;
  price: number;
  /** «5 créditos por vídeo». */
  priceText: string;
  balance: number | null;
  /** Créditos que faltan (0 si alcanza; null si no se conoce el saldo). */
  missing: number | null;
  /** «Has usado los 5 vídeos incluidos en tu plan este mes.» si el plan los incluye y se han agotado. */
  planLine: string | null;
  /** Texto y planes para «Ver planes»; null si ningún plan mejora lo que ya se tiene. */
  upgrade: { question: string; plans: string[] } | null;
};

/**
 * Lo que muestra la ventana. `price` y `balance` del 402 del servidor mandan sobre el resumen (son los de esa operación).
 */
export function featureView(
  feature: Feature,
  snap: BillingSnapshot | null,
  from402: { price?: number; balance?: number | null; reason?: string } = {},
): FeatureView {
  const c = FEATURE_COPY[feature];
  const price = from402.price && from402.price > 0 ? from402.price : (snap?.prices[c.priceKind] ?? FALLBACK_PRICE[feature]);
  const balance = typeof from402.balance === "number" ? from402.balance : snap ? snap.available : null;
  const missing = balance === null ? null : Math.max(0, price - balance);
  let planLine: string | null = null;
  if (snap?.plan) {
    const total = includedIn(snap.plan, feature);
    const used = snap.plan.used[c.counter] ?? 0;
    if (total > 0 && used >= total) planLine = `Has usado ${total === 1 ? c.singular : c.plural.replace("{n}", String(total))} en tu plan este mes.`;
  }
  // Prueba gratuita sin plan: sus fotos ya se han usado (0008: «limit_reached»).
  if (!planLine && feature === "photo" && !snap?.plan && from402.reason === "limit_reached") planLine = "Has usado las fotos de la prueba gratuita.";
  const plans = upgradePlans(feature, snap);
  return {
    feature,
    title: c.title,
    description: c.description,
    price,
    priceText: `${creditsText(price)} ${c.unit}`,
    balance,
    missing,
    planLine,
    upgrade: plans.length ? { question: c.included, plans: plans.map((p) => p.name) } : null,
  };
}

/* ------------------------------------------------------- Aviso breve de notas de voz */

/** Cerrado el aviso, no vuelve a aparecer por el mismo motivo durante este tiempo (ni al recargar). */
export const VOICE_HINT_SNOOZE_MS = 24 * 60 * 60 * 1000;
export const VOICE_HINT_KEY = "kascai.voiceHint";

/** ¿Se puede mostrar el aviso? `stored` es lo guardado al cerrarlo ({ reason, at }) o null. */
export function voiceHintAllowed(reason: string, stored: string | null, now: number): boolean {
  if (!stored) return true;
  try {
    const s = JSON.parse(stored) as { reason?: string; at?: number };
    if (typeof s.at !== "number") return true;
    return s.reason !== reason || now - s.at >= VOICE_HINT_SNOOZE_MS;
  } catch {
    return true;
  }
}
export const voiceHintDismissal = (reason: string, now: number) => JSON.stringify({ reason, at: now });

/* ------------------------------------------- Petición conservada al ir a comprar */

/** Petición de foto o vídeo pendiente mientras se compran créditos o se cambia de plan (sessionStorage, misma pestaña). */
export const MEDIA_DRAFT_KEY = "kascai.mediaDraft";
export const MEDIA_DRAFT_TTL_MS = 2 * 60 * 60 * 1000;
export type MediaDraft = { partnerId: string; feature: Feature; text: string; at: number };

export function readDraft(raw: string | null, partnerId: string | null, now: number): MediaDraft | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as MediaDraft;
    if (typeof d.text !== "string" || typeof d.at !== "number" || now - d.at > MEDIA_DRAFT_TTL_MS) return null;
    if (partnerId && d.partnerId !== partnerId) return null;
    return d;
  } catch {
    return null;
  }
}
