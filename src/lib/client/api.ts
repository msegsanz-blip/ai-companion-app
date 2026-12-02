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

export type AppFeatures = { voiceNotes: boolean; userPhotos: boolean };
export type CompanionResponse = { mode: StorageMode; state: CompanionState | null; features?: AppFeatures };

/** Datos que el navegador envía en modo local (sin Supabase). */
export function localPayload(state: CompanionState, opts: { withPortrait: boolean }) {
  const { character, messages, memory } = state;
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
  };
}
