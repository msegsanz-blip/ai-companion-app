import { NextResponse } from "next/server";
import { chatCompletion, generateFromReference, refineFaceIdentity, type GeneratedImage } from "@/lib/venice/client";
import { faceRefineMode, mediaDebugEnabled, promptLimit, VeniceError, veniceModels, venicePhotoSafeMode } from "@/lib/venice/config";
import { assertImageShowsAdult, moderateContent } from "@/lib/safety/ai-moderation";
import { MAX_MESSAGE_LENGTH } from "@/lib/safety/moderation";
import { COMPOSER_REFUSED_REASON, ComposerRefusalError } from "@/lib/safety/refusal";
import { captionMessages, faceRefinePrompt, isWideShot, photoPrompt } from "@/lib/persona";
import { composeMediaScene, stripMediaMarkers, verifySceneWithModel } from "@/lib/media-intent";
import { logModeration, moderationContext, resolveChatContext, type ChatContext, type LocalPayload } from "@/lib/server/context";
import { badRequest, photoContext, readJson, signImage, toDataUrl } from "@/lib/server/http";
import { discardMedia, downloadMedia, fulfillLockedMessage, getMessage, insertMessages, saveMediaForCharacter } from "@/lib/server/store";
import { REPEATED_SCENE_SIMILARITY, previousPhotoScenes, repeatedScene } from "@/lib/media/scene-variety";
import { correctScene, isFollowUp, requiredElements } from "@/lib/media/scene-fidelity";
import { checkFeedback, checkScene, containsQuote, deterministicFixAllowed, uncoveredWords, type SceneCheck } from "@/lib/media/scene-verifier";
import { NEAR_DUPLICATE_BITS, nearestDistance } from "@/lib/media/similarity";
import { lockedCard, offerBegin, offerIdFrom, offerStartResponse } from "@/lib/server/offers";
import { recordProvenance } from "@/lib/server/provenance";
import { bindMessage, captureDelivered, creditsConfirmed, deliveredMessageId, offerSettle, release, reserveExplicit, reusedKeyMessage, type Reservation } from "@/lib/server/billing";
import { logMedia, mediaFailure, MediaStageError } from "@/lib/server/media-failure";
import { sourceOf, usageBegin, usageFinish, usageLimitResponse } from "@/lib/server/quotas";
import { imageCost, sumCosts } from "@/lib/server/costs";
import type { ChatMessage, MediaStage } from "@/lib/types";

export const maxDuration = 120;

/**
 * Instrucción añadida al ÚNICO reintento cuando la foto sale casi igual que el retrato o la foto anterior (los modelos
 * de edición a veces devuelven la imagen de entrada apenas cambiada). Nunca hay más de un reintento.
 */
const DUPLICATE_RETRY =
  " IMPORTANT: a previous attempt came out almost identical to the reference image. This photo must clearly show the requested scene, with a different setting, pose and framing from the reference.";

/** Última foto enviada por la pareja (ruta en el almacenamiento), para comparar la nueva con ella. */
const lastPhotoPath = (history: ChatMessage[]) => {
  const m = [...history].reverse().find((x) => x.role === "assistant" && x.kind === "image" && x.status !== "failed" && x.mediaUrl?.startsWith("/api/media/") && !x.mediaUrl.startsWith("/api/media/item/"));
  return m?.mediaUrl?.slice("/api/media/".length) ?? null;
};

/** Mensaje del usuario cuando pide la foto con el botón (desde el chat ya está guardado). */
const requestMessage = (detail: string): ChatMessage => ({
  id: crypto.randomUUID(),
  role: "user",
  kind: "text",
  content: detail ? `📷 ¿Me mandas una foto? ${detail}` : "📷 ¿Me mandas una foto?",
  createdAt: new Date().toISOString(),
});

/**
 * Foto del personaje. Vías de entrada, con las mismas comprobaciones:
 *  - botón «Pedir foto» (con o sin texto de detalle);
 *  - mensaje del chat en el que se ha detectado la petición (`fromChat: true`).
 *
 * Fases: contexto → composición de la escena → moderación → generación (Venice
 * /image/edit con el retrato como imagen de referencia) → filtro del proveedor →
 * (opcional) refuerzo de identidad facial → control de edad → almacenamiento. Si una
 * fase falla, se informa de cuál y no se envía nada. Nunca se sustituye la escena pedida. Único reintento automático:
 * si la foto sale casi igual que el retrato o la foto anterior (como mucho 2 generaciones por petición).
 */
export async function POST(request: Request) {
  const body = await readJson<LocalPayload & { request?: string; fromChat?: boolean; idempotencyKey?: string; offerId?: string; expectedCredits?: number }>(request);
  let detail = body?.request?.trim() ?? "";
  const offerId = offerIdFrom(body?.offerId);
  const fromChat = body?.fromChat === true;
  if (detail.length > MAX_MESSAGE_LENGTH) return badRequest("Petición demasiado larga.");

  const ref = crypto.randomUUID().slice(0, 8);
  const started = Date.now();
  let stage: MediaStage = "context";
  let ctx: ChatContext | undefined;
  let hold: Reservation | null = null;
  let scene: string | undefined;
  let delivered = false;
  // Desbloqueo de una tarjeta: la foto sustituye a la tarjeta en el MISMO mensaje (sin duplicados).
  let target: { offerId: string; messageId: string } | null = null;
  // Registro de consumo (0025): límites de frecuencia y freno de abuso antes de reservar; resultado y coste al final.
  let usageKey: string | null = null;

  try {
    ctx = await resolveChatContext(body);

    // Cuentas (rediseño 0030): reservar ANTES de cualquier llamada de pago. Primero lo incluido (prueba, plan); sin
    // prestación, NO se genera nada: se guarda una tarjeta bloqueada en el chat (retrato desenfocado en el navegador) y
    // el usuario decide. Los créditos solo se reservan al pulsar la tarjeta (offerId + coste exacto comprobado aquí).
    if (ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      const session = ctx.session;
      if (offerId) {
        const o = await offerBegin(session, offerId, await creditsConfirmed(session, "photo", true, body?.expectedCredits));
        const early = await offerStartResponse(session, ctx.conversation.id, o, "photo", "esta foto", ref);
        if (early) {
          logMedia({ ref, kind: "image", outcome: "offer", reason: o.outcome, credits: o.credits });
          return early;
        }
        hold = { outcome: "reserved", hold_id: o.hold_id, source: o.source, credits: o.credits, locked: false };
        target = { offerId, messageId: o.message_id! };
        detail = o.request ?? "";
        const begun = await usageBegin(session, "photo", `photo-${o.idempotency_key}`, ctx.character.id);
        if (begun === "rate_limited" || begun === "cost_blocked") {
          await release(session, o.hold_id!).catch(() => {});
          await offerSettle(session, offerId, false).catch(() => {});
          return usageLimitResponse(begun, ref);
        }
        if (begun === "ok") usageKey = `photo-${o.idempotency_key}`;
      } else {
        const key = typeof body?.idempotencyKey === "string" && /^[\w-]{8,80}$/.test(body.idempotencyKey) ? body.idempotencyKey : crypto.randomUUID();
        const attemptKey = `photo-${key}-q`;
        const begun = await usageBegin(session, "photo", attemptKey, ctx.character.id);
        if (begun === "rate_limited" || begun === "cost_blocked") return usageLimitResponse(begun, ref);
        if (begun === "ok") usageKey = attemptKey;
        const r = await reserveExplicit(session, "photo", key);
        // Clave ya usada: nunca se genera otra vez con ella (ni gratis ni cobrando de nuevo).
        if (r.outcome === "completed" || r.outcome === "in_progress" || r.outcome === "released" || r.outcome === "key_conflict") {
          logMedia({ ref, kind: "image", outcome: "reused_key", reason: r.outcome });
          if (usageKey) await usageFinish(session, usageKey, { outcome: "blocked", source: "none" });
          usageKey = null;
          if (r.outcome === "completed") {
            // Ya se entregó y se cobró: se recupera de la conversación (p. ej. si se perdió la respuesta).
            const id = await deliveredMessageId(session, r.hold_id!);
            const delivered = id ? await getMessage(session, ctx.conversation.id, id) : null;
            if (delivered) return NextResponse.json({ messages: [delivered], replay: true, ref });
          }
          return NextResponse.json(
            { error: reusedKeyMessage(r.outcome, "la foto"), code: r.outcome === "completed" ? "already_completed" : r.outcome, ref },
            { status: 409 },
          );
        }
        if (r.outcome !== "reserved") {
          if (usageKey) await usageFinish(session, usageKey, { outcome: "blocked", source: "none" });
          usageKey = null;
          if (r.outcome === "unavailable") return NextResponse.json({ error: "Ahora no se pueden pedir fotos. Inténtalo más tarde.", code: "unavailable", ref }, { status: 503 });
          // Sin prestación incluida: tarjeta bloqueada, sin generar ni cobrar nada.
          stage = "moderation";
          const messages = await lockedCard({ ...ctx, session, conversation: ctx.conversation }, "photo", detail, fromChat ? null : requestMessage(detail));
          logMedia({ ref, kind: "image", outcome: "locked_card", reason: r.outcome, credits: r.credits, fromChat });
          return NextResponse.json({ messages, locked: true, ref });
        }
        hold = r;
      }
    }

    stage = "composition";
    const composeFailed = (e: unknown): never => {
      // Negativa del compositor: no es una escena ni un bloqueo de moderación. Se para aquí (antes de
      // reservar créditos): nada se modera como escena, nada se genera y nada se cobra.
      if (e instanceof ComposerRefusalError) throw new MediaStageError("composition", COMPOSER_REFUSED_REASON, 422, undefined, undefined, `composer_refusal_${e.part}`);
      throw new MediaStageError("composition", "No se pudo preparar la descripción de la foto. No se han descontado créditos. Inténtalo de nuevo.", 503);
    };
    // Variedad y fidelidad (pruebas reales 2027-01-02). El compositor recibe las escenas ya enviadas y los elementos que
    // las reglas fijas reconocen. Antes de generar, el verificador independiente (una llamada corta de texto, con citas
    // comprobadas por el servidor) clasifica cada requisito explícito; si no responde, deciden las reglas fijas, que solo
    // confirman lo que reconocen entero. Límites: 2 composiciones y 2 verificaciones por foto como máximo, sin bucles.
    // Si tras una recomposición sigue sin ser fiel: corrección sin modelo solo si no cambia el significado (todo lo
    // que falla lo conocen las reglas); si no, no se genera ni se cobra. La fidelidad manda sobre la variedad.
    const previousScenes = previousPhotoScenes(ctx.history);
    const lastScene = previousScenes.at(-1);
    const followUp = isFollowUp(detail);
    const repeatThreshold = followUp ? 0.95 : REPEATED_SCENE_SIMILARITY;
    const composeOpts = { kind: "image" as const, character: ctx.character, history: ctx.history, request: detail, previousScenes, required: requiredElements(detail, lastScene).map((e) => e.label) };
    let verifierCalls = 0;
    const checks: SceneCheck[] = [];
    const check = async (candidate: string, attempt: number) => {
      const useVerifier = verifierCalls < 2;
      const c = await checkScene({ request: detail, previousScene: lastScene, scene: candidate, verifier: useVerifier ? verifySceneWithModel : undefined, model: veniceModels.moderation });
      if (c.source === "verifier" || c.verifierError) verifierCalls++;
      checks.push(c);
      logMedia({
        ref, kind: "image", outcome: "scene_check", attempt, verdict: c.verdict, source: c.source, verifierError: c.verifierError,
        kept: c.requirements.filter((r) => r.status === "kept").length, missing: c.requirements.filter((r) => r.status === "missing").map((r) => r.requirement),
        contradicted: c.requirements.filter((r) => r.status === "contradicted").map((r) => r.requirement), unverified: c.requirements.filter((r) => r.status === "unverified").length,
        invented: c.invented, uncovered: c.uncovered, rulesOk: c.rules.ok, ms: c.ms, tokensIn: c.tokens.in, tokensOut: c.tokens.out, usd: c.usd,
      });
      return c;
    };
    const first = await composeMediaScene(composeOpts).catch(composeFailed);
    const c1 = await check(first, 1);
    const firstRepeated = repeatedScene(first, previousScenes, repeatThreshold);
    scene = first;
    if (c1.verdict !== "faithful" || firstRepeated) {
      if (firstRepeated) logMedia({ ref, kind: "image", outcome: "repeated_scene", attempt: 1 });
      const second = await composeMediaScene({
        ...composeOpts,
        avoidScene: firstRepeated ?? undefined,
        fidelityNote: c1.verdict === "faithful" ? undefined : checkFeedback(c1) || undefined,
      }).catch(composeFailed);
      const c2 = await check(second, 2);
      if (c2.verdict === "faithful") {
        scene = second;
        if (repeatedScene(second, previousScenes, repeatThreshold)) logMedia({ ref, kind: "image", outcome: "repeated_scene", attempt: 2 });
      } else if (c1.verdict === "faithful") {
        scene = first; // la variación rompió la petición: se usa la primera, fiel aunque se parezca a otra
      } else {
        // Corrección sin modelo: solo si todo lo que falla lo conocen las reglas (no cambia el significado) y la
        // escena corregida conserva la evidencia de todo lo que el verificador dio por conservado.
        const keptQuotes = c2.requirements.filter((r) => r.status === "kept").map((r) => r.sceneQuote);
        const corrected = deterministicFixAllowed(c2) ? correctScene(second, c2.rulesRequired) : null;
        const safe = corrected && keptQuotes.every((q) => containsQuote(corrected, q)) && uncoveredWords(detail, c2.rulesRequired.map((e) => e.requestText ?? "")).length === 0 ? corrected : null;
        logMedia({ ref, kind: "image", outcome: safe ? "scene_corrected" : "scene_unconfirmed", verdict: c2.verdict, source: c2.source });
        if (!safe)
          throw new MediaStageError(
            "composition",
            c2.verdict === "unverifiable" && c2.source === "rules"
              ? "Ahora no he podido comprobar que la foto respete todo lo que pediste, así que no se ha generado. No se han descontado créditos. Inténtalo de nuevo en un momento."
              : "No he podido preparar una foto que respete todo lo que pediste, así que no se ha generado. No se han descontado créditos. Vuelve a pedirla.",
            422, undefined, undefined, c2.verdict === "unverifiable" ? "scene_unverifiable" : "scene_unfaithful",
          );
        scene = safe;
      }
    }
    const verification = { calls: checks.filter((c) => c.source === "verifier" || c.verifierError).length, ms: checks.reduce((a, c) => a + c.ms, 0), tokensIn: checks.reduce((a, c) => a + c.tokens.in, 0), tokensOut: checks.reduce((a, c) => a + c.tokens.out, 0), usd: sumCosts(...checks.map((c) => c.usd)) };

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
    // Imágenes anteriores con las que la nueva no puede coincidir: el retrato y la última foto enviada (si se puede leer).
    const previousPromise: Promise<Uint8Array[]> = (async () => {
      const list: Uint8Array[] = [portrait.bytes];
      const path = ctx.mode === "supabase" && ctx.session ? lastPhotoPath(ctx.history) : null;
      if (path && ctx.session) {
        const blob = await downloadMedia(ctx.session, path).catch(() => null);
        if (blob) list.push(new Uint8Array(await blob.arrayBuffer()));
      }
      return list;
    })();
    let image: GeneratedImage = await generateFromReference({ referenceBase64: portrait.base64, prompt });
    let generations = 1;
    // Casi igual que una imagen anterior (no es la escena pedida): UN reintento con la instrucción reforzada; si vuelve
    // a salir igual, no se envía ni se cobra. Si la comparación falla, no bloquea la foto.
    const duplicateOf = async (img: GeneratedImage) => {
      if (img.blurred) return null;
      const d = await nearestDistance(Buffer.from(img.base64, "base64"), await previousPromise).catch(() => null);
      return d !== null && d <= NEAR_DUPLICATE_BITS ? d : null;
    };
    let duplicate = await duplicateOf(image);
    if (duplicate !== null) {
      logMedia({ ref, kind: "image", outcome: "near_duplicate", attempt: 1, distance: duplicate });
      image = await generateFromReference({ referenceBase64: portrait.base64, prompt: prompt + DUPLICATE_RETRY });
      generations = 2;
      duplicate = await duplicateOf(image);
      if (duplicate !== null) {
        logMedia({ ref, kind: "image", outcome: "near_duplicate", attempt: 2, distance: duplicate });
        throw new MediaStageError(
          "generation",
          "La foto ha salido casi igual que una anterior, así que no se ha enviado. No se han descontado créditos. Vuelve a pedirla describiendo la escena.",
          502,
          undefined,
          "provider",
          "near_duplicate",
        );
      }
    }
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
      id: target?.messageId ?? crypto.randomUUID(),
      role: "assistant",
      kind: "image",
      content: caption,
      scene,
      createdAt: new Date(now + 1).toISOString(),
    };
    // Desde el chat, el mensaje del usuario ya está guardado: solo se añade la foto.
    const userMsg: ChatMessage | null = fromChat || target ? null : { ...requestMessage(detail), createdAt: new Date(now).toISOString() };

    stage = "storage";
    let messages: ChatMessage[];
    if (ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      const bytes = new Uint8Array(Buffer.from(image.base64, "base64"));
      const session = ctx.session;
      const [mediaPath] = await Promise.all([
        saveMediaForCharacter(session, ctx.character.id, bytes, image.mime),
        hold?.hold_id ? bindMessage(session, hold.hold_id, photoMsg.id) : Promise.resolve(),
      ]);
      if (target) {
        // La tarjeta pasa a ser la foto (una sola vez: la reserva de la tarjeta ya impide un segundo intento).
        const updated = await fulfillLockedMessage(session, target.messageId, { status: "ready", mediaPath, content: caption, scene });
        if (!updated) {
          await discardMedia(session, mediaPath);
          throw new MediaStageError("storage", "Esta foto ya se había entregado.", 409);
        }
        messages = [updated];
      } else {
        messages = await insertMessages(session, ctx.conversation.id, [...(userMsg ? [userMsg] : []), { ...photoMsg, mediaPath }]);
      }
      delivered = true;
      // Procedencia (0021) de la foto validada, en paralelo con el cobro (necesita el mensaje ya guardado).
      await Promise.all([
        hold?.hold_id ? captureDelivered(session, hold.hold_id, { messageId: photoMsg.id, ref }) : Promise.resolve(),
        target ? offerSettle(session, target.offerId, true).catch(() => {}) : Promise.resolve(),
        recordProvenance(session, { characterId: ctx.character.id, source: "chat_photo", bucket: "media", path: mediaPath, bytes, mime: image.mime, messageId: photoMsg.id, ref }),
      ]);
    } else {
      photoMsg.mediaUrl = toDataUrl(image.mime, image.base64);
      // Firma: permite usar esta foto como primer fotograma de un vídeo sin aceptar imágenes ajenas.
      photoMsg.mediaToken = await signImage(new Uint8Array(Buffer.from(image.base64, "base64")), photoContext(ctx.character.name, ctx.character.appearance, ctx.character.age));
      messages = [...(userMsg ? [userMsg] : []), photoMsg];
    }

    if (usageKey && ctx.session) {
      await usageFinish(ctx.session, usageKey, { outcome: "ok", source: sourceOf(hold?.source), credits: hold?.credits ?? 0, costUsd: imageCost(veniceModels.imageEdit, generations + (refined === "skipped" ? 0 : 1)), holdId: hold?.hold_id });
    }
    logMedia({ ref, kind: "image", outcome: "sent", source: hold?.source, offer: target !== null, model: veniceModels.imageEdit, safeMode: venicePhotoSafeMode, faceRefine: refined, generations, generationMs, ms: Date.now() - started, fromChat, verification });
    return NextResponse.json({ messages, ref });
  } catch (error) {
    // Nada entregado: se libera la reserva (créditos, prestación o uso de la prueba). Sin reintentos automáticos.
    // Si la foto ya está guardada en la conversación, nunca se libera (no se regala lo entregado).
    if (hold?.hold_id && ctx?.session && !delivered) await release(ctx.session, hold.hold_id).catch(() => {});
    // La tarjeta vuelve a estar disponible (sin cargo) para reintentar.
    if (target && ctx?.session && !delivered) await offerSettle(ctx.session, target.offerId, false).catch(() => {});
    if (usageKey && ctx?.session) await usageFinish(ctx.session, usageKey, { outcome: delivered ? "ok" : "failed", source: delivered ? sourceOf(hold?.source) : "none", holdId: hold?.hold_id });
    return mediaFailure({ error, stage, kind: "image", ref, started, fromChat, ctx, request: detail, scene });
  }
}
