import { NextResponse } from "next/server";
import { chatCompletion, generateFromReference } from "@/lib/venice/client";
import { promptLimit, VeniceError, veniceModels, veniceSafeMode } from "@/lib/venice/config";
import { assertImageShowsAdult, moderateWithAI } from "@/lib/safety/ai-moderation";
import { MAX_MESSAGE_LENGTH } from "@/lib/safety/moderation";
import { captionMessages, photoPrompt } from "@/lib/persona";
import { composeMediaScene, stripMediaMarkers } from "@/lib/media-intent";
import { logModeration, resolveChatContext, type ChatContext, type LocalPayload } from "@/lib/server/context";
import { badRequest, readJson, toDataUrl } from "@/lib/server/http";
import { insertMessages, saveMediaForCharacter } from "@/lib/server/store";
import { logMedia, mediaFailure, MediaStageError } from "@/lib/server/media-failure";
import type { ChatMessage, MediaStage } from "@/lib/types";

export const maxDuration = 120;

/**
 * Foto del personaje. Vías de entrada, con las mismas comprobaciones:
 *  - botón «Pedir foto» (con o sin texto de detalle);
 *  - mensaje del chat en el que se ha detectado la petición (`fromChat: true`).
 *
 * Fases: contexto → composición de la escena → moderación → generación (Venice
 * /image/edit con el retrato como imagen de referencia) → filtro del proveedor →
 * control de edad → almacenamiento. Si una fase falla, se informa de cuál y no se
 * envía nada. No hay reintentos automáticos: nunca se sustituye la escena pedida.
 */
export async function POST(request: Request) {
  const body = await readJson<LocalPayload & { request?: string; fromChat?: boolean }>(request);
  const detail = body?.request?.trim() ?? "";
  const fromChat = body?.fromChat === true;
  if (detail.length > MAX_MESSAGE_LENGTH) return badRequest("Petición demasiado larga.");

  const ref = crypto.randomUUID().slice(0, 8);
  const started = Date.now();
  let stage: MediaStage = "context";
  let ctx: ChatContext | undefined;
  let scene: string | undefined;

  try {
    ctx = await resolveChatContext(body);

    stage = "composition";
    scene = await composeMediaScene({ kind: "image", character: ctx.character, history: ctx.history, request: detail }).catch(() => {
      throw new MediaStageError("composition", "No se pudo preparar la descripción de la foto. Inténtalo de nuevo.", 503);
    });

    // Moderación de texto (reglas locales + clasificador de IA) sobre la petición y la escena final.
    stage = "moderation";
    const mod = await moderateWithAI(`Photo request for an adult fictional character.\nUser request: ${detail || "(none)"}\nScene to generate: ${scene}`);
    if (!mod.allowed) {
      await logModeration(ctx, mod.category, "image", `${detail} | ${scene}`);
      throw new MediaStageError("moderation", mod.reason, 422, mod.category);
    }

    // Solo para diagnóstico local: nunca activado por defecto (las escenas son contenido del usuario).
    if (process.env.MEDIA_DEBUG === "1") console.info(JSON.stringify({ event: "media_debug", ref, request: detail, scene }));

    stage = "generation";
    const portrait = await ctx.loadPortrait();
    const captionPromise = chatCompletion({ messages: captionMessages(ctx.character.name, "image", detail, scene), maxTokens: 60 }).catch(() => "");
    const prompt = photoPrompt(scene, ctx.character.appearance, promptLimit(veniceModels.imageEdit));
    const genStarted = Date.now();
    const image = await generateFromReference({ referenceBase64: portrait.base64, prompt });
    // Solo para diagnóstico local (MEDIA_DEBUG=1): prompt completo enviado y tiempo de Venice.
    if (process.env.MEDIA_DEBUG === "1") {
      console.info(JSON.stringify({ event: "media_debug_generation", ref, model: veniceModels.imageEdit, safeMode: veniceSafeMode, promptLength: prompt.length, prompt, veniceMs: Date.now() - genStarted, blurred: image.blurred }));
    }

    if (image.blurred) {
      stage = "provider_filter";
      throw new MediaStageError(
        "provider_filter",
        veniceSafeMode
          ? "El filtro de contenido de Venice ha clasificado la imagen como contenido para adultos y la ha difuminado, así que no se ha enviado."
          : "Venice ha devuelto la imagen difuminada, así que no se ha enviado.",
      );
    }

    stage = "age_check";
    await assertImageShowsAdult(image.base64, image.mime).catch((e) => {
      throw e instanceof VeniceError && e.code === "content_policy" ? new MediaStageError("age_check", e.message) : e;
    });

    // El pie de foto solo existe si hay una imagen real; se quitan marcadores tipo [Foto].
    const caption = stripMediaMarkers((await captionPromise).replace(/^["“]|["”]$/g, ""));
    const now = Date.now();
    const photoMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "assistant",
      kind: "image",
      content: caption,
      scene,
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

    stage = "storage";
    let messages: ChatMessage[];
    if (ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      const bytes = new Uint8Array(Buffer.from(image.base64, "base64"));
      const mediaPath = await saveMediaForCharacter(ctx.session, ctx.character.id, bytes, image.mime);
      messages = await insertMessages(ctx.session, ctx.conversation.id, [...(userMsg ? [userMsg] : []), { ...photoMsg, mediaPath }]);
    } else {
      photoMsg.mediaUrl = toDataUrl(image.mime, image.base64);
      messages = [...(userMsg ? [userMsg] : []), photoMsg];
    }

    logMedia({ ref, kind: "image", outcome: "sent", model: veniceModels.imageEdit, safeMode: veniceSafeMode, ms: Date.now() - started, fromChat });
    return NextResponse.json({ messages, ref });
  } catch (error) {
    return mediaFailure({ error, stage, kind: "image", ref, started, fromChat, ctx, request: detail, scene });
  }
}
