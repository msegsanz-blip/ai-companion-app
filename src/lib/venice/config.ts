import "server-only";

/**
 * Configuración de Venice AI. Solo se importa desde el servidor: la clave
 * nunca llega al navegador (no lleva el prefijo NEXT_PUBLIC_).
 *
 * Modelos por defecto elegidos a partir de GET /api/v1/models y de pruebas reales
 * (noviembre 2026), priorizando calidad y bajo coste. Todos se pueden cambiar con
 * variables de entorno sin tocar código.
 */
export const VENICE_BASE_URL = process.env.VENICE_BASE_URL ?? "https://api.venice.ai/api/v1";

export const veniceModels = {
  /**
   * Conversación (~0,0001 $ por mensaje). En las pruebas dio respuestas breves y naturales,
   * recordó el contexto y rechazó interpretar a un menor; otros modelos no lo hicieron.
   */
  chat: process.env.VENICE_CHAT_MODEL ?? "gemma-4-uncensored",
  /**
   * Clasificador de seguridad y memoria (texto + visión, admite JSON Schema).
   * qwen3-6-35b-a3b: en las pruebas reconoció correctamente a adultos donde
   * venice-uncensored-1-2 daba falsos positivos de minoría de edad.
   */
  moderation: process.env.VENICE_MODERATION_MODEL ?? "qwen3-6-35b-a3b",
  /** Retrato inicial: fotorrealista, 1K (~0,026 $ por imagen). Más natural que seedream-v4 y a mitad de precio. */
  image: process.env.VENICE_IMAGE_MODEL ?? "seedream-v5-5",
  /** Fotos en el chat: edición con el retrato como imagen de referencia (~0,026 $ por imagen). */
  imageEdit: process.env.VENICE_IMAGE_EDIT_MODEL ?? "seedream-v5-5-edit",
  /** Vídeo: imagen a vídeo con el retrato como primer fotograma (5 s a 720p ≈ 0,28 $). */
  video: process.env.VENICE_VIDEO_MODEL ?? "wan-2.6-flash-image-to-video",
};

/**
 * Límite de caracteres del prompt por modelo de edición (GET /models → promptCharacterLimit).
 * Para modelos no listados se usa 1.500, el más bajo entre los de edición que usamos.
 */
const PROMPT_LIMITS: Record<string, number> = {
  "seedream-v5-5-edit": 10000,
  "seedream-v4-edit": 10000,
  "qwen-edit-uncensored": 1500,
};
export const promptLimit = (model: string) => PROMPT_LIMITS[model] ?? 1500;

export const videoSettings = {
  duration: process.env.VENICE_VIDEO_DURATION ?? "5s",
  resolution: process.env.VENICE_VIDEO_RESOLUTION ?? "720p",
};

/**
 * safe_mode de Venice difumina las imágenes clasificadas como contenido adulto.
 * - VENICE_SAFE_MODE: retrato inicial (/image/generate). Por defecto activado.
 * - VENICE_PHOTO_SAFE_MODE: fotos del chat (/image/edit y /image/multi-edit). Si no se
 *   define, hereda VENICE_SAFE_MODE. Por defecto activado.
 * Los controles propios de la app (menores, consentimiento, personas reales, contenido
 * ilegal y control de edad de la imagen) se aplican siempre, con independencia de esto.
 */
export const veniceSafeMode = process.env.VENICE_SAFE_MODE !== "false";
export const venicePhotoSafeMode = (process.env.VENICE_PHOTO_SAFE_MODE ?? process.env.VENICE_SAFE_MODE) !== "false";

/**
 * Segunda pasada opcional para reforzar la identidad facial de las fotos del chat:
 * /image/multi-edit con [foto generada, retrato] pidiendo que solo la cara coincida
 * con el retrato. Duplica el coste de las fotos afectadas.
 * - "off" (por defecto): desactivada.
 * - "wide": solo en planos de cuerpo entero o generales, donde más se pierde la cara.
 * - "always": en todas las fotos.
 */
export type FaceRefineMode = "off" | "wide" | "always";
export const faceRefineMode: FaceRefineMode = (["wide", "always"] as const).find((m) => m === process.env.VENICE_PHOTO_FACE_REFINE) ?? "off";

/**
 * Proveedor de audio para notas de voz (síntesis y transcripción). Sin configurar,
 * las notas de voz están desactivadas y la interfaz no muestra sus controles.
 * Pendiente de elegir tras la comparativa Kokoro / Gemini.
 */
export const voiceProvider: string | null = process.env.VOICE_PROVIDER?.trim() || null;
export const appFeatures = () => ({ voiceNotes: voiceProvider !== null, userPhotos: true });

/**
 * Registro de diagnóstico con prompts y escenas (contenido sensible del usuario).
 * Solo con MEDIA_DEBUG=1 y NUNCA en el entorno de producción de Vercel.
 */
export const mediaDebugEnabled = () => process.env.MEDIA_DEBUG === "1" && process.env.VERCEL_ENV !== "production";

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
