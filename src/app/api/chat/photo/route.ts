import { NextResponse } from "next/server";
import { chatCompletion, generateFromReference } from "@/lib/venice/client";
import { assertImageShowsAdult, moderateWithAI } from "@/lib/safety/ai-moderation";
import { MAX_MESSAGE_LENGTH } from "@/lib/safety/moderation";
import { captionMessages, photoPrompt } from "@/lib/persona";
import { logModeration, resolveChatContext, type LocalPayload } from "@/lib/server/context";
import { badRequest, errorResponse, readJson, toDataUrl } from "@/lib/server/http";
import { insertMessages, saveMediaForCharacter } from "@/lib/server/store";
import type { ChatMessage } from "@/lib/types";

export const maxDuration = 120;

/**
 * Foto del personaje: el retrato guardado se envía a Venice /image/edit como
 * IMAGEN DE REFERENCIA, de modo que el modelo conserva la identidad visual.
 */
export async function POST(request: Request) {
  const body = await readJson<LocalPayload & { request?: string }>(request);
  const detail = body?.request?.trim() ?? "";
  if (detail.length > MAX_MESSAGE_LENGTH) return badRequest("Petición demasiado larga.");

  try {
    const ctx = await resolveChatContext(body);

    if (detail) {
      const mod = await moderateWithAI(`Photo request for an adult fictional character: ${detail}`);
      if (!mod.allowed) {
        await logModeration(ctx, mod.category, "image", detail);
        return badRequest(mod.reason, 422, { category: mod.category });
      }
    }

    const portrait = await ctx.loadPortrait();
    const [image, caption] = await Promise.all([
      generateFromReference({ referenceBase64: portrait.base64, prompt: photoPrompt(detail) }),
      chatCompletion({ messages: captionMessages(ctx.character.name, "image", detail), maxTokens: 60 }).catch(() => ""),
    ]);
    await assertImageShowsAdult(image.base64, image.mime);

    const now = Date.now();
    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      kind: "text",
      content: detail ? `📷 ¿Me mandas una foto? ${detail}` : "📷 ¿Me mandas una foto?",
      createdAt: new Date(now).toISOString(),
    };
    const photoMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "assistant",
      kind: "image",
      content: caption.replace(/^["“]|["”]$/g, ""),
      createdAt: new Date(now + 1).toISOString(),
    };

    if (ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      const bytes = new Uint8Array(Buffer.from(image.base64, "base64"));
      const mediaPath = await saveMediaForCharacter(ctx.session, ctx.character.id, bytes, image.mime);
      const messages = await insertMessages(ctx.session, ctx.conversation.id, [userMsg, { ...photoMsg, mediaPath }]);
      return NextResponse.json({ messages, blurred: image.blurred });
    }

    photoMsg.mediaUrl = toDataUrl(image.mime, image.base64);
    return NextResponse.json({ messages: [userMsg, photoMsg], blurred: image.blurred });
  } catch (e) {
    return errorResponse(e);
  }
}
