import "server-only";

/**
 * Configuración de Venice AI. Solo se importa desde el servidor: la clave
 * nunca llega al navegador (no lleva el prefijo NEXT_PUBLIC_).
 *
 * Modelos por defecto elegidos a partir de GET /api/v1/models (noviembre 2026).
 * Todos se pueden cambiar con variables de entorno sin tocar código.
 */
export const VENICE_BASE_URL = process.env.VENICE_BASE_URL ?? "https://api.venice.ai/api/v1";

export const veniceModels = {
  /** Conversación: optimizado para rol y personajes, 128k de contexto, sin razonamiento (rápido). */
  chat: process.env.VENICE_CHAT_MODEL ?? "venice-uncensored-role-play",
  /** Clasificador de seguridad (texto + visión, admite JSON Schema). */
  moderation: process.env.VENICE_MODERATION_MODEL ?? "venice-uncensored-1-2",
  /** Retrato inicial: fotorrealista. */
  image: process.env.VENICE_IMAGE_MODEL ?? "seedream-v4",
  /** Fotos en el chat: edición con imagen de referencia (mismo modelo base que el retrato). */
  imageEdit: process.env.VENICE_IMAGE_EDIT_MODEL ?? "seedream-v4-edit",
  /** Vídeo: imagen a vídeo, con el retrato como primer fotograma. */
  video: process.env.VENICE_VIDEO_MODEL ?? "wan-2-7-image-to-video",
};

export const videoSettings = {
  duration: process.env.VENICE_VIDEO_DURATION ?? "5s",
  resolution: process.env.VENICE_VIDEO_RESOLUTION ?? "720p",
};

/**
 * safe_mode de Venice difumina las imágenes clasificadas como contenido adulto.
 * Por defecto activado; poner VENICE_SAFE_MODE=false para desactivar el difuminado.
 */
export const veniceSafeMode = process.env.VENICE_SAFE_MODE !== "false";

export function getVeniceKey(): string {
  const key = process.env.VENICE_API_KEY;
  if (!key) throw new VeniceError("VENICE_API_KEY no está configurada en el servidor.", 500, "not_configured");
  return key;
}

export type VeniceErrorCode =
  | "not_configured"
  | "unauthorized"
  | "insufficient_balance"
  | "content_policy"
  | "rate_limited"
  | "model_unavailable"
  | "not_found"
  | "bad_request"
  | "upstream";

export class VeniceError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: VeniceErrorCode,
  ) {
    super(message);
  }
}
