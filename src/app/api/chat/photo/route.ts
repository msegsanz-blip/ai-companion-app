import { NextResponse } from "next/server";
import { chatCompletion, generateFromReference, refineFaceIdentity, type GeneratedImage } from "@/lib/venice/client";
import { faceRefineMode, mediaDebugEnabled, promptLimit, VeniceError, veniceModels, venicePhotoSafeMode } from "@/lib/venice/config";
import { assertImageShowsAdult, moderateContent } from "@/lib/safety/ai-moderation";
import { MAX_MESSAGE_LENGTH } from "@/lib/safety/moderation";
import { COMPOSER_REFUSED_REASON, ComposerRefusalError } from "@/lib/safety/refusal";
import { captionMessages, faceRefinePrompt, isWideShot, photoPrompt } from "@/lib/persona";
import { composeMediaScene, stripMediaMarkers } from "@/lib/media-intent";
import { logModeration, moderationContext, resolveChatContext, type ChatContext, type LocalPayload } from "@/lib/server/context";
import { badRequest, photoContext, readJson, signImage, toDataUrl } from "@/lib/server/http";
import { getMessage, insertMessages, saveLockedPhoto, saveMediaForCharacter } from "@/lib/server/store";
import { recordProvenance } from "@/lib/server/provenance";
import { bindMessage, captureDelivered, deliveredMessageId, paymentMessage, release, reserveMedia, reusedKeyMessage, type Reservation, availableCredits, creditsConfirmed } from "@/lib/server/billing";
import { makeLockedPreview } from "@/lib/media/locked-preview";
import { logMedia, mediaFailure, MediaStageError } from "@/lib/server/media-failure";
import { sourceOf, usageBegin, usageFinish, usageLimitResponse } from "@/lib/server/quotas";
import { imageCost } from "@/lib/server/costs";
import type { ChatMessage, MediaStage } from "@/lib/types";

export const maxDuration = 120;

/**
 * Foto del personaje. Vías de entrada, con las mismas comprobaciones:
 *  - botón «Pedir foto» (con o sin texto de detalle);
 *  - mensaje del chat en el que se ha detectado la petición (`fromChat: true`).
 *
 * Fases: contexto → composición de la escena → moderación → generación (Venice
 * /image/edit con el retrato como imagen de referencia) → filtro del proveedor →
 * (opcional) refuerzo de identidad facial → control de edad → almacenamiento. Si una
 * fase falla, se informa de cuál y no se envía nada. No hay reintentos automáticos:
 * nunca se sustituye la escena pedida.
 */
export async function POST(request: Request) {
  const body = await readJson<LocalPayload & { request?: string; fromChat?: boolean; idempotencyKey?: string; confirmCredits?: boolean; expectedCredits?: number }>(request);
  const detail = body?.request?.trim() ?? "";
  const fromChat = body?.fromChat === true;
  if (detail.length > MAX_MESSAGE_LENGTH) return badRequest("Petición demasiado larga.");

  const ref = crypto.randomUUID().slice(0, 8);
  const started = Date.now();
  let stage: MediaStage = "context";
  let ctx: ChatContext | undefined;
  let hold: Reservation | null = null;
  let scene: string | undefined;
  let delivered = false;
  // Registro de consumo (0025): límites de frecuencia y freno de abuso antes de reservar; resultado y coste al final.
  let usageKey: string | null = null;

  try {
    ctx = await resolveChatContext(body);

    // Cuentas: reservar ANTES de cualquier llamada de pago (composición, clasificador, imagen) (bloque C, S-5): prueba
    // gratuita → plan → créditos con confirmación. Si no hay derecho, no se llama a Venice y se informa del coste y las
    // opciones. Si la composición o la moderación paran la foto, la reserva se libera (catch). La clave idempotente evita cobrar dos veces un reintento.
    if (ctx.mode === "supabase" && ctx.session) {
      const key = typeof body?.idempotencyKey === "string" && /^[\w-]{8,80}$/.test(body.idempotencyKey) ? body.idempotencyKey : crypto.randomUUID();
      // El intento sin confirmar y el confirmado se registran por separado: el primero queda «blocked» y el segundo
      // (el que genera y cobra) se registra con su coste. Repetir el mismo intento da «duplicate» y no cuenta otra vez.
      const attemptKey = `photo-${key}-${body?.confirmCredits === true ? "c" : "q"}`;
      const begun = await usageBegin(ctx.session, "photo", attemptKey, ctx.character.id);
      if (begun === "rate_limited" || begun === "cost_blocked") return usageLimitResponse(begun, ref);
      if (begun === "ok") usageKey = attemptKey;
      const r = await reserveMedia(ctx.session, "photo", key, await creditsConfirmed(ctx.session, "photo", body?.confirmCredits, body?.expectedCredits));
      // Clave ya usada: nunca se genera otra vez con ella (ni gratis ni cobrando de nuevo).
      if (r.outcome === "completed" || r.outcome === "in_progress" || r.outcome === "released" || r.outcome === "key_conflict") {
        logMedia({ ref, kind: "image", outcome: "reused_key", reason: r.outcome });
        if (usageKey) await usageFinish(ctx.session, usageKey, { outcome: "blocked", source: "none" });
        usageKey = null;
        if (r.outcome === "completed" && ctx.conversation) {
          // Ya se entregó y se cobró: se recupera de la conversación (p. ej. si se perdió la respuesta).
          const id = await deliveredMessageId(ctx.session, r.hold_id!);
          const delivered = id ? await getMessage(ctx.session, ctx.conversation.id, id) : null;
          if (delivered) return NextResponse.json({ messages: [delivered], replay: true, ref });
        }
        return NextResponse.json(
          { error: reusedKeyMessage(r.outcome, "la foto"), code: r.outcome === "completed" ? "already_completed" : r.outcome, ref },
          { status: 409 },
        );
      }
      if (r.outcome !== "reserved") {
        logMedia({ ref, kind: "image", outcome: "payment_required", reason: r.outcome, credits: r.credits });
        // Sin derecho todavía (p. ej. falta confirmar los créditos): el registro se cierra y el siguiente intento, con la
        // misma clave, vuelve a abrirse como «duplicate» sin contar dos veces en el límite de frecuencia.
        if (usageKey) await usageFinish(ctx.session, usageKey, { outcome: "blocked", source: "none" });
        usageKey = null;
        return NextResponse.json(
          { error: paymentMessage(r), code: r.outcome === "confirmation_required" ? "confirm_credits" : "payment_required", reason: r.outcome, credits: r.credits, balance: await availableCredits(ctx.session), idempotencyKey: key, ref },
          { status: 402 },
        );
      }
      hold = r;
    }

    stage = "composition";
    scene = await composeMediaScene({ kind: "image", character: ctx.character, history: ctx.history, request: detail }).catch((e) => {
      // Negativa del compositor: no es una escena ni un bloqueo de moderación. Se para aquí (antes de
      // reservar créditos): nada se modera como escena, nada se genera y nada se cobra.
      if (e instanceof ComposerRefusalError) throw new MediaStageError("composition", COMPOSER_REFUSED_REASON, 422, undefined, undefined, `composer_refusal_${e.part}`);
      throw new MediaStageError("composition", "No se pudo preparar la descripción de la foto. No se han descontado créditos. Inténtalo de nuevo.", 503);
    });

    // Moderación de texto (reglas locales + clasificador de IA) sobre la petición y la escena final.
    stage = "moderation";
    const mod = await moderateContent({
      ref,
      stage: "moderation",
      kind: "photo",
      characterName: ctx.character.name,
      characterAge: ctx.character.age, // edad REAL, nunca la de referencia visual
      request: detail || "(no details)",
      scene,
      appearance: ctx.character.appearance,
      context: moderationContext(ctx.history),
      alwaysClassify: true,
    });
    if (!mod.allowed) {
      await logModeration(ctx, mod.category, "image", `${detail} | ${scene}`);
      throw new MediaStageError("moderation", mod.reason, 422, mod.category, mod.layer, mod.rule);
    }

    // Diagnóstico con contenido del usuario: solo con MEDIA_DEBUG=1 y nunca en producción.
    const debug = mediaDebugEnabled();
    if (debug) console.info(JSON.stringify({ event: "media_debug", ref, request: detail, scene }));

    stage = "generation";
    const portrait = await ctx.loadPortrait();
    const captionPromise = chatCompletion({ messages: captionMessages(ctx.character.name, "image", detail, scene), maxTokens: 60 }).catch(() => "");
    const prompt = photoPrompt(scene, ctx.character.appearance, promptLimit(veniceModels.imageEdit), ctx.character.age);
    const genStarted = Date.now();
    let image: GeneratedImage = await generateFromReference({ referenceBase64: portrait.base64, prompt });
    const generationMs = Date.now() - genStarted;
    if (debug) {
      console.info(JSON.stringify({ event: "media_debug_generation", ref, model: veniceModels.imageEdit, safeMode: venicePhotoSafeMode, promptLength: prompt.length, prompt, veniceMs: generationMs, blurred: image.blurred }));
    }

    if (image.blurred) {
      stage = "provider_filter";
      throw new MediaStageError(
        "provider_filter",
        venicePhotoSafeMode
          ? "El resultado no ha superado los filtros de contenido, así que no se ha enviado."
          : "El resultado ha salido difuminado, así que no se ha enviado.",
        422,
        undefined,
        "provider",
        "blurred",
      );
    }

    // Refuerzo opcional de identidad (VENICE_PHOTO_FACE_REFINE): misma escena, solo se ajusta la cara.
    // Si esta segunda pasada falla, se entrega la foto original, que ya es la escena pedida.
    let refined: "skipped" | "applied" | "failed" = "skipped";
    if (faceRefineMode === "always" || (faceRefineMode === "wide" && isWideShot(scene))) {
      const refineStarted = Date.now();
      try {
        const better = await refineFaceIdentity({ baseBase64: image.base64, referenceBase64: portrait.base64, prompt: faceRefinePrompt(ctx.character.age) });
        if (!better.blurred) {
          image = better;
          refined = "applied";
        } else refined = "failed";
      } catch (e) {
        refined = "failed";
        logMedia({ ref, kind: "image", outcome: "face_refine_failed", code: e instanceof VeniceError ? e.code : "internal" });
      }
      if (debug) console.info(JSON.stringify({ event: "media_debug_refine", ref, refined, veniceMs: Date.now() - refineStarted }));
    }

    stage = "age_check";
    await assertImageShowsAdult(image.base64, image.mime, { ref, source: "chat_photo", blurred: image.blurred }).catch((e) => {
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
      if (hold?.locked) {
        // Foto de prueba bloqueada: original protegido + vista previa difuminada generada aquí.
        const session = ctx.session;
        // La reserva anota el mensaje antes de guardarlo (0022), en paralelo con la vista previa y el almacenamiento.
        const [saved] = await Promise.all([
          makeLockedPreview(bytes).then((preview) => saveLockedPhoto(session, ctx!.character.id, { original: { bytes, mime: image.mime }, preview })),
          bindMessage(session, hold.hold_id!, photoMsg.id),
        ]);
        const mediaItemId = saved.id;
        // Procedencia (0021) del original, ya validado (control de edad superado arriba), en paralelo con el mensaje.
        [messages] = await Promise.all([
          insertMessages(ctx.session, ctx.conversation.id, [...(userMsg ? [userMsg] : []), { ...photoMsg, mediaItemId }]),
          recordProvenance(ctx.session, { characterId: ctx.character.id, source: "chat_photo", bucket: "locked", path: saved.originalPath, bytes, mime: image.mime, mediaItemId, ref }),
        ]);
        delivered = true;
        await captureDelivered(ctx.session, hold.hold_id!, { mediaId: mediaItemId, messageId: photoMsg.id, ref });
      } else {
        const session = ctx.session;
        const [mediaPath] = await Promise.all([
          saveMediaForCharacter(session, ctx.character.id, bytes, image.mime),
          hold?.hold_id ? bindMessage(session, hold.hold_id, photoMsg.id) : Promise.resolve(),
        ]);
        messages = await insertMessages(session, ctx.conversation.id, [...(userMsg ? [userMsg] : []), { ...photoMsg, mediaPath }]);
        delivered = true;
        // Procedencia (0021) de la foto validada, en paralelo con el cobro (necesita el mensaje ya guardado).
        await Promise.all([
          hold?.hold_id ? captureDelivered(session, hold.hold_id, { messageId: photoMsg.id, ref }) : Promise.resolve(),
          recordProvenance(session, { characterId: ctx.character.id, source: "chat_photo", bucket: "media", path: mediaPath, bytes, mime: image.mime, messageId: photoMsg.id, ref }),
        ]);
      }
    } else {
      photoMsg.mediaUrl = toDataUrl(image.mime, image.base64);
      // Firma: permite usar esta foto como primer fotograma de un vídeo sin aceptar imágenes ajenas.
      photoMsg.mediaToken = await signImage(new Uint8Array(Buffer.from(image.base64, "base64")), photoContext(ctx.character.name, ctx.character.appearance, ctx.character.age));
      messages = [...(userMsg ? [userMsg] : []), photoMsg];
    }

    if (usageKey && ctx.session) {
      await usageFinish(ctx.session, usageKey, { outcome: "ok", source: sourceOf(hold?.source), credits: hold?.credits ?? 0, costUsd: imageCost(veniceModels.imageEdit, refined === "skipped" ? 1 : 2), holdId: hold?.hold_id });
    }
    logMedia({ ref, kind: "image", outcome: "sent", source: hold?.source, locked: hold?.locked ?? false, model: veniceModels.imageEdit, safeMode: venicePhotoSafeMode, faceRefine: refined, generationMs, ms: Date.now() - started, fromChat });
    return NextResponse.json({ messages, ref });
  } catch (error) {
    // Nada entregado: se libera la reserva (créditos, prestación o uso de la prueba). Sin reintentos automáticos.
    // Si la foto ya está guardada en la conversación, nunca se libera (no se regala lo entregado).
    if (hold?.hold_id && ctx?.session && !delivered) await release(ctx.session, hold.hold_id).catch(() => {});
    if (usageKey && ctx?.session) await usageFinish(ctx.session, usageKey, { outcome: delivered ? "ok" : "failed", source: delivered ? sourceOf(hold?.source) : "none", holdId: hold?.hold_id });
    return mediaFailure({ error, stage, kind: "image", ref, started, fromChat, ctx, request: detail, scene });
  }
}
