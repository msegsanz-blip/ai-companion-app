/**
 * Modelos de Venice que usa Kascai y reglas para sobrevivir a su retirada. Puro (sin dependencias de servidor): lo usan
 * la configuración, el cliente, las pruebas unitarias y `scripts/check-venice-models.mjs`.
 *
 * Venice retira modelos con al menos 7 días de aviso (https://docs.venice.ai/overview/deprecations): durante el aviso,
 * `GET /models` incluye un objeto `deprecation` y las respuestas llevan las cabeceras `x-venice-deprecated*`; tras la
 * retirada, la petición se redirige a un sustituto o devuelve 404. Kascai detecta ambas cosas (registro
 * `venice_deprecation` en cada llamada y comprobación diaria del catálogo público) en vez de enterarse por los usuarios.
 */

export const DEFAULT_MODELS = {
  chat: "gemma-4-uncensored",
  moderation: "qwen3-6-35b-a3b",
  image: "seedream-v5-5",
  imageEdit: "seedream-v5-5-edit",
  /**
   * Voz de la pareja. Gemini 3.8 Flash TTS, sustituto de Gemini 3.1 Flash TTS (`tts-gemini-3-1-flash`, retirado por
   * Venice el 18-12-2026). Mismas 30 voces de Google, privacidad «anonymized», 56,25 $ por millón de caracteres. Solo
   * devuelve WAV.
   */
  tts: "tts-gemini-3-8-flash",
  asr: "openai/whisper-large-v3",
  video: "wan-2.6-flash-image-to-video",
} as const;

export type ModelRole = keyof typeof DEFAULT_MODELS;

/**
 * Voz de la pareja con el proveedor xAI (`NEXT_PUBLIC_VOICE_TTS_PROVIDER=xai`): xAI TTS v1 a través de Venice. Privado
 * (sin retención), 18,75 $ por millón de caracteres, MP3. Aceptó los 120 textos explícitos de la prueba del 2026-12-23.
 * Con el proveedor Gemini (por defecto) se usa `DEFAULT_MODELS.tts`, que no cambia.
 */
export const XAI_TTS_MODEL = "tts-xai-v1";

/**
 * Voz de la pareja con el proveedor ElevenLabs (`NEXT_PUBLIC_VOICE_TTS_PROVIDER=elevenlabs`): Eleven v4, directamente
 * en la API de ElevenLabs (no pasa por Venice ni por su catálogo de modelos). MP3.
 */
export const ELEVENLABS_TTS_MODEL = "eleven_v4";

/**
 * Modelos retirados por Venice → sustituto que usa Kascai. Si una variable de entorno sigue apuntando a un modelo
 * retirado (p. ej. `VENICE_TTS_MODEL=tts-gemini-3-1-flash`), se usa el sustituto y se avisa en el registro, en lugar de
 * fallar en cada nota de voz.
 */
export const RETIRED_MODELS: Record<string, { replacement: string; retired: string }> = {
  "tts-gemini-3-1-flash": { replacement: "tts-gemini-3-8-flash", retired: "2026-12-18" },
};

/**
 * Modelos retirados que Venice sigue sirviendo con otro modelo (redirección tras la retirada) y que Kascai mantiene
 * configurados A SABIENDAS, pendientes de una decisión del titular: no se sustituyen automáticamente (cambiar el modelo
 * de conversación cambia el comportamiento de las parejas y exige revalidar la seguridad).
 * - gemma-4-uncensored: retirado el 2026-12-01; Venice lo sirve con glm-5-3-flash-uncensored (comprobado el 2026-12-21:
 *   campo `model` de la respuesta y cabeceras x-venice-deprecated).
 */
export const ROUTED_RETIRED_MODELS: Record<string, { servedBy: string; retired: string }> = {
  "gemma-4-uncensored": { servedBy: "glm-5-3-flash-uncensored", retired: "2026-12-01" },
};

/** Modelo efectivo para un identificador configurado (el sustituto si está retirado). */
export function resolveModel(id: string): { model: string; retiredFrom: string | null } {
  const r = RETIRED_MODELS[id];
  return r ? { model: r.replacement, retiredFrom: id } : { model: id, retiredFrom: null };
}

/**
 * Formato de audio que se pide a cada modelo de voz (`model_spec.supported_formats` de `GET /models?type=tts`). Pedir un
 * formato no admitido devuelve 400, así que no se pide MP3 a un modelo que solo da WAV.
 */
const TTS_FORMATS: Record<string, "mp3" | "wav"> = {
  "tts-gemini-3-8-flash": "wav",
  "tts-xai-v1": "mp3",
};
export const ttsFormat = (model: string): "mp3" | "wav" => TTS_FORMATS[model] ?? "mp3";

/** Tipo del audio por sus primeros bytes (RIFF/WAVE o MP3), con la cabecera HTTP como respaldo. */
export function sniffAudioMime(bytes: Uint8Array, header?: string | null): string {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return "audio/wav";
  if (bytes.length >= 3 && ascii(0, 3) === "ID3") return "audio/mpeg";
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return "audio/mpeg";
  const h = (header ?? "").split(";")[0].trim().toLowerCase();
  if (/wav/.test(h)) return "audio/wav";
  if (/mpeg|mp3/.test(h)) return "audio/mpeg";
  return h.startsWith("audio/") ? h : "audio/mpeg";
}

/** Extensión de archivo para el audio de una respuesta. */
export const audioExt = (mime: string) => (/wav/i.test(mime) ? "wav" : "mp3");

/* ------------------------------------------------------------- Retiradas */

export type DeprecationNotice = { deprecated: true; replacement: string | null; date: string | null; warning: string | null };

/** Cabeceras de retirada de Venice (`x-venice-deprecated*`); null si la respuesta no las trae. */
export function deprecationFromHeaders(get: (name: string) => string | null): DeprecationNotice | null {
  if ((get("x-venice-deprecated") ?? "").toLowerCase() !== "true") return null;
  return {
    deprecated: true,
    replacement: get("x-venice-deprecated-replacement"),
    date: get("x-venice-model-deprecation-date") ?? get("sunset"),
    warning: get("x-venice-model-deprecation-warning")?.slice(0, 300) ?? null,
  };
}

/* ------------------------------------------------- Comprobación del catálogo */

export type CatalogModel = {
  id: string;
  type?: string;
  model_spec?: {
    offline?: boolean;
    deprecation?: { date?: string; replacement?: string; autoRemap?: boolean } | null;
    voices?: string[];
    supported_formats?: string[];
    pricing?: { input?: { usd?: number } };
  };
};

export type ModelCheck = { role: string; model: string; level: "ok" | "warn" | "error"; message: string };

/**
 * Compara los modelos configurados con el catálogo público de Venice (`GET /models?type=all`). Error: el modelo no
 * existe (retirado), está fuera de servicio, le falta una voz del catálogo de Kascai o no admite el formato pedido.
 * Aviso: retirada programada, o modelo que Venice no publica en su catálogo pero que se sabe que funciona (`unlisted`).
 */
export function checkModels(
  catalog: CatalogModel[],
  configured: Record<string, string>,
  /** `voices`: voces que debe tener el rol `tts`; `voicesFor`: voces por rol (p. ej. `ttsXai`). */
  opts: { voices?: string[]; voicesFor?: Record<string, string[]>; unlisted?: string[] } = {},
): ModelCheck[] {
  const byId = new Map(catalog.map((m) => [m.id, m]));
  const out: ModelCheck[] = [];
  for (const [role, model] of Object.entries(configured)) {
    const m = byId.get(model);
    if (!m) {
      const retired = RETIRED_MODELS[model];
      const routed = ROUTED_RETIRED_MODELS[model];
      if (routed) {
        const served = byId.get(routed.servedBy);
        out.push({ role, model, level: served && !served.model_spec?.offline ? "warn" : "error", message: `retirado el ${routed.retired}; Venice lo sirve con ${routed.servedBy}${served ? "" : " (que tampoco figura ya en el catálogo)"}. Decisión pendiente: no se cambia sin autorización` });
      } else if (opts.unlisted?.includes(model)) out.push({ role, model, level: "warn", message: "no figura en el catálogo público de Venice (conocido; comprobar en uso real)" });
      else out.push({ role, model, level: "error", message: retired ? `retirado el ${retired.retired}; sustituto: ${retired.replacement}` : "no existe en el catálogo de Venice (¿retirado?)" });
      continue;
    }
    const spec = m.model_spec ?? {};
    if (spec.offline) out.push({ role, model, level: "error", message: "fuera de servicio (offline)" });
    if (spec.deprecation) {
      const d = spec.deprecation;
      out.push({ role, model, level: "warn", message: `retirada programada${d.date ? ` el ${d.date}` : ""}${d.replacement ? `; sustituto: ${d.replacement}` : ""}${d.autoRemap === false ? " (sin redirección automática)" : ""}` });
    }
    if (role.startsWith("tts")) {
      const wanted = opts.voicesFor?.[role] ?? (role === "tts" ? opts.voices : undefined) ?? [];
      const missing = wanted.filter((v) => !(spec.voices ?? []).includes(v));
      if (missing.length) out.push({ role, model, level: "error", message: `faltan voces: ${missing.join(", ")}` });
      const fmt = ttsFormat(model);
      if (spec.supported_formats && !spec.supported_formats.includes(fmt)) out.push({ role, model, level: "error", message: `no admite ${fmt} (admite ${spec.supported_formats.join(", ")})` });
    }
    if (!out.some((c) => c.role === role)) out.push({ role, model, level: "ok", message: "disponible" });
  }
  return out;
}
