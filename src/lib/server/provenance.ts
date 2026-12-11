import "server-only";
import { createHash } from "node:crypto";
import type { DecodedImage } from "@/lib/server/http";
import type { Session } from "@/lib/server/store";

/**
 * Procedencia de las imágenes que pueden animarse en vídeo (migración 0021).
 *
 * Solo el retrato de la pareja y las fotos que la pareja envía en el chat, generados y validados por Kascai, se
 * registran (con el SHA-256 de sus bytes exactos) en el momento de generarlos. Antes de un vídeo, el servidor lee el
 * archivo desde la ruta REGISTRADA (nunca desde una ruta, nombre o URL del cliente o del mensaje), recalcula el hash y
 * exige que coincida. La validación de edad va ligada a ese hash. Las fotos subidas por el usuario nunca se registran.
 */

export type ProvenanceSource = "portrait" | "chat_photo";
export type Validation = "verified" | "pending" | "rejected";
export type ProvenanceRow = {
  id: string;
  source: ProvenanceSource;
  bucket: "media" | "locked";
  path: string;
  sha256: string;
  mime: string;
  validation: Validation;
  message_id: string | null;
  media_item_id: string | null;
  item_locked: boolean | null;
};

const ANIMATABLE_MIME = new Set(["image/webp", "image/png", "image/jpeg"]);

export const sha256Hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const log = (data: Record<string, unknown>) => console.info(JSON.stringify({ event: "provenance", ...data }));

/**
 * Registra una imagen generada y validada por Kascai. Se llama SOLO después de superar los controles (moderación y
 * edad) y de guardar el archivo. Si falla, no se interrumpe la entrega de la imagen: simplemente no podrá animarse
 * (falla cerrado) y queda constancia en el registro.
 */
export async function recordProvenance(
  session: Session,
  input: {
    characterId: string;
    source: ProvenanceSource;
    bucket: "media" | "locked";
    path: string;
    bytes: Uint8Array;
    mime: string;
    messageId?: string;
    mediaItemId?: string;
    ref?: string;
  },
): Promise<boolean> {
  const sha256 = sha256Hex(input.bytes);
  const { error } = await session.db.from("media_provenance").insert({
    user_id: session.userId,
    character_id: input.characterId,
    source: input.source,
    bucket: input.bucket,
    path: input.path,
    sha256,
    mime: input.mime,
    validation: "verified",
    validated_at: new Date().toISOString(),
    message_id: input.messageId ?? null,
    media_item_id: input.mediaItemId ?? null,
  });
  if (error) {
    log({ ref: input.ref, op: "record", source: input.source, outcome: "failed", code: error.code });
    return false;
  }
  return true;
}

/** Retrato y fotos registradas de UNA pareja del usuario, en una sola consulta. */
export async function provenanceForVideo(session: Session, characterId: string, messageIds: string[], itemIds: string[]): Promise<ProvenanceRow[]> {
  const { data, error } = await session.db.rpc("media_provenance_for_video", {
    p_user: session.userId,
    p_character: characterId,
    p_messages: messageIds,
    p_items: itemIds,
  });
  if (error) throw new ProvenanceError("unavailable", error.code);
  return (data ?? []) as ProvenanceRow[];
}

export type ProvenanceFailure = "missing" | "locked" | "integrity" | "rejected" | "busy" | "unavailable" | "storage";

export class ProvenanceError extends Error {
  constructor(
    public reason: ProvenanceFailure,
    public detail?: string,
  ) {
    super(reason);
  }
}

/** Mensajes para el usuario (sin detalles técnicos). Ninguno cobra: la reserva se libera. */
export const PROVENANCE_MESSAGES: Record<ProvenanceFailure, string> = {
  missing:
    "Solo puedo hacer vídeos a partir de mi retrato o de fotos que te haya enviado yo, y no he podido verificar el origen de esta imagen.",
  locked: "Esa foto sigue bloqueada; desbloquéala primero para poder hacer un vídeo a partir de ella.",
  integrity: "No he podido verificar esta imagen, así que no puedo hacer un vídeo con ella.",
  rejected: "Esta imagen no ha superado el control de seguridad, así que no puedo hacer un vídeo con ella.",
  busy: "Estoy comprobando esta imagen en este momento. Vuelve a pedirme el vídeo en unos segundos.",
  unavailable: "No he podido comprobar la imagen ahora mismo. Inténtalo de nuevo en un momento.",
  storage: "No he podido leer la imagen ahora mismo. Inténtalo de nuevo en un momento.",
};

/**
 * Lee el archivo REGISTRADO (clave de servicio; la ruta viene del registro, que ya está limitado al usuario y a la
 * pareja) y comprueba su integridad. Una sola descarga: los bytes devueltos son exactamente los que se han comprobado
 * y los que se envían al modelo de vídeo.
 */
export async function loadVerifiedImage(session: Session, row: ProvenanceRow, ref?: string): Promise<DecodedImage & { sha256: string; hashMs: number }> {
  if (row.item_locked) throw new ProvenanceError("locked");
  if (!ANIMATABLE_MIME.has(row.mime) || !row.path.startsWith(`${session.userId}/`)) throw new ProvenanceError("integrity", "row");
  const { data: blob, error } = await session.db.storage.from(row.bucket).download(row.path);
  if (error || !blob) {
    log({ ref, op: "load", outcome: "storage_failed", source: row.source });
    throw new ProvenanceError("storage");
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const t = performance.now();
  const sha256 = sha256Hex(bytes);
  const hashMs = performance.now() - t;
  if (sha256 !== row.sha256) {
    log({ ref, op: "verify", outcome: "integrity_mismatch", source: row.source, provenance: row.id });
    throw new ProvenanceError("integrity", "hash");
  }
  const base64 = Buffer.from(bytes).toString("base64");
  return { bytes, mime: row.mime, base64, dataUrl: `data:${row.mime};base64,${base64}`, sha256, hashMs };
}

/**
 * Estado de validación de una imagen ya comprobada en integridad. verified → se puede animar sin más comprobaciones.
 * pending (imagen anterior a 0021) → UNA comprobación de edad, reservada en la base de datos para no duplicarla con
 * peticiones simultáneas; el resultado queda ligado al hash. rejected → bloqueada.
 */
export async function ensureValidated(
  session: Session,
  row: ProvenanceRow,
  sha256: string,
  check: () => Promise<void>,
  ref?: string,
): Promise<"verified" | "checked"> {
  if (row.validation === "verified") return "verified";
  if (row.validation === "rejected") throw new ProvenanceError("rejected");
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await session.db.rpc(fn, { p_user: session.userId, p_id: row.id, p_sha256: sha256, ...args });
    if (error) throw new ProvenanceError("unavailable", error.code);
    return data as string;
  };
  const claim = await rpc("media_provenance_claim", {});
  if (claim === "verified") return "verified";
  if (claim === "rejected") throw new ProvenanceError("rejected");
  if (claim === "busy") throw new ProvenanceError("busy");
  if (claim !== "claimed") throw new ProvenanceError("integrity", claim);
  try {
    await check();
  } catch (e) {
    // Rechazo del control (menor o no verificable) → rechazada para siempre; fallo técnico → sigue pendiente.
    const rejected = (e as { code?: string })?.code === "content_policy";
    await rpc("media_provenance_settle", { p_outcome: rejected ? "rejected" : "release" }).catch(() => undefined);
    log({ ref, op: "legacy_check", outcome: rejected ? "rejected" : "failed", source: row.source });
    throw e;
  }
  await rpc("media_provenance_settle", { p_outcome: "verified" });
  log({ ref, op: "legacy_check", outcome: "verified", source: row.source });
  return "checked";
}
