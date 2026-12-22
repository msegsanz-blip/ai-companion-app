/**
 * Textos y cálculos de coste para la interfaz (fase 4 UX). Puro: sin red ni React, con pruebas unitarias.
 *
 * Las cifras vienen SIEMPRE del servidor (catálogo `content_prices`, saldo de `wallets` y uso del plan, vía
 * /api/billing/summary o la respuesta 402 de la operación). Aquí solo se decide cómo presentarlas; el cobro real lo
 * decide la base de datos, que vuelve a pedir confirmación si el precio mostrado no coincide con el vigente.
 */

export type PaidKind = "photo" | "video_5s";

/** Lo que la interfaz necesita del estado de facturación. */
export type BillingSnapshot = {
  available: number;
  prices: Partial<Record<"photo" | "audio" | "video_5s" | "chat_hour", number>>;
  plan: { id: string; photos: number; videos: number; audio: number; used: Partial<Record<"photo" | "video" | "audio", number>> } | null;
  /** Planes activos del catálogo, con lo que incluyen al mes (para no ofrecer un plan que no incluye lo que falta). */
  plans?: CatalogPlan[];
  /** «Usar mis créditos automáticamente» (0029) activado: fotos y vídeos sin confirmar cada uso. */
  auto?: boolean;
};

export type CatalogPlan = { id: string; name: string; photos: number; audio: number; videos: number };

export type Quote =
  | { mode: "plan"; left: number; total: number }
  /** `auto`: el usuario activó «Usar mis créditos automáticamente» (no se pide confirmación). */
  | { mode: "credits"; price: number; balance: number; after: number; auto?: boolean }
  | { mode: "insufficient"; price: number; balance: number; missing: number };

export const creditsText = (n: number) => `${n} ${n === 1 ? "crédito" : "créditos"}`;

/** Convierte la respuesta de /api/billing/summary; null si no tiene la forma esperada. */
export function snapshotFromSummary(json: unknown): BillingSnapshot | null {
  const j = json as {
    wallet?: { available?: unknown };
    contentPrices?: { kind?: unknown; credits?: unknown }[];
    activePlan?: { id?: unknown; photos?: unknown; videos?: unknown; audio?: unknown; usage?: { kind?: unknown; used?: unknown }[] } | null;
    plans?: { id?: unknown; name?: unknown; monthly_photos?: unknown; monthly_audio?: unknown; monthly_videos?: unknown }[];
    autoCredits?: unknown;
  } | null;
  if (!j || typeof j.wallet?.available !== "number" || !Array.isArray(j.contentPrices)) return null;
  const prices: BillingSnapshot["prices"] = {};
  for (const p of j.contentPrices) {
    if ((p.kind === "photo" || p.kind === "audio" || p.kind === "video_5s" || p.kind === "chat_hour") && typeof p.credits === "number") prices[p.kind] = p.credits;
  }
  const a = j.activePlan;
  const plan =
    a && typeof a.id === "string"
      ? {
          id: a.id,
          photos: Number(a.photos) || 0,
          videos: Number(a.videos) || 0,
          audio: Number(a.audio) || 0,
          used: Object.fromEntries((a.usage ?? []).filter((u) => typeof u.kind === "string" && typeof u.used === "number").map((u) => [u.kind as string, u.used as number])),
        }
      : null;
  const plans: CatalogPlan[] = (Array.isArray(j.plans) ? j.plans : [])
    .filter((x) => typeof x?.id === "string" && typeof x?.name === "string")
    .map((x) => ({ id: x.id as string, name: x.name as string, photos: Number(x.monthly_photos) || 0, audio: Number(x.monthly_audio) || 0, videos: Number(x.monthly_videos) || 0 }));
  return { available: Math.max(0, j.wallet.available), prices, plan, plans, auto: j.autoCredits === true };
}

/**
 * Cómo se pagaría una foto o un vídeo ahora mismo, en el orden del servidor: cuota del plan → créditos.
 * (La prueba gratuita de fotos no pasa por aquí: sus fotos no se confirman.) null si no se conoce el precio.
 */
export function quote(kind: PaidKind, snap: BillingSnapshot | null): Quote | null {
  if (!snap) return null;
  const price = snap.prices[kind];
  if (typeof price !== "number") return null;
  if (snap.plan) {
    const counter = kind === "photo" ? "photo" : "video";
    const total = kind === "photo" ? snap.plan.photos : snap.plan.videos;
    const units = kind === "photo" ? 1 : Math.max(1, Math.round(price / 5));
    const left = total - (snap.plan.used[counter] ?? 0);
    if (total > 0 && left >= units) return { mode: "plan", left, total };
  }
  const q = costQuote(price, snap.available);
  return q.mode === "credits" && snap.auto ? { ...q, auto: true } : q;
}

/** Coste en créditos frente al saldo disponible (para respuestas 402 del servidor, que traen ambos). */
export function costQuote(price: number, balance: number): Exclude<Quote, { mode: "plan" }> {
  return balance >= price ? { mode: "credits", price, balance, after: balance - price } : { mode: "insufficient", price, balance, missing: price - balance };
}

/** Texto del botón de una foto bloqueada: el precio se ve antes de pulsar. */
export function unlockLabel(q: Quote | null): string {
  if (!q) return "Desbloquear";
  if (q.mode === "plan") return "Desbloquear · incluida en tu plan";
  return `Desbloquear · ${creditsText(q.price)}`;
}

/** «Saldo: 10 → 9 créditos» / «Tienes 2 créditos». */
export function balanceLine(q: Quote): string {
  if (q.mode === "credits") return `Saldo: ${q.balance} → ${creditsText(q.after)}`;
  if (q.mode === "insufficient") return `Tienes ${creditsText(q.balance)}; te ${q.missing === 1 ? "falta" : "faltan"} ${creditsText(q.missing)}.`;
  return `Incluido en tu plan · te ${q.left === 1 ? "queda" : "quedan"} ${q.left} de ${q.total} este mes`;
}

/** Botón principal de confirmación. */
export const spendLabel = (price: number) => `Usar ${creditsText(price)}`;

/** La última foto que ha enviado la pareja (posible origen del vídeo), si la hay. */
export function latestPartnerPhoto<M extends { role: string; kind: string; status?: string; locked?: boolean; mediaUrl?: string; id: string }>(messages: M[]): M | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "assistant" && m.kind === "image" && m.status !== "failed" && m.mediaUrl) return m;
  }
  return null;
}

/** ¿La petición señala una foto concreta por posición («la primera foto», «la segunda»)? Entonces no se avisa por la última. */
export const mentionsSpecificPhoto = (text: string) => /\b(primera|segunda|tercera|cuarta|quinta|anterior|otra)\b/i.test(text);

/** Precio de las notas de voz para el aviso de la oferta: «1 crédito por nota». Formato único de hasta 20 s. */
export function voicePriceText(prices: BillingSnapshot["prices"] | undefined, fallback: number): string {
  return `${creditsText(prices?.audio ?? fallback)} por nota`;
}

/** «Este vídeo cuesta 5 créditos. ¿Quieres usarlos?» / «… 1 crédito. ¿Quieres usarlo?» (concordancia, UX-013). */
export const costQuestion = (what: string, n: number) => `${what[0].toUpperCase()}${what.slice(1)} cuesta ${creditsText(n)}. ¿Quieres ${n === 1 ? "usarlo" : "usarlos"}?`;
