import { after, NextResponse } from "next/server";
import { completeVideo, readAll, retrieveVideo, type VideoStatus } from "@/lib/venice/client";
import { VeniceError } from "@/lib/venice/config";
import { badRequest, readJob, readJson, type VideoJob } from "@/lib/server/http";
import { extendHold, offerSettle, release, settleVideo, undeliveredVideoMessage } from "@/lib/server/billing";
import { sourceOf, usageFinish } from "@/lib/server/quotas";
import { imageCost, videoCost } from "@/lib/server/costs";
import {
  conversationForMessage,
  discardMedia,
  getMessage,
  getSession,
  isSupabaseConfigured,
  saveMediaForCharacter,
  updateVideoMessage,
  type Session,
} from "@/lib/server/store";
import type { ChatMessage } from "@/lib/types";

export const maxDuration = 120;

const TIMED_OUT = "El vídeo no se terminó a tiempo. No se han descontado créditos.";
const log = (fields: Record<string, unknown>) => console.info(JSON.stringify({ event: "video_status", ...fields }));

/** Respuesta según el estado YA guardado del mensaje (cerrado por esta consulta o por otra simultánea). */
function closedResponse(message: ChatMessage | null) {
  if (message?.status === "ready") return NextResponse.json({ status: "completed", message });
  if (message?.status === "failed" || message?.status === "locked") return NextResponse.json({ status: "failed", error: message.content, message }, { status: 410 });
  // Sigue pendiente (no debería ocurrir): el navegador vuelve a consultar.
  return NextResponse.json({ status: "processing", progress: null });
}

/** Estado actual del mensaje cuando otra consulta lo cerró antes que esta. */
async function currentResponse(session: Session, conversationId: string, messageId: string) {
  return closedResponse(await getMessage(session, conversationId, messageId));
}

/**
 * Generación fallida o atascada: devuelve la reserva (una sola vez, motivo «failed»; si ya se cobró, no hace nada) y
 * marca el mensaje como fallido SOLO si sigue pendiente. Si otra consulta ya lo entregó, se devuelve el vídeo listo.
 */
async function failVideo(session: Session, conversationId: string, job: VideoJob, error: string, status = 200) {
  if (job.holdId) await release(session, job.holdId, "failed");
  await usageFinish(session, usageKeyOf(job), { outcome: "failed", source: "none", holdId: job.holdId ?? null });
  const message = await closeFailed(session, job, error);
  if (!message) return currentResponse(session, conversationId, job.messageId);
  return NextResponse.json({ status: "failed", error, message }, { status });
}

/** Registro de consumo del vídeo: el del intento de la tarjeta (0030) o, si no, el del mensaje. */
const usageKeyOf = (job: VideoJob) => job.usageKey ?? `video-${job.messageId}`;

/**
 * Vídeo no entregado (sin cargo). Si salió de una tarjeta (0030), la tarjeta vuelve a estar disponible en el mismo
 * mensaje, con el aviso del fallo, para reintentarlo; si no, el mensaje queda como fallido (como antes).
 */
async function closeFailed(session: Session, job: VideoJob, error: string): Promise<ChatMessage | null> {
  if (!job.offerId) return updateVideoMessage(session, job.messageId, { status: "failed", content: error });
  const message = await updateVideoMessage(session, job.messageId, { status: "locked", content: error });
  await offerSettle(session, job.offerId, false).catch(() => {});
  return message ? { ...message, offer: { id: job.offerId, kind: "video_5s", status: "open" } } : null;
}

/**
 * Fallo transitorio al consultar (red, proveedor, base de datos, descarga cortada…): el estado real del vídeo no se
 * ha podido determinar, así que NO es un fallo del vídeo. No se toca el mensaje ni la reserva; el navegador mantiene
 * la tarjeta de generación y vuelve a consultar. La referencia solo va al registro del servidor.
 */
function transientResponse(e: unknown, job: VideoJob) {
  const ref = crypto.randomUUID().slice(0, 8);
  console.warn(
    JSON.stringify({
      event: "video_status",
      outcome: "transient_error",
      ref,
      messageId: job.messageId,
      name: e instanceof Error ? e.name : typeof e,
      code: e instanceof VeniceError ? e.code : undefined,
      message: e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300),
    }),
  );
  return NextResponse.json({ status: "unknown", retry: true }, { status: 503, headers: { "Retry-After": "10" } });
}

/**
 * Consulta el estado de un vídeo en Venice.
 * - En proceso → JSON { status: "processing", progress }. La reserva sigue vigente mientras se consulta (0017).
 * - Terminado, modo Supabase → PRIMERO se cobra (billing_settle_video) y solo si el cobro se confirma se guarda en
 *   Storage y se entrega. Si la reserva caducó y no se puede volver a cobrar, el vídeo NO se entrega.
 * - Terminado, modo local → se reenvía el MP4 en streaming (sin cuentas ni cobros); el navegador lo guarda en IndexedDB.
 * - Pasado el plazo (3 h) sin terminar → fallido y reserva devuelta. Nunca se libera sin preguntar antes a Venice.
 */
export async function POST(request: Request) {
  const body = await readJson<{ job?: string }>(request);
  const read = await readJob(body?.job);
  if (!read) return badRequest("El trabajo de vídeo no es válido o ha caducado.", 410, { status: "failed" });
  const { job, pastDeadline, tooOld } = read;

  try {
    const session = isSupabaseConfigured() ? await getSession() : null;
    // Un mensaje ya cerrado no se vuelve a procesar (consultas repetidas o simultáneas): ni otro cobro ni otra subida.
    // La pareja se deduce del propio mensaje del vídeo (nunca de «la conversación más reciente»): así el vídeo se
    // guarda en la pareja que lo generó aunque el usuario haya cambiado de pareja mientras tanto. Terminar un vídeo ya
    // reservado no genera ningún coste nuevo, por eso se completa aunque la pareja se haya bloqueado después.
    const conv = session ? await conversationForMessage(session, job.messageId) : null;
    if (session) {
      if (!conv) return badRequest("Conversación no encontrada.", 404);
      const current = await getMessage(session, conv.id, job.messageId);
      if (!current) return badRequest("Vídeo no encontrado.", 404);
      if (current.status === "ready") return NextResponse.json({ status: "completed", message: current });
      if (current.status === "failed") return NextResponse.json({ status: "failed", error: current.content, message: current }, { status: 410 });
      // Tarjeta (0030) que volvió a estar disponible: este trabajo ya terminó sin cargo.
      if (current.status === "locked") return NextResponse.json({ status: "failed", error: current.content, message: current }, { status: 410 });
      // Un trabajo anterior del mismo mensaje (tarjeta reintentada desde otro dispositivo) no toca el intento actual.
      if (current.status === "pending" && typeof current.job === "string" && current.job !== body?.job) return NextResponse.json({ status: "processing", progress: null });
    }

    if (tooOld) {
      if (session) return await failVideo(session, conv!.id, job, TIMED_OUT, 410);
      return badRequest("El trabajo de vídeo no es válido o ha caducado.", 410, { status: "failed" });
    }

    let result: VideoStatus;
    try {
      result = await retrieveVideo(job);
    } catch (e) {
      if (e instanceof VeniceError && (e.code === "content_policy" || e.code === "not_found")) {
        const error =
          e.code === "content_policy"
            ? "No se ha podido crear este vídeo: no ha superado los filtros de contenido. No se han descontado créditos."
            : "El vídeo ya no está disponible. No se han descontado créditos.";
        if (session) return await failVideo(session, conv!.id, job, error);
        return NextResponse.json({ status: "failed", error });
      }
      throw e;
    }

    if (result.status === "processing") {
      if (pastDeadline) {
        // Atascado más allá del plazo: se da por fallido (motivo «failed»: nunca se cobrará ni entregará después).
        log({ outcome: "deadline", holdId: job.holdId ?? null });
        if (session) return await failVideo(session, conv!.id, job, TIMED_OUT, 410);
        return badRequest("El trabajo de vídeo no es válido o ha caducado.", 410, { status: "failed" });
      }
      // Generación activa: la reserva no caduca mientras se sigue consultando.
      if (session && job.holdId) await extendHold(session, job.holdId);
      return NextResponse.json(result);
    }

    if (!session) {
      // Se borra de Venice solo cuando el navegador ha terminado de recibirlo.
      after(() => completeVideo(job));
      return new Response(result.stream, {
        headers: { "Content-Type": result.mime, "Cache-Control": "no-store", "X-Video-Status": "completed" },
      });
    }

    // Terminado: cobrar ANTES de entregar. Trabajos anteriores al cobro de vídeo (sin reserva) se entregan como antes.
    if (job.holdId) {
      const settled = await settleVideo(session, job.holdId, job.messageId);
      if (settled !== "captured") {
        log({ outcome: "not_delivered", reason: settled, holdId: job.holdId });
        await result.stream.cancel().catch(() => undefined);
        const error = undeliveredVideoMessage(settled);
        await usageFinish(session, usageKeyOf(job), { outcome: "failed", source: "none", holdId: job.holdId });
        const message = await closeFailed(session, job, error);
        if (!message) return currentResponse(session, conv!.id, job.messageId);
        await completeVideo(job);
        return NextResponse.json({ status: "failed", error, message, code: settled }, { status: settled === "released" ? 200 : 402 });
      }
    }
    // Cobrado (una sola vez). Si guardar falla, la siguiente consulta lo reintenta sin volver a cobrar.
    const mediaPath = await saveMediaForCharacter(session, conv!.character.id, await readAll(result.stream), result.mime);
    const message = await updateVideoMessage(session, job.messageId, { status: "ready", mediaPath }).catch(async (e) => {
      // No se pudo anotar: el archivo no queda huérfano y la siguiente consulta lo vuelve a intentar (ya cobrado).
      await discardMedia(session, mediaPath);
      throw e;
    });
    if (!message) {
      // Otra consulta simultánea ya cerró este vídeo: esta copia sobra (sin duplicados ni archivos huérfanos).
      log({ outcome: "already_closed", messageId: job.messageId });
      await discardMedia(session, mediaPath);
      return currentResponse(session, conv!.id, job.messageId);
    }
    await completeVideo(job);
    if (job.offerId) await offerSettle(session, job.offerId, true).catch(() => {});
    // Registro de consumo (0025): entregado una sola vez (usage_finish es idempotente). Origen y créditos de la reserva.
    const held = job.holdId ? (await session.db.from("generation_holds").select("source,credits").eq("id", job.holdId).eq("user_id", session.userId).maybeSingle()).data : null;
    await usageFinish(session, usageKeyOf(job), { outcome: "ok", source: sourceOf(held?.source as string | undefined), credits: (held?.credits as number | undefined) ?? 0, costUsd: videoWithFrameCost(job), holdId: job.holdId ?? null });
    return NextResponse.json({ status: "completed", message });
  } catch (e) {
    return transientResponse(e, job);
  }
}

/** Coste estimado del vídeo entregado más, en una escena nueva, las imágenes de su imagen de partida (sin tarifa: null). */
function videoWithFrameCost(job: { model: string; frameModel?: string; frameImages?: number }): number | null {
  const video = videoCost(job.model);
  if (!job.frameImages || !job.frameModel) return video;
  const frame = imageCost(job.frameModel, job.frameImages);
  return video === null || frame === null ? null : Math.round((video + frame) * 1e6) / 1e6;
}
