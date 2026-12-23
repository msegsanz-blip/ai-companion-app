/**
 * Utilidades puras de la oferta de contenido (sin red ni React, con pruebas unitarias): qué planes incluyen más de una
 * prestación (para decidir si «Ver planes» ayuda de verdad) y la petición conservada mientras se compra. Las cifras vienen
 * SIEMPRE del servidor. Nunca se ofrece un plan que no incluya lo que falta.
 */
import type { BillingSnapshot, CatalogPlan } from "./credits.ts";

export type Feature = "photo" | "video" | "voice";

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
