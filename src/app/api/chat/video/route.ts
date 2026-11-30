import { NextResponse } from "next/server";
import { chatCompletion, queueVideo } from "@/lib/venice/client";
import { moderateWithAI } from "@/lib/safety/ai-moderation";
import { MAX_MESSAGE_LENGTH } from "@/lib/safety/moderation";
import { captionMessages, videoPrompt } from "@/lib/persona";
import { logModeration, resolveChatContext, type LocalPayload } from "@/lib/server/context";
import { badRequest, errorResponse, readJson, signJob } from "@/lib/server/http";
import { insertMessages } from "@/lib/server/store";
import type { ChatMessage } from "@/lib/types";

export const maxDuration = 60;

/**
 * Vídeo del personaje (imagen a vídeo): el retrato guardado es el primer
 * fotograma, así se mantiene la identidad. Venice lo procesa en cola; el
 * navegador consulta el estado en /api/chat/video/status.
 */
export async function POST(request: Request) {
  const body = await readJson<LocalPayload & { request?: string }>(request);
  const detail = body?.request?.trim() ?? "";
  if (detail.length > MAX_MESSAGE_LENGTH) return badRequest("Petición demasiado larga.");

  try {
    const ctx = await resolveChatContext(body);

    if (detail) {
      const mod = await moderateWithAI(`Video request for an adult fictional character: ${detail}`);
      if (!mod.allowed) {
        await logModeration(ctx, mod.category, "video", detail);
        return badRequest(mod.reason, 422, { category: mod.category });
      }
    }

    const portrait = await ctx.loadPortrait();
    const [job, caption] = await Promise.all([
      queueVideo({ imageDataUrl: portrait.dataUrl, prompt: videoPrompt(detail) }),
      chatCompletion({ messages: captionMessages(ctx.character.name, "video", detail), maxTokens: 60 }).catch(() => ""),
    ]);

    const now = Date.now();
    const videoMsgId = crypto.randomUUID();
    const userMsg: ChatMessage = {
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
      content: caption.replace(/^["“]|["”]$/g, ""),
      status: "pending",
      job: await signJob({ ...job, messageId: videoMsgId, issuedAt: now }),
      createdAt: new Date(now + 1).toISOString(),
    };

    let messages = [userMsg, videoMsg];
    if (ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      messages = await insertMessages(ctx.session, ctx.conversation.id, messages);
    }
    return NextResponse.json({ messages });
  } catch (e) {
    return errorResponse(e);
  }
}
