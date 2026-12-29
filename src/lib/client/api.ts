"use client";

import type { CompanionState, StorageMode } from "@/lib/types";
import { messageFor, statusMessage, supportCodeFrom } from "@/lib/kascai/errors";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    /** Cuerpo completo de la respuesta de error (fase, referencia, aviso para el chat…). */
    public data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init?.method ?? (init?.body ? "POST" : "GET"),
      headers: init?.body ? { "Content-Type": "application/json" } : undefined,
      body: init?.body ? JSON.stringify(init.body) : undefined,
      signal: init?.signal,
      cache: "no-store",
    });
  } catch {
    throw new ApiError(statusMessage(0), 0);
  }
  if (res.status === 401 && path.startsWith("/api/")) {
    // Sesión caducada o cerrada: la cuenta es necesaria (la decisión la toma el servidor).
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = "/acceder";
  }
  if (res.status === 403 && path.startsWith("/api/")) {
    const data = await res.clone().json().catch(() => ({}));
    // Recarga completa a propósito: la puerta de edad la aplica el proxy en el servidor.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (data.error === "Verificación de edad requerida") window.location.href = "/verificar-edad";
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    // Mensaje humano por código de estado (nunca «Error 500» ni datos internos); la referencia va aparte.
    throw new ApiError(messageFor(res.status, data.error), res.status, data.code, data);
  }
  return res.json() as Promise<T>;
}

/** Mensaje de error para el usuario (sin la referencia técnica: ver supportCode). */
export function errorText(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

/** Código de soporte del error (referencia del registro del servidor), para mostrarlo aparte y discreto. */
export function supportCode(e: unknown): string | null {
  return e instanceof ApiError ? supportCodeFrom(e.data) : null;
}

/** Error con su código de soporte, para las pantallas y avisos de error. */
export type UiError = { message: string; code: string | null; status?: number };
export function uiError(e: unknown, fallback: string): UiError {
  return { message: errorText(e, fallback), code: supportCode(e), status: e instanceof ApiError ? e.status : undefined };
}

export type AppFeatures = { voiceNotes: boolean; userPhotos: boolean };
export type PartnerSummary = {
  id: string;
  name: string;
  appearance: string;
  age?: number;
  voiceId?: string;
  /** Identidad elegida por el usuario; las parejas anteriores a la migración 0024 pueden no tenerla. */
  identity?: "woman" | "man" | "nonbinary";
  portraitUrl: string;
  /** Se puede conversar con ella ahora. */
  active: boolean;
  /** active · not_selected (conservada, sin interacción) · selection_required (hay que elegir; nunca se elige solo). */
  status?: "active" | "not_selected" | "selection_required";
  lastUsedAt: string;
  createdAt: string;
};
export type PartnersResponse = {
  mode: "supabase";
  partners: PartnerSummary[];
  /** Parejas con interacción que permite la situación actual (plan, prueba o solo créditos). */
  planLimit: number;
  /** Parejas como máximo para poder crear otra. */
  accountMax: number;
  canCreate: "allowed" | "account_limit" | "plan_limit";
  /** Situación de la cuenta (0025): plan, prueba o solo créditos (sin suscripción). */
  state?: "plan" | "trial" | "credits_only";
  /** Nombre del plan vigente (p. ej. «Premium») cuando state es "plan". */
  planName?: string | null;
  held?: number;
  activeCount?: number;
  /** Hay más parejas que las permitidas y el usuario aún no ha elegido con cuáles seguir. */
  selectionRequired?: boolean;
  /** Bajada programada: al ser efectiva se eliminan definitivamente las parejas no incluidas en keepIds (F4). */
  scheduledRetention?: { targetPlan: string; keepIds: string[] } | null;
};
export type CompanionResponse = {
  mode: StorageMode;
  state: CompanionState | null;
  features?: AppFeatures;
  /** Con cuenta: lista de parejas, la elegida y si está bloqueada (sin acceso al chat). */
  partners?: Omit<PartnersResponse, "mode">;
  partnerId?: string | null;
  blocked?: boolean;
  /** Tiempo de conversación (0025): se interpreta con timeStatusFromJson. */
  time?: unknown;
};

/** Última pareja abierta en este navegador (solo una preferencia: el servidor verifica siempre la pareja). */
const LAST_PARTNER_KEY = "kascai.partner";
export function rememberPartner(id: string) {
  try {
    localStorage.setItem(LAST_PARTNER_KEY, id);
  } catch {
    /* sin almacenamiento local */
  }
}
/** Al cerrar sesión: el siguiente acceso no hereda la pareja abierta en esta sesión. */
export function forgetPartner() {
  try {
    localStorage.removeItem(LAST_PARTNER_KEY);
  } catch {
    /* sin almacenamiento local */
  }
}
export function lastPartner(): string | null {
  try {
    return localStorage.getItem(LAST_PARTNER_KEY);
  } catch {
    return null;
  }
}

/** Fotos recientes de la pareja que se envían con una petición de vídeo (posibles primeros fotogramas). */
export const VIDEO_REFERENCE_PHOTOS = 6;

/** Datos que el navegador envía en modo local (sin Supabase). */
export function localPayload(state: CompanionState, opts: { withPortrait: boolean; withPhotos?: boolean }) {
  const { character, messages, memory, memoryCursor } = state;
  return {
    character: {
      id: character.id,
      name: character.name,
      appearance: character.appearance,
      age: character.age,
      voiceId: character.voiceId,
      // El retrato (imagen de referencia) solo viaja en las peticiones de foto y vídeo.
      ...(opts.withPortrait ? { portraitUrl: character.portraitUrl, portraitToken: character.portraitToken } : {}),
    },
    // Las imágenes no se reenvían: solo el texto del historial.
    history: messages
      .filter((m) => m.status !== "pending")
      .map((m) => ({ id: m.id, role: m.role, kind: m.kind, content: m.content, status: m.status, scene: m.scene, createdAt: m.createdAt })),
    memory,
    ...(memoryCursor ? { memoryCursor } : {}),
    // Vídeo: las últimas fotos firmadas de la pareja, para que el servidor elija el primer fotograma.
    ...(opts.withPhotos
      ? {
          photos: messages
            .filter((m) => m.role === "assistant" && m.kind === "image" && m.status !== "failed" && m.mediaUrl?.startsWith("data:") && m.mediaToken)
            .slice(-VIDEO_REFERENCE_PHOTOS)
            .map((m) => ({ id: m.id, dataUrl: m.mediaUrl, token: m.mediaToken })),
        }
      : {}),
  };
}
