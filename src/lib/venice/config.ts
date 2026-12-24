import "server-only";

/**
 * Configuración de Venice AI. Solo se importa desde el servidor: la clave
 * nunca llega al navegador (no lleva el prefijo NEXT_PUBLIC_).
 *
 * Modelos por defecto elegidos a partir de GET /api/v1/models y de pruebas reales
 * (noviembre 2026), priorizando calidad y bajo coste. Todos se pueden cambiar con
 * variables de entorno sin tocar código.
 */
import { DEFAULT_MODELS, ELEVENLABS_TTS_MODEL, resolveModel, XAI_TTS_MODEL } from "./models";
import { ttsProvider } from "@/lib/voice/catalog";
import { photoSafeModeFor, portraitSafeModeFor } from "./safe-mode";

/**
 * Modelo configurado (variable de entorno o valor por defecto). Si apunta a un modelo que Venice ya retiró, se usa su
 * sustituto y se deja constancia en el registro (una vez por arranque), en vez de fallar en cada petición.
 */
function model(envName: string, fallback: string): string {
  const configured = process.env[envName]?.trim() || fallback;
  const { model: effective, retiredFrom } = resolveModel(configured);
  if (retiredFrom) console.warn(JSON.stringify({ event: "venice_deprecation", source: "config", env: envName, configured: retiredFrom, using: effective }));
  return effective;
}

export const VENICE_BASE_URL = process.env.VENICE_BASE_URL ?? "https://api.venice.ai/api/v1";

export const veniceModels = {
  /**
   * Conversación (~0,0001 $ por mensaje). En las pruebas dio respuestas breves y naturales,
   * recordó el contexto y rechazó interpretar a un menor; otros modelos no lo hicieron.
   */
  chat: model("VENICE_CHAT_MODEL", DEFAULT_MODELS.chat),
  /**
   * Clasificador de seguridad y memoria (texto + visión, admite JSON Schema).
   * qwen3-6-35b-a3b: en las pruebas reconoció correctamente a adultos donde
   * venice-uncensored-1-2 daba falsos positivos de minoría de edad.
   */
  moderation: model("VENICE_MODERATION_MODEL", DEFAULT_MODELS.moderation),
  /** Retrato inicial: fotorrealista, 1K (~0,026 $ por imagen). Más natural que seedream-v4 y a mitad de precio. */
  image: model("VENICE_IMAGE_MODEL", DEFAULT_MODELS.image),
  /** Fotos en el chat: edición con el retrato como imagen de referencia (~0,026 $ por imagen). */
  imageEdit: model("VENICE_IMAGE_EDIT_MODEL", DEFAULT_MODELS.imageEdit),
  /**
   * Voz de la pareja (notas de voz bajo demanda). Gemini 3.8 Flash TTS (sustituye a Gemini 3.1 Flash TTS, retirado por
   * Venice el 18-12-2026): mismas voces de Google, 56,25 $ por millón de caracteres (~0,015 $ por nota de 20 s), solo
   * WAV. Privacidad «anonymized»: Google ve el texto, pero no quién lo envía.
   * Con `NEXT_PUBLIC_VOICE_TTS_PROVIDER=xai`: xAI TTS v1 (`VENICE_TTS_XAI_MODEL` para otro modelo de xAI). Gemini y su
   * variable `VENICE_TTS_MODEL` se conservan intactos para volver atrás (docs/VOICE_PROVIDER.md).
   * Con `NEXT_PUBLIC_VOICE_TTS_PROVIDER=elevenlabs`: Eleven v4 directamente en ElevenLabs, no en Venice
   * (`ELEVENLABS_TTS_MODEL` para otro modelo; src/lib/elevenlabs/client.ts).
   */
  tts:
    ttsProvider === "elevenlabs"
      ? process.env.ELEVENLABS_TTS_MODEL?.trim() || ELEVENLABS_TTS_MODEL
      : ttsProvider === "xai"
        ? model("VENICE_TTS_XAI_MODEL", XAI_TTS_MODEL)
        : model("VENICE_TTS_MODEL", DEFAULT_MODELS.tts),
  /** Transcripción de las notas de voz del usuario (privado, sin retención; 0,0001 $ por segundo). */
  asr: model("VENICE_ASR_MODEL", DEFAULT_MODELS.asr),
  /** Vídeo: imagen a vídeo con el retrato como primer fotograma (5 s a 720p ≈ 0,28 $). */
  video: model("VENICE_VIDEO_MODEL", DEFAULT_MODELS.video),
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
 * - VENICE_PHOTO_SAFE_MODE: fotos del chat (/image/edit y /image/multi-edit). Si no se
 *   define, hereda VENICE_SAFE_MODE. Por defecto activado.
 * - Retrato inicial (/image/generate): fuera de Producción sigue al de las fotos del chat, para que la creación del
 *   personaje admita lo mismo que el chat (autorizado solo para Preview, 2026-12-21). En Producción no cambia: sigue
 *   VENICE_SAFE_MODE (por defecto activado) hasta que el titular decida otra cosa.
 * Los controles propios de la app (menores, consentimiento, personas reales, contenido
 * ilegal y control de edad de la imagen) se aplican siempre, con independencia de esto.
 */
export { photoSafeModeFor, portraitSafeModeFor };
export const venicePhotoSafeMode = photoSafeModeFor(process.env);
export const venicePortraitSafeMode = portraitSafeModeFor(process.env);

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
 * Proveedor de audio para las notas de voz (síntesis y transcripción). Solo se admite "venice"
 * (TTS + Whisper a través de Venice; el modelo de voz lo elige `NEXT_PUBLIC_VOICE_TTS_PROVIDER`). Sin configurar, o con otro valor, las notas de voz
 * están desactivadas, la interfaz no muestra sus controles y las rutas de audio responden 404.
 */
export const voiceProvider: "venice" | null = process.env.VOICE_PROVIDER?.trim().toLowerCase() === "venice" ? "venice" : null;
export const appFeatures = () => ({ voiceNotes: voiceProvider !== null, userPhotos: true });

/** Límites de las notas de voz (control de costes). */
export const voiceLimits = {
  /** Caracteres máximos de un mensaje para convertirlo en audio (1.200 caracteres ≈ 0,23 $ con Gemini). */
  ttsMaxChars: Number(process.env.VOICE_TTS_MAX_CHARS) || 1200,
  /**
   * Nota de voz de la pareja: formato único de 20 s como máximo (decisión 6). Guía de 220 caracteres para el modelo y
   * tope de 260 al preparar el texto (11,6-13,7 caracteres por segundo medidos con las muestras de voz).
   */
  noteMaxSeconds: 20,
  noteTargetChars: 220,
  noteMaxChars: 260,
  /** Tamaño máximo de una nota de voz del usuario (holgado para 1 minuto en Opus o AAC). */
  recordingMaxBytes: 3 * 1024 * 1024,
  /** Duración máxima de grabación (1 minuto ≈ 900 caracteres, dentro del límite de un mensaje). */
  recordingMaxSeconds: 60,
  /** Tiempo máximo de una llamada de síntesis de voz (la ruta del chat tiene 60 s en total). */
  ttsTimeoutMs: Number(process.env.VOICE_TTS_TIMEOUT_MS) || 25_000,
};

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
  | "timeout"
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
