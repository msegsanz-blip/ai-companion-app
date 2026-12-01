import { NextResponse } from "next/server";
import { chatCompletion, queueVideo } from "@/lib/venice/client";
import { VeniceError, veniceModels } from "@/lib/venice/config";
import { moderateWithAI } from "@/lib/safety/ai-moderation";
import { MAX_MESSAGE_LENGTH } from "@/lib/safety/moderation";
import { captionMessages, videoPrompt } from "@/lib/persona";
import { composeMediaScene } from "@/lib/media-intent";
import { logModeration, resolveChatContext, type LocalPayload } from "@/lib/server/context";
import { badRequest, errorResponse, readJson, signJob } from "@/lib/server/http";
import { insertMessages } from "@/lib/server/store";
import type { ChatMessage } from "@/lib/types";

export const maxDuration = 60;

/**
 * Vídeo del personaje (imagen a vídeo): el retrato guardado es el primer
 * fotograma, así se mantiene la identidad. Mismas vías y comprobaciones que las
 * fotos (botón o mensaje del chat con `fromChat: true`). Venice lo procesa en
 * cola; el navegador consulta el estado en /api/chat/video/status.
 */
export async function POST(request: Request) {
  const body = await readJson<LocalPayload & { request?: string; fromChat?: boolean }>(request);
  const detail = body?.request?.trim() ?? "";
  const fromChat = body?.fromChat === true;
  if (detail.length > MAX_MESSAGE_LENGTH) return badRequest("Petición demasiado larga.");

  const started = Date.now();
  try {
    const ctx = await resolveChatContext(body);
    const scene = await composeMediaScene({ kind: "video", character: ctx.character, history: ctx.history, request: detail }).catch(() => detail);

    const mod = await moderateWithAI(`Video request for an adult fictional character.\nUser request: ${detail || "(none)"}\nScene to generate: ${scene}`);
    if (!mod.allowed) {
      await logModeration(ctx, mod.category, "video", `${detail} | ${scene}`);
      return badRequest(mod.reason, 422, { category: mod.category });
    }

    const portrait = await ctx.loadPortrait();
    const [job, caption] = await Promise.all([
      queueVideo({ imageDataUrl: portrait.dataUrl, prompt: videoPrompt(scene, ctx.character.age) }),
      chatCompletion({ messages: captionMessages(ctx.character.name, "video", detail, scene), maxTokens: 60 }).catch(() => ""),
    ]);
    console.info(JSON.stringify({ event: "video_queued", model: job.model, ms: Date.now() - started, fromChat }));

    const now = Date.now();
    const videoMsgId = crypto.randomUUID();
    const userMsg: ChatMessage | null = fromChat
      ? null
      : {
          id: crypto.randomUUID(),
          role: "user",
          kind: "text",
          content: detail ? `🎬 ¿Me mandas un vídeo? ${detail}` : "🎬 ¿Me mandas un vídeo?",
          createdAt: new Date(now).toISOString(),
        };
    const videoMsg: ChatMessage = {
      id: videoMsgId,
      role: "assistant",
      kind: "video",
      // El texto se muestra solo cuando el vídeo está listo; si falla se sustituye por el error.
      content: caption.replace(/^["“]|["”]$/g, ""),
      status: "pending",
      scene,
      job: await signJob({ ...job, messageId: videoMsgId, issuedAt: now }),
      createdAt: new Date(now + 1).toISOString(),
    };

    let messages = [...(userMsg ? [userMsg] : []), videoMsg];
    if (ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      messages = await insertMessages(ctx.session, ctx.conversation.id, messages);
    }
    return NextResponse.json({ messages });
  } catch (e) {
    if (e instanceof VeniceError) {
      console.info(JSON.stringify({ event: "video_error", model: veniceModels.video, code: e.code, ms: Date.now() - started }));
    }
    return errorResponse(e);
  }
}
