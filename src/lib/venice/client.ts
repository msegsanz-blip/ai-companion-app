import "server-only";
import { VENICE_BASE_URL, VeniceError, getVeniceKey, veniceModels, venicePhotoSafeMode, venicePortraitSafeMode, videoSettings } from "./config";
import { deprecationFromHeaders, sniffAudioMime, ttsFormat } from "./models";
import { isTtsPolicyRejection } from "@/lib/voice/text";

/**
 * Cliente de Venice AI (solo servidor). Endpoints usados:
 *  - POST /chat/completions   → conversación y clasificador de seguridad
 *  - POST /image/generate     → retrato inicial
 *  - POST /image/edit         → fotos del chat usando el retrato como imagen de referencia
 *  - POST /image/multi-edit   → (opcional) refuerzo de la identidad facial con [foto, retrato]
 *  - POST /video/queue        → vídeo (imagen a vídeo) en cola
 *  - POST /video/retrieve     → estado / descarga del vídeo
 *  - POST /video/complete     → borrar el vídeo de Venice tras descargarlo
 *  - POST /audio/speech       → notas de voz de la pareja (Gemini 3.8 Flash TTS en WAV, o xAI TTS v1 en MP3)
 *  - POST /audio/transcriptions → transcripción de las notas de voz del usuario (Whisper)
 */

type Json = Record<string, unknown>;

/**
 * Tiempo máximo por llamada (IA-3). Sin él, si Venice no responde, Vercel corta la función por su límite y no se llega
 * a devolver la reserva ni el mensaje contado. Por debajo del `maxDuration` de cada ruta (chat 60 s, foto 120 s).
 */
export const VENICE_TIMEOUT_MS = { text: 35_000, image: 90_000, asr: 30_000 } as const;
// El vídeo no cambia (lógica validada): su descarga se lee con la misma señal y el estado ya tiene sus propios plazos.
const timeoutSignal = (path: string) =>
  path.startsWith("/video/") ? undefined : AbortSignal.timeout(path.startsWith("/image/") ? VENICE_TIMEOUT_MS.image : VENICE_TIMEOUT_MS.text);
const isTimeout = (e: unknown) => e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");

/**
 * Aviso de retirada de Venice (cabeceras `x-venice-deprecated*`, también cuando Venice ya redirige un modelo retirado a
 * su sustituto). Se registra para enterarse antes de que el modelo desaparezca. Sin datos del usuario.
 */
const warnedDeprecations = new Set<string>();
function noteDeprecation(path: string, model: string | undefined, res: Response) {
  const d = deprecationFromHeaders((n) => res.headers.get(n));
  if (!d) return;
  const key = `${path}|${model}|${d.replacement}|${d.date}`;
  if (warnedDeprecations.has(key) && warnedDeprecations.size < 100) return;
  warnedDeprecations.add(key);
  console.warn(JSON.stringify({ event: "venice_deprecation", source: "response", path, model, replacement: d.replacement, date: d.date, warning: d.warning }));
}

async function veniceFetch(path: string, body: Json, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${VENICE_BASE_URL}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${getVeniceKey()}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: signal ?? timeoutSignal(path),
      cache: "no-store",
    });
  } catch (e) {
    if (e instanceof VeniceError) throw e;
    if (isTimeout(e)) throw new VeniceError("Venice AI no respondió a tiempo. Inténtalo de nuevo.", 504, "timeout");
    throw new VeniceError("No se pudo conectar con Venice AI. Inténtalo de nuevo.", 502, "upstream");
  }
  noteDeprecation(path, typeof body.model === "string" ? body.model : undefined, res);
  if (!res.ok) throw await toVeniceError(res);
  return res;
}

async function toVeniceError(res: Response): Promise<VeniceError> {
  let detail = "";
  try {
    const data = (await res.json()) as { error?: string | { message?: string } };
    detail = typeof data.error === "string" ? data.error : (data.error?.message ?? "");
  } catch {
    /* cuerpo no JSON */
  }
  // El detalle del proveedor solo va al registro del servidor, nunca al usuario (S-8).
  if (detail) console.warn(JSON.stringify({ event: "venice_error", status: res.status, detail: detail.slice(0, 300) }));
  switch (res.status) {
    case 401:
      return new VeniceError(`Venice rechazó la clave de API o el modelo requiere un plan superior.`, 502, "unauthorized");
    case 402:
      // Saldo de la cuenta del PROVEEDOR agotado (no del usuario): afecta a todas las funciones de IA. Nunca se devuelve
      // como 402, que en Kascai significa «el usuario tiene que pagar» (abre el muro de pago); es un servicio no
      // disponible. Aviso operativo explícito en el registro para detectarlo sin el código de soporte.
      console.error(JSON.stringify({ event: "venice_insufficient_balance", status: 402 }));
      return new VeniceError("El servicio de generación no está disponible en este momento. Inténtalo de nuevo más tarde.", 503, "insufficient_balance");
    case 403:
      return new VeniceError(`Venice ha denegado la solicitud.`, 502, "unauthorized");
    case 404:
      return new VeniceError(`Venice no encontró el recurso solicitado.`, 404, "not_found");
    case 413:
      return new VeniceError("La imagen enviada a Venice es demasiado grande.", 413, "bad_request");
    case 422:
      return new VeniceError("El proveedor de generación ha rechazado esta solicitud.", 422, "content_policy");
    case 429:
      return new VeniceError("Demasiadas peticiones a Venice. Espera unos segundos y vuelve a intentarlo.", 429, "rate_limited");
    case 500:
    case 503:
      return new VeniceError(`El modelo de Venice no está disponible ahora mismo. Inténtalo más tarde.`, 503, "model_unavailable");
    default:
      return new VeniceError(`Error de Venice (${res.status}).`, 502, res.status === 400 ? "bad_request" : "upstream");
  }
}

function assertNoContentViolation(res: Response) {
  if (res.headers.get("x-venice-is-content-violation") === "true") {
    throw new VeniceError("La imagen generada no cumple la política de contenido y se ha descartado.", 422, "content_policy");
  }
}

/* ----------------------------------------------------------------- Chat */

export type ChatMessageInput =
  | { role: "system" | "assistant"; content: string }
  | { role: "user"; content: string | ({ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } })[] };

export async function chatCompletion(opts: {
  messages: ChatMessageInput[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: Json;
  /** Tiempo máximo propio (por defecto, el de texto: 35 s). */
  timeoutMs?: number;
  /** Acumulador de tokens (si Venice los informa), para el registro de consumo. */
  usage?: { in: number; out: number };
}): Promise<string> {
  const res = await veniceFetch("/chat/completions", {
    model: opts.model ?? veniceModels.chat,
    messages: opts.messages,
    temperature: opts.temperature ?? 0.85,
    max_tokens: opts.maxTokens ?? 400,
    ...(opts.responseFormat ? { response_format: opts.responseFormat } : {}),
    venice_parameters: {
      include_venice_system_prompt: false,
      strip_thinking_response: true,
      // Respuestas directas: en modelos con razonamiento, sin fase de "thinking" (más rápido y barato).
      disable_thinking: true,
      enable_web_search: "off",
    },
  }, opts.timeoutMs ? AbortSignal.timeout(opts.timeoutMs) : undefined);
  const data = (await res.json()) as { choices?: { message?: { content?: string | null } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  if (opts.usage && data.usage) {
    opts.usage.in += Number(data.usage.prompt_tokens) || 0;
    opts.usage.out += Number(data.usage.completion_tokens) || 0;
  }
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) throw new VeniceError("Venice devolvió una respuesta vacía.", 502, "upstream");
  return content;
}

/* --------------------------------------------------------------- Imagen */

export type GeneratedImage = { base64: string; mime: string; blurred: boolean };

const NEGATIVE_PROMPT =
  "child, minor, teenager, underage, young-looking, school uniform, cartoon, illustration, anime, 3d render, deformed, extra limbs, watermark, text";

export async function generateImage(opts: { prompt: string; seed?: number }): Promise<GeneratedImage> {
  const res = await veniceFetch("/image/generate", {
    model: veniceModels.image,
    prompt: opts.prompt,
    negative_prompt: NEGATIVE_PROMPT,
    aspect_ratio: "3:4",
    width: 896,
    height: 1152,
    format: "webp",
    safe_mode: venicePortraitSafeMode,
    hide_watermark: true,
    variants: 1,
    ...(opts.seed !== undefined ? { seed: opts.seed } : {}),
  });
  assertNoContentViolation(res);
  const data = (await res.json()) as { images?: string[] };
  const base64 = data.images?.[0];
  if (!base64) throw new VeniceError("Venice no devolvió ninguna imagen.", 502, "upstream");
  return { base64, mime: "image/webp", blurred: res.headers.get("x-venice-is-blurred") === "true" };
}

/**
 * Genera una nueva imagen del MISMO personaje: el retrato se envía como imagen
 * de referencia a /image/edit (modelo de edición con preservación de identidad),
 * no solo se reutiliza el prompt.
 */
export async function generateFromReference(opts: { referenceBase64: string; prompt: string }): Promise<GeneratedImage> {
  const res = await veniceFetch("/image/edit", {
    model: veniceModels.imageEdit,
    image: opts.referenceBase64,
    prompt: opts.prompt,
    aspect_ratio: "3:4",
    output_format: "webp",
    safe_mode: venicePhotoSafeMode,
  });
  return readEditedImage(res);
}

/**
 * Segunda pasada de identidad: la foto generada es la imagen base y el retrato,
 * la referencia. Solo debe cambiar la cara para que coincida con el retrato.
 * /image/multi-edit usa el campo `modelId` (no `model`) y admite hasta 3 imágenes
 * en modelos que no declaran maxInputImages (como qwen-edit-uncensored).
 */
export async function refineFaceIdentity(opts: { baseBase64: string; referenceBase64: string; prompt: string }): Promise<GeneratedImage> {
  const res = await veniceFetch("/image/multi-edit", {
    modelId: veniceModels.imageEdit,
    images: [opts.baseBase64, opts.referenceBase64],
    prompt: opts.prompt,
    aspect_ratio: "3:4",
    output_format: "webp",
    safe_mode: venicePhotoSafeMode,
  });
  return readEditedImage(res);
}

async function readEditedImage(res: Response): Promise<GeneratedImage> {
  assertNoContentViolation(res);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) throw new VeniceError("Venice no devolvió ninguna imagen.", 502, "upstream");
  const mime = res.headers.get("content-type")?.split(";")[0] ?? "image/webp";
  return { base64: buf.toString("base64"), mime, blurred: res.headers.get("x-venice-is-blurred") === "true" };
}

/* ---------------------------------------------------------------- Vídeo */

export async function queueVideo(opts: { imageDataUrl: string; prompt: string }) {
  const res = await veniceFetch("/video/queue", {
    model: veniceModels.video,
    prompt: opts.prompt,
    negative_prompt: NEGATIVE_PROMPT,
    image_url: opts.imageDataUrl,
    duration: videoSettings.duration,
    resolution: videoSettings.resolution,
  });
  const data = (await res.json()) as { queue_id?: string; download_url?: string; model?: string };
  if (!data.queue_id) throw new VeniceError("Venice no aceptó la petición de vídeo.", 502, "upstream");
  return { queueId: data.queue_id, downloadUrl: data.download_url ?? null, model: data.model ?? veniceModels.video };
}

export type VideoStatus =
  | { status: "processing"; progress: number | null }
  | { status: "completed"; stream: ReadableStream<Uint8Array>; mime: string };

/** Lee entero un vídeo terminado (para subirlo a Supabase Storage). */
export async function readAll(stream: ReadableStream<Uint8Array>) {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function retrieveVideo(opts: { queueId: string; model: string; downloadUrl: string | null }): Promise<VideoStatus> {
  const res = await veniceFetch("/video/retrieve", { model: opts.model, queue_id: opts.queueId });
  const type = res.headers.get("content-type") ?? "";

  if (type.startsWith("video/")) {
    if (!res.body) throw new VeniceError("Venice devolvió un vídeo vacío.", 502, "upstream");
    return { status: "completed", stream: res.body, mime: type.split(";")[0] };
  }

  const data = (await res.json()) as { status?: string; average_execution_time?: number; execution_duration?: number };
  if (data.status === "COMPLETED" && opts.downloadUrl) {
    const file = await fetch(opts.downloadUrl, { cache: "no-store" });
    if (!file.ok) throw new VeniceError("No se pudo descargar el vídeo generado.", 502, "upstream");
    if (!file.body) throw new VeniceError("No se pudo descargar el vídeo generado.", 502, "upstream");
    return { status: "completed", stream: file.body, mime: "video/mp4" };
  }
  const progress =
    data.average_execution_time && data.execution_duration
      ? Math.min(0.95, data.execution_duration / data.average_execution_time)
      : null;
  return { status: "processing", progress };
}

export async function completeVideo(opts: { queueId: string; model: string }) {
  await veniceFetch("/video/complete", { model: opts.model, queue_id: opts.queueId }).catch(() => undefined);
}

/* ---------------------------------------------------------------- Audio */

/** Bloqueos del filtro de Gemini que Venice puede reenviar con otro texto (PROHIBITED_CONTENT, SAFETY, blocked…). */

/**
 * Convierte en voz el texto exacto de un mensaje, sin modificarlo. Una sola llamada, con tiempo máximo: si Venice o
 * el proveedor lo rechazan se lanza `content_policy`; si no responde a tiempo, `timeout`. Sin reintentos ni cambio
 * de proveedor. El mensaje del error incluye el estado HTTP y el motivo del proveedor (para el registro técnico).
 */
export async function synthesizeSpeech(opts: { text: string; voice: string; language?: string; timeoutMs?: number }): Promise<{ bytes: Uint8Array; mime: string }> {
  let res: Response;
  try {
    res = await fetch(`${VENICE_BASE_URL}/audio/speech`, {
      method: "POST",
      headers: { Authorization: `Bearer ${getVeniceKey()}`, "Content-Type": "application/json" },
      // Formato que admite el modelo (Gemini 3.8 Flash TTS solo da WAV; pedir otro devuelve 400). `language`: ajuste de
      // idioma de la voz (solo xAI; Gemini no lo recibe).
      body: JSON.stringify({ model: veniceModels.tts, voice: opts.voice, input: opts.text, response_format: ttsFormat(veniceModels.tts), ...(opts.language ? { language: opts.language } : {}) }),
      cache: "no-store",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 25_000),
    });
  } catch (e) {
    if (e instanceof VeniceError) throw e;
    if (e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError")) {
      throw new VeniceError("El servicio de voz no respondió a tiempo.", 504, "timeout");
    }
    throw new VeniceError("No se pudo conectar con Venice AI. Inténtalo de nuevo.", 502, "upstream");
  }
  noteDeprecation("/audio/speech", veniceModels.tts, res);
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const detail = providerDetail(body);
    if (isTtsPolicyRejection(res.status, body)) {
      throw new VeniceError(`TTS ${res.status}: ${detail || "rechazado por política de contenido"}`, 422, "content_policy");
    }
    const err = await toVeniceError(new Response(body, { status: res.status }));
    throw new VeniceError(`TTS ${res.status}: ${detail || err.message}`, err.status, err.code);
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch {
    throw new VeniceError("El servicio de voz no respondió a tiempo.", 504, "timeout");
  }
  if (!bytes.length) throw new VeniceError("Venice devolvió un audio vacío.", 502, "upstream");
  // El tipo real del audio (por sus bytes): si Venice redirige a otro modelo, puede cambiar de formato.
  return { bytes, mime: sniffAudioMime(bytes, res.headers.get("content-type")) };
}

/** Motivo del proveedor en un error (JSON `error` o `error.message`, o texto), acortado. */
function providerDetail(body: string): string {
  try {
    const data = JSON.parse(body) as { error?: string | { message?: string }; message?: string };
    const d = typeof data.error === "string" ? data.error : (data.error?.message ?? data.message ?? "");
    return d.replace(/\s+/g, " ").slice(0, 160);
  } catch {
    return body.replace(/\s+/g, " ").slice(0, 160);
  }
}

/** Transcribe una nota de voz en español. Devuelve el texto tal cual lo reconoce el modelo. */
export async function transcribeAudio(opts: { bytes: Uint8Array; mime: string }): Promise<string> {
  const ext = opts.mime.includes("mp4") || opts.mime.includes("m4a") || opts.mime.includes("aac") ? "m4a" : opts.mime.includes("ogg") ? "ogg" : opts.mime.includes("mpeg") ? "mp3" : opts.mime.includes("wav") ? "wav" : "webm";
  const form = new FormData();
  form.append("file", new Blob([opts.bytes as BlobPart], { type: opts.mime }), `nota.${ext}`);
  form.append("model", veniceModels.asr);
  form.append("language", "es");
  form.append("response_format", "json");
  let res: Response;
  try {
    res = await fetch(`${VENICE_BASE_URL}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${getVeniceKey()}` },
      body: form,
      signal: AbortSignal.timeout(VENICE_TIMEOUT_MS.asr),
      cache: "no-store",
    });
  } catch (e) {
    if (e instanceof VeniceError) throw e;
    if (isTimeout(e)) throw new VeniceError("La transcripción no respondió a tiempo. Inténtalo de nuevo.", 504, "timeout");
    throw new VeniceError("No se pudo conectar con Venice AI. Inténtalo de nuevo.", 502, "upstream");
  }
  noteDeprecation("/audio/transcriptions", veniceModels.asr, res);
  if (!res.ok) {
    if (res.status === 422) throw new VeniceError("No se ha podido procesar la nota de voz. Prueba a grabarla de nuevo.", 422, "bad_request");
    throw await toVeniceError(res);
  }
  const data = (await res.json()) as { text?: string };
  return (data.text ?? "").trim();
}
