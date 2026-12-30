import { creditsText, type BillingSnapshot, type CatalogPlan } from "./credits.ts";
import { upgradePlans, type Feature } from "./feature-offer.ts";
import type { OfferKind } from "../types.ts";

/**
 * Tarjetas de contenido bloqueado del chat (rediseño de planes y créditos, 0030). Lógica pura (sin React) para que las
 * reglas se prueben aparte:
 *  - con prestación incluida (p. ej. tras cambiar de plan): «Recibir … · incluida en tu plan», un toque;
 *  - con créditos suficientes: «Desbloquear · N créditos» (el toque es la confirmación) y «Ver planes» solo si otro plan
 *    incluye más de esa prestación;
 *  - sin créditos suficientes: «Ver planes» primero si un plan ayuda; si no (p. ej. Premium), «Comprar créditos».
 * El precio y el saldo salen del servidor (/api/billing/summary); el servidor vuelve a comprobarlos al desbloquear.
 */

export type CardAction = "unlock" | "plans" | "buy";
export type CardButton = { label: string; action: CardAction };
export type OfferCardView = {
  /** «Desbloquea esta foto de Lucía». */
  title: string;
  /** «Vídeo · 5 segundos» (solo vídeo). */
  caption: string | null;
  primary: CardButton;
  secondary: CardButton | null;
  /** «Tienes 5 créditos» o, sin créditos suficientes, «5 créditos · Tienes 0» (discreto). */
  balanceLine: string | null;
  /** Coste exacto que se envía al servidor al pulsar (0 si es la prestación incluida). */
  price: number;
  included: boolean;
};

const FEATURE: Record<OfferKind, Feature> = { photo: "photo", video_5s: "video", audio: "voice" };
const COUNTER: Record<OfferKind, "photo" | "video" | "audio"> = { photo: "photo", video_5s: "video", audio: "audio" };
const FALLBACK_PRICE: Record<OfferKind, number> = { photo: 1, video_5s: 5, audio: 1 };

/** Unidades de la prestación del plan que quedan este mes (0 sin plan). */
export function includedLeft(kind: OfferKind, snap: BillingSnapshot | null): number {
  const plan = snap?.plan;
  if (!plan) return 0;
  const total = kind === "photo" ? plan.photos : kind === "video_5s" ? plan.videos : plan.audio;
  const price = snap?.prices[kind] ?? FALLBACK_PRICE[kind];
  const units = kind === "video_5s" ? Math.max(1, Math.round(price / 5)) : 1;
  const left = total - (plan.used[COUNTER[kind]] ?? 0);
  return left >= units ? left : 0;
}

/** ¿Hay un plan que incluya más de esta prestación que el actual? (Premium, el más alto: no). */
export const upgradeHelps = (kind: OfferKind, snap: BillingSnapshot | null) => upgradePlans(FEATURE[kind], snap).length > 0;

export function offerCardView(kind: OfferKind, name: string, snap: BillingSnapshot | null): OfferCardView {
  const price = snap?.prices[kind] ?? FALLBACK_PRICE[kind];
  const caption = kind === "video_5s" ? "Vídeo · 5 segundos" : null;
  const what = kind === "photo" ? "foto" : kind === "video_5s" ? "vídeo" : "audio";
  // Género gramatical: «esta foto», «este vídeo», «este audio».
  const masculine = kind !== "photo";
  const article = masculine ? "este" : "esta";
  if (includedLeft(kind, snap) > 0) {
    return {
      title: kind === "video_5s" ? `Un vídeo de ${name} para ti` : kind === "photo" ? `Una foto de ${name} para ti` : `Un audio de ${name} para ti`,
      caption,
      primary: { label: `Recibir ${what} · ${masculine ? "incluido" : "incluida"} en tu plan`, action: "unlock" },
      secondary: null,
      balanceLine: null,
      price: 0,
      included: true,
    };
  }
  const helps = upgradeHelps(kind, snap);
  const balance = snap ? snap.available : null;
  const balanceLine = balance === null ? null : `Tienes ${creditsText(balance)}`;
  if (balance !== null && balance >= price) {
    return {
      title: kind === "video_5s" ? `Un vídeo de ${name} para ti` : `Desbloquea ${article} ${what} de ${name}`,
      caption,
      primary: { label: `Desbloquear · ${creditsText(price)}`, action: "unlock" },
      secondary: helps ? { label: "Ver planes", action: "plans" } : null,
      balanceLine,
      price,
      included: false,
    };
  }
  return {
    title: `Desbloquea ${article} ${what} de ${name}`,
    caption,
    primary: helps ? { label: "Ver planes", action: "plans" } : { label: "Comprar créditos", action: "buy" },
    secondary: helps ? { label: "Comprar créditos", action: "buy" } : null,
    // «5 créditos · Tienes 0»: precio y saldo en una línea (la tarjeta la parte por « · » si no cabe).
    balanceLine: balance === null ? null : `${creditsText(price)} · Tienes ${balance}`,
    price,
    included: false,
  };
}

/**
 * Compatibilidad: «Escuchar en voz» en los mensajes anteriores a las tarjetas de audio (texto ya visible). Mismas reglas
 * de botones; solo cambian los textos.
 */
export function listenOfferView(name: string, snap: BillingSnapshot | null): OfferCardView {
  const v = offerCardView("audio", name, snap);
  if (v.included) return { ...v, title: `Escucha a ${name}`, primary: { label: "Escuchar en voz · incluida en tu plan", action: "unlock" } };
  if (v.primary.action === "unlock") return { ...v, title: `Escucha a ${name}`, primary: { label: `Escuchar en voz · ${creditsText(v.price)}`, action: "unlock" } };
  return { ...v, title: snap?.plan ? "Has utilizado las notas de voz incluidas este mes" : "Escucha a tu pareja con un plan de suscripción o utilizando créditos" };
}

/* ------------------------------------------------------------------ Tiempo de conversación agotado */

export type TimeCardView = {
  title: string;
  body: string;
  primary: CardButton | null;
  secondary: CardButton | null;
  /** Coste de la hora añadida (créditos) si se ofrece. */
  hourPrice: number | null;
};

/** Planes con más tiempo de conversación al mes que el actual. */
export function timeUpgradeHelps(plans: (CatalogPlan & { chatSeconds?: number })[] | undefined, current: { id: string | null; includedTotal: number }) {
  return (plans ?? []).some((p) => p.id !== current.id && (p.chatSeconds ?? 0) > (current.id ? current.includedTotal : 0));
}

/**
 * Tiempo agotado: con créditos, «Añadir 1 hora · 2 créditos» (el toque es la confirmación) y «Ver planes» si otro plan
 * da más tiempo; sin créditos, «Ver planes» primero (o «Comprar créditos» si ningún plan ayuda). El historial se sigue viendo.
 */
export function timeCardView(opts: { trial: boolean; balance: number | null; hourPrice: number | null; upgrade: boolean }): TimeCardView {
  const { balance, hourPrice, upgrade } = opts;
  const title = "Sigue conversando";
  const body = opts.trial ? "Has utilizado el tiempo de tu prueba gratuita." : "Has utilizado el tiempo incluido en tu plan.";
  if (hourPrice !== null && balance !== null && balance >= hourPrice) {
    return {
      title,
      body,
      primary: { label: `Añadir 1 hora · ${creditsText(hourPrice)}`, action: "unlock" },
      secondary: upgrade ? { label: "Ver planes", action: "plans" } : null,
      hourPrice,
    };
  }
  return {
    title,
    body,
    primary: upgrade ? { label: "Ver planes", action: "plans" } : { label: "Comprar créditos", action: "buy" },
    secondary: upgrade ? { label: "Comprar créditos", action: "buy" } : null,
    hourPrice,
  };
}
