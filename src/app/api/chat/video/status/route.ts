import { NextResponse } from "next/server";
import { completeVideo, retrieveVideo } from "@/lib/venice/client";
import { VeniceError } from "@/lib/venice/config";
import { badRequest, errorResponse, readJson, verifyJob } from "@/lib/server/http";
import { getSession, isSupabaseConfigured, saveMediaForCharacter, getConversation, updateVideoMessage } from "@/lib/server/store";

export const maxDuration = 120;

/**
 * Consulta el estado de un vídeo en Venice.
 * - En proceso → JSON { status: "processing", progress }.
 * - Terminado, modo Supabase → se guarda en Storage y se devuelve el mensaje actualizado.
 * - Terminado, modo local → se devuelve el MP4 directamente (el navegador lo guarda en IndexedDB).
 */
export async function POST(request: Request) {
  const body = await readJson<{ job?: string }>(request);
  const job = await verifyJob(body?.job);
  if (!job) return badRequest("El trabajo de vídeo no es válido o ha caducado.", 410, { status: "failed" });

  try {
    let result;
    try {
      result = await retrieveVideo(job);
    } catch (e) {
      if (e instanceof VeniceError && (e.code === "content_policy" || e.code === "not_found")) {
        const error =
          e.code === "content_policy"
            ? "Venice ha rechazado el vídeo por su política de contenido."
            : "El vídeo ya no está disponible en Venice.";
        if (isSupabaseConfigured()) {
          const message = await updateVideoMessage(await getSession(), job.messageId, { status: "failed", content: error });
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
      const mediaPath = await saveMediaForCharacter(session, conv.character.id, result.bytes, result.mime);
      const message = await updateVideoMessage(session, job.messageId, { status: "ready", mediaPath });
      await completeVideo(job);
      return NextResponse.json({ status: "completed", message });
    }

    await completeVideo(job);
    return new Response(result.bytes, {
      headers: { "Content-Type": result.mime, "Cache-Control": "no-store", "X-Video-Status": "completed" },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
