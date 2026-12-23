import "server-only";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { hmac, safeEqual } from "@/lib/age/token";
import { VeniceError } from "@/lib/venice/config";
import { StoreError } from "@/lib/server/store";
import { publicText, statusMessage } from "@/lib/kascai/errors";

/**
 * Respuesta de error. Los mensajes preparados para el usuario se devuelven tal cual; los errores internos (500: base
 * de datos, Storage, configuración) se registran en el servidor con una referencia y el usuario recibe un mensaje
 * genérico con esa referencia, nunca el texto de Postgres, Storage o el proveedor (S-8).
 */
export function errorResponse(e: unknown) {
  // Mensajes del proveedor: sin su nombre ni detalles internos (UX-014); el código técnico se mantiene.
  if (e instanceof VeniceError) return NextResponse.json({ error: publicText(e.message, e.status), code: e.code }, { status: e.status });
  if (e instanceof StoreError && e.status !== 500) {
    const code = (e as StoreError & { code?: string }).code ?? "storage";
    return NextResponse.json({ error: e.message, code }, { status: e.status });
  }
  const ref = crypto.randomUUID().slice(0, 8);
  console.error(JSON.stringify({ event: "internal_error", ref, name: e instanceof Error ? e.name : typeof e, message: e instanceof Error ? e.message.slice(0, 500) : String(e).slice(0, 500) }));
  // La referencia viaja aparte (el navegador la muestra como «Código de soporte»), no dentro del mensaje.
  return NextResponse.json({ error: statusMessage(500), code: "internal", ref }, { status: 500 });
}

export const badRequest = (error: string, status = 400, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error, ...extra }, { status });

/** Petición del propio sitio (cabecera Origin), además de las cookies SameSite=Lax: para operaciones destructivas. */
export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    return !!host && new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function readJson<T>(request: Request): Promise<T | null> {
  return (await request.json().catch(() => null)) as T | null;
}

/* ------------------------------------------------------- Imágenes (data URL) */

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const DATA_URL_RE = /^data:(image\/(?:webp|png|jpeg));base64,([A-Za-z0-9+/=]+)$/;

export type DecodedImage = { mime: string; base64: string; bytes: Uint8Array; dataUrl: string };

export function decodeImageDataUrl(dataUrl: unknown): DecodedImage | null {
  if (typeof dataUrl !== "string") return null;
  const m = DATA_URL_RE.exec(dataUrl);
  if (!m) return null;
  const bytes = new Uint8Array(Buffer.from(m[2], "base64"));
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) return null;
  return { mime: m[1], base64: m[2], bytes, dataUrl };
}

/* --------------------------------------------------------- Audio (data URL) */

const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
// MediaRecorder: audio/webm;codecs=opus (Chrome, Firefox, Android) o audio/mp4 (Safari, iOS).
const AUDIO_DATA_URL_RE = /^data:(audio\/(?:webm|ogg|mp4|mpeg|wav|x-m4a|aac))(?:;codecs=[A-Za-z0-9.,"-]+)?;base64,([A-Za-z0-9+/=]+)$/;

export type DecodedAudio = { mime: string; bytes: Uint8Array };

export function decodeAudioDataUrl(dataUrl: unknown): DecodedAudio | null {
  if (typeof dataUrl !== "string") return null;
  const m = AUDIO_DATA_URL_RE.exec(dataUrl);
  if (!m) return null;
  const bytes = new Uint8Array(Buffer.from(m[2], "base64"));
  if (bytes.length < 500 || bytes.length > MAX_AUDIO_BYTES) return null;
  return { mime: m[1], bytes };
}

export const toDataUrl = (mime: string, base64: string) => `data:${mime};base64,${base64}`;

/* -------------------------------------------------- Firma de imágenes de Venice */

const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

/**
 * Firma una imagen generada por Venice. Al guardar el personaje o al usarla como
 * referencia se comprueba la firma: así nadie puede subir la foto de una persona
 * real haciéndola pasar por el retrato generado.
 */
export const signImage = (bytes: Uint8Array, context: string) => hmac(`img:${sha256(bytes)}:${sha256(context)}`);

export async function verifyImageSignature(bytes: Uint8Array, context: string, token: unknown) {
  return typeof token === "string" && token.length > 0 && safeEqual(await signImage(bytes, context), token);
}

/**
 * Contexto al que se liga la firma del retrato: nombre + descripción + edad. Cambiar
 * cualquiera de ellos invalida el retrato. Sin edad (parejas creadas antes), el formato anterior.
 */
/** Contexto de la firma de las fotos de la pareja en modo local (ligadas a esa pareja). */
export const photoContext = (name: string, appearance: string, age?: number) => `photo:${portraitContext(name, appearance, age)}`;

export const portraitContext = (name: string, appearance: string, age?: number) =>
  age === undefined ? `${name.trim()}\n${appearance.trim()}` : `${name.trim()}\n${appearance.trim()}\n${age}`;

/* --------------------------------------------------------- Trabajos de vídeo */

/** holdId: reserva de cobro del vídeo (Supabase); se confirma al terminar y se libera si falla. */
export type VideoJob = { queueId: string; model: string; downloadUrl: string | null; messageId: string; issuedAt: number; holdId?: string; frameModel?: string; frameImages?: number; offerId?: string; usageKey?: string };

/**
 * Plazo de una generación de vídeo: mientras no se cumple, un vídeo que Venice sigue procesando se considera activo y
 * su reserva no se libera (cada consulta la prolonga, 0017). Pasado el plazo, si sigue sin terminar, se da por fallido.
 * Coincide con `video.hold_max_minutes` (180) de la base de datos.
 */
export const VIDEO_DEADLINE_MS = 3 * 60 * 60 * 1000;
/** Un trabajo más antiguo que esto ya no se consulta en Venice (no conserva los vídeos tanto tiempo). */
export const VIDEO_JOB_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export async function signJob(job: VideoJob) {
  const payload = Buffer.from(JSON.stringify(job)).toString("base64url");
  return `${payload}.${await hmac(`job:${payload}`)}`;
}


/**
 * Trabajo firmado por el servidor, aunque haya caducado (para liberar su reserva de cobro). Solo se acepta
 * con una firma válida: nunca un trabajo inventado o modificado por el navegador.
 */
export async function readJob(token: unknown): Promise<{ job: VideoJob; pastDeadline: boolean; tooOld: boolean } | null> {
  if (typeof token !== "string") return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig || !safeEqual(await hmac(`job:${payload}`), sig)) return null;
  try {
    const job = JSON.parse(Buffer.from(payload, "base64url").toString()) as VideoJob;
    const age = Date.now() - job.issuedAt;
    return { job, pastDeadline: age > VIDEO_DEADLINE_MS, tooOld: age > VIDEO_JOB_MAX_AGE_MS };
  } catch {
    return null;
  }
}
