"use client";

import type { CompanionState, StorageMode } from "@/lib/types";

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
    throw new ApiError("Sin conexión. Revisa tu red e inténtalo de nuevo.", 0);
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
    throw new ApiError(data.error ?? `Error ${res.status}`, res.status, data.code, data);
  }
  return res.json() as Promise<T>;
}

/** Mensaje de error para el usuario, con la referencia técnica para localizarlo en los registros. */
export function errorText(e: unknown, fallback: string): string {
  if (!(e instanceof ApiError)) return fallback;
  const ref = typeof e.data.ref === "string" ? e.data.ref : null;
  return ref ? `${e.message} (ref ${ref})` : e.message;
}

export type AppFeatures = { voiceNotes: boolean; userPhotos: boolean };
export type PartnerSummary = {
  id: string;
  name: string;
  appearance: string;
  age?: number;
  voiceId?: string;
  portraitUrl: string;
  active: boolean;
  lastUsedAt: string;
  createdAt: string;
};
export type PartnersResponse = {
  mode: "supabase";
  partners: PartnerSummary[];
  /** Parejas activas que permite el plan vigente. */
  planLimit: number;
  /** Parejas conservadas como máximo por cuenta (activas + bloqueadas). */
  accountMax: number;
  canCreate: "allowed" | "account_limit" | "plan_limit";
};
export type CompanionResponse = {
  mode: StorageMode;
  state: CompanionState | null;
  features?: AppFeatures;
  /** Con cuenta: lista de parejas, la elegida y si está bloqueada (sin acceso al chat). */
  partners?: Omit<PartnersResponse, "mode">;
  partnerId?: string | null;
  blocked?: boolean;
  /** Prueba gratuita sin plan: mensajes usados y límite (null con plan o sin límite). */
  trial?: { used: number; limit: number } | null;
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
