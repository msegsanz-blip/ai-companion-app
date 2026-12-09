import { after, NextResponse } from "next/server";
import { completeVideo, readAll, retrieveVideo } from "@/lib/venice/client";
import { VeniceError } from "@/lib/venice/config";
import { badRequest, errorResponse, readJob, readJson, type VideoJob } from "@/lib/server/http";
import { capture, release } from "@/lib/server/billing";
import { getSession, isSupabaseConfigured, saveMediaForCharacter, getConversation, updateVideoMessage, type Session } from "@/lib/server/store";

/** Confirma o libera la reserva de cobro del vídeo (solo la del usuario de la sesión; de un solo efecto). */
async function settleHold(session: Session, job: VideoJob, action: "capture" | "release" | "expire") {
  if (!job.holdId) return;
  if (action === "capture") {
    const r = await capture(session, job.holdId, { messageId: job.messageId });
    // Ya liberada (no debería pasar: la reserva caduca después del trabajo): se entrega sin cobrar, nunca dos veces.
    if (r !== "captured") console.info(JSON.stringify({ event: "billing", fn: "video_capture", outcome: r }));
  } else await release(session, job.holdId, action === "expire" ? "expired" : "failed");
}

export const maxDuration = 120;

/**
 * Consulta el estado de un vídeo en Venice.
 * - En proceso → JSON { status: "processing", progress }.
 * - Terminado, modo Supabase → se guarda en Storage y se devuelve el mensaje actualizado.
 * - Terminado, modo local → se reenvía el MP4 en streaming (sin cargarlo entero en memoria
 *   ni chocar con el límite de tamaño de respuesta de Vercel); el navegador lo guarda en IndexedDB.
 */
export async function POST(request: Request) {
  const body = await readJson<{ job?: string }>(request);
  const read = await readJob(body?.job);
  if (!read) return badRequest("El trabajo de vídeo no es válido o ha caducado.", 410, { status: "failed" });
  const { job } = read;
  if (read.expired) {
    // Caducado sin terminar: se devuelve la reserva (créditos o vídeo del plan) y se marca como fallido.
    const error = "El vídeo no se terminó a tiempo. No se han descontado créditos.";
    if (isSupabaseConfigured()) {
      const session = await getSession();
      await settleHold(session, job, "expire");
      const message = await updateVideoMessage(session, job.messageId, { status: "failed", content: error }).catch(() => undefined);
      return NextResponse.json({ status: "failed", error, message }, { status: 410 });
    }
    return badRequest("El trabajo de vídeo no es válido o ha caducado.", 410, { status: "failed" });
  }

  try {
    let result;
    try {
      result = await retrieveVideo(job);
    } catch (e) {
      if (e instanceof VeniceError && (e.code === "content_policy" || e.code === "not_found")) {
        const error =
          e.code === "content_policy"
            ? "Venice ha rechazado el vídeo por su política de contenido. No se han descontado créditos."
            : "El vídeo ya no está disponible en Venice. No se han descontado créditos.";
        if (isSupabaseConfigured()) {
          const session = await getSession();
          await settleHold(session, job, "release");
          const message = await updateVideoMessage(session, job.messageId, { status: "failed", content: error });
          return NextResponse.json({ status: "failed", error, message });
        }
        return NextResponse.json({ status: "failed", error });
      }
      throw e;
    }

    if (result.status === "processing") return NextResponse.json(result);

    if (isSupabaseConfigured()) {
      const session = await getSession();
      const conv = await getConversation(session);
      if (!conv) return badRequest("Conversación no encontrada.", 404);
      const mediaPath = await saveMediaForCharacter(session, conv.character.id, await readAll(result.stream), result.mime);
      const message = await updateVideoMessage(session, job.messageId, { status: "ready", mediaPath });
      // Entregado: se cobra una sola vez (confirmar otra vez la misma reserva no vuelve a cobrar).
      await settleHold(session, job, "capture");
      await completeVideo(job);
      return NextResponse.json({ status: "completed", message });
    }

    // Se borra de Venice solo cuando el navegador ha terminado de recibirlo.
    after(() => completeVideo(job));
    return new Response(result.stream, {
      headers: { "Content-Type": result.mime, "Cache-Control": "no-store", "X-Video-Status": "completed" },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
