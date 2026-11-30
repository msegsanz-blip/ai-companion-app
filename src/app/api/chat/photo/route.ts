import { NextResponse } from "next/server";
import { chatCompletion, generateFromReference, type GeneratedImage } from "@/lib/venice/client";
import { VeniceError, veniceModels, veniceSafeMode } from "@/lib/venice/config";
import { assertImageShowsAdult, moderateWithAI } from "@/lib/safety/ai-moderation";
import { MAX_MESSAGE_LENGTH } from "@/lib/safety/moderation";
import { captionMessages, photoPrompt } from "@/lib/persona";
import { composeMediaScene } from "@/lib/media-intent";
import { logModeration, resolveChatContext, type LocalPayload } from "@/lib/server/context";
import { badRequest, errorResponse, readJson, toDataUrl } from "@/lib/server/http";
import { insertMessages, saveMediaForCharacter } from "@/lib/server/store";
import type { ChatMessage } from "@/lib/types";

export const maxDuration = 120;

/**
 * Foto del personaje. Vías de entrada (mismas comprobaciones en todas):
 *  - botón «Pedir foto» (con o sin texto de detalle);
 *  - mensaje del chat en el que se ha detectado la intención (`fromChat: true`).
 *
 * El retrato guardado se envía a Venice /image/edit como IMAGEN DE REFERENCIA
 * para conservar la identidad; la escena se compone con el contexto de la conversación.
 */
export async function POST(request: Request) {
  const body = await readJson<LocalPayload & { request?: string; fromChat?: boolean }>(request);
  const detail = body?.request?.trim() ?? "";
  const fromChat = body?.fromChat === true;
  if (detail.length > MAX_MESSAGE_LENGTH) return badRequest("Petición demasiado larga.");

  const started = Date.now();
  try {
    const ctx = await resolveChatContext(body);
    const scene = await composeMediaScene({ kind: "image", character: ctx.character, history: ctx.history, request: detail });

    // Moderación de texto (reglas locales + clasificador de IA) sobre la petición y la escena final.
    const mod = await moderateWithAI(`Photo request for an adult fictional character.\nUser request: ${detail || "(none)"}\nScene to generate: ${scene}`);
    if (!mod.allowed) {
      await logModeration(ctx, mod.category, "image", `${detail} | ${scene}`);
      return badRequest(mod.reason, 422, { category: mod.category });
    }

    const portrait = await ctx.loadPortrait();
    const captionPromise = chatCompletion({ messages: captionMessages(ctx.character.name, "image", detail, scene), maxTokens: 60 }).catch(() => "");

    let image: GeneratedImage = await generateFromReference({
      referenceBase64: portrait.base64,
      prompt: photoPrompt(scene, ctx.character.appearance),
    });
    let retried = false;
    if (image.blurred && veniceSafeMode) {
      // safe_mode de Venice ha clasificado la foto como adulta y la ha difuminado:
      // un reintento con una versión más recatada de la misma escena.
      retried = true;
      image = await generateFromReference({
        referenceBase64: portrait.base64,
        prompt: photoPrompt(scene, ctx.character.appearance, { modest: true }),
      });
    }
    log({ ms: Date.now() - started, blurred: image.blurred, retried, fromChat });
    if (image.blurred) {
      throw new VeniceError(
        "Venice ha clasificado esta foto como contenido para adultos y su filtro la ha difuminado. No se ha enviado; prueba con otra escena o ropa.",
        422,
        "content_policy",
      );
    }
    await assertImageShowsAdult(image.base64, image.mime);
    const caption = (await captionPromise).replace(/^["“]|["”]$/g, "");

    const now = Date.now();
    const photoMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "assistant",
      kind: "image",
      content: caption,
      createdAt: new Date(now + 1).toISOString(),
    };
    // Desde el chat, el mensaje del usuario ya está guardado: solo se añade la foto.
    const userMsg: ChatMessage | null = fromChat
      ? null
      : {
          id: crypto.randomUUID(),
          role: "user",
          kind: "text",
          content: detail ? `📷 ¿Me mandas una foto? ${detail}` : "📷 ¿Me mandas una foto?",
          createdAt: new Date(now).toISOString(),
        };

    if (ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      const bytes = new Uint8Array(Buffer.from(image.base64, "base64"));
      const mediaPath = await saveMediaForCharacter(ctx.session, ctx.character.id, bytes, image.mime);
      const messages = await insertMessages(ctx.session, ctx.conversation.id, [
        ...(userMsg ? [userMsg] : []),
        { ...photoMsg, mediaPath },
      ]);
      return NextResponse.json({ messages });
    }

    photoMsg.mediaUrl = toDataUrl(image.mime, image.base64);
    return NextResponse.json({ messages: [...(userMsg ? [userMsg] : []), photoMsg] });
  } catch (e) {
    if (e instanceof VeniceError) log({ ms: Date.now() - started, error: e.code, fromChat });
    return errorResponse(e);
  }
}

/** Registro técnico sin contenido del usuario ni claves (visible en los logs de Vercel). */
function log(data: Record<string, unknown>) {
  console.info(JSON.stringify({ event: "photo", model: veniceModels.imageEdit, safeMode: veniceSafeMode, ...data }));
}
