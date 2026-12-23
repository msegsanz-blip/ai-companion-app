import { NextResponse } from "next/server";
import { chatCompletion, generateFromReference, queueVideo, refineFaceIdentity, type GeneratedImage } from "@/lib/venice/client";
import { faceRefineMode, mediaDebugEnabled, promptLimit, VeniceError, veniceModels, venicePhotoSafeMode } from "@/lib/venice/config";
import { assertImageShowsAdult, checkSameIdentity, moderateContent } from "@/lib/safety/ai-moderation";
import { COMPOSER_REFUSED_REASON, ComposerRefusalError } from "@/lib/safety/refusal";
import { MAX_MESSAGE_LENGTH } from "@/lib/safety/moderation";
import { captionMessages, faceRefinePrompt, isWideShot, photoPrompt, videoPrompt } from "@/lib/persona";
import { composeVideoPlan, explicitPhotoOrdinal, type ReferencePhoto, type VideoPlan } from "@/lib/media-intent";
import { logModeration, moderationContext, resolveChatContext, type ChatContext, type LocalPayload } from "@/lib/server/context";
import { badRequest, decodeImageDataUrl, photoContext, readJson, signJob, toDataUrl, verifyImageSignature, type DecodedImage } from "@/lib/server/http";
import { logMedia, mediaFailure, MediaStageError } from "@/lib/server/media-failure";
import { usageBegin, usageFinish, usageLimitResponse } from "@/lib/server/quotas";
import { fulfillLockedMessage, getMessage, insertMessages } from "@/lib/server/store";
import { lockedCard, offerBegin, offerIdFrom, offerStartResponse } from "@/lib/server/offers";
import { ensureValidated, loadVerifiedImage, PROVENANCE_MESSAGES, ProvenanceError, provenanceForVideo, type ProvenanceRow } from "@/lib/server/provenance";
import { refersToUserPhoto } from "@/lib/video-source";
import { creditsConfirmed, deliveredMessageId, offerSettle, release, reserveExplicit, reusedKeyMessage, type Reservation } from "@/lib/server/billing";
import { imageCost } from "@/lib/server/costs";
import type { ChatMessage, MediaStage } from "@/lib/types";

/**
 * 120 s (como /api/chat/photo y /api/companion/portrait, ya desplegadas así en Preview): un vídeo de escena nueva genera
 * antes su imagen de partida (≈30–40 s, hasta ≈60 s con el reintento de identidad). El resto del vídeo se espera en
 * /api/chat/video/status, en consultas cortas.
 */
export const maxDuration = 120;

/** Mensaje del usuario cuando pide el vídeo con el botón (desde el chat ya está guardado). */
const requestMessage = (detail: string): ChatMessage => ({
  id: crypto.randomUUID(),
  role: "user",
  kind: "text",
  content: detail ? `🎬 ¿Me mandas un vídeo? ${detail}` : "🎬 ¿Me mandas un vídeo?",
  createdAt: new Date().toISOString(),
});
/**
 * El reintento de identidad solo empieza si queda margen para otra imagen, sus comprobaciones y la cola (≈45 s) dentro
 * de maxDuration; si no, se para con la reserva liberada en lugar de arriesgarse a un corte de la función.
 */
const RETRY_DEADLINE_MS = (maxDuration - 45) * 1000;

/** Cuántas fotos recientes de la pareja se consideran como primer fotograma. */
const MAX_REFERENCE_PHOTOS = 6;

type LocalPhoto = { id?: string; dataUrl?: string; token?: string };
/** Foto candidata: en Supabase, con su registro de procedencia (o sin él: entonces no puede animarse). */
type Candidate = ReferencePhoto & { id: string; row?: ProvenanceRow; local?: DecodedImage };
type Frame = { image: DecodedImage; provenance: "verified" | "checked" | "signed" | "generated"; hashMs?: number };
/** Imagen de partida generada para una escena nueva: no se guarda ni se publica en el chat. */
type GeneratedFrame = Frame & { attempts: number; images: number; identity: "match" | "not_comparable"; refined: "skipped" | "applied" | "failed"; generationMs: number };

/**
 * Vídeo de la pareja (imagen a vídeo). La imagen de partida es:
 *  - la foto que el usuario menciona («la primera», «la de la cafetería»);
 *  - sin escena concreta («mándame un vídeo»), la foto más reciente o, si no hay, el retrato;
 *  - una foto o el retrato que ya muestre la ropa, el lugar y el encuadre pedidos;
 *  - si ninguna encaja (escena nueva), una imagen NUEVA generada a partir del retrato (identidad) con la ropa, el lugar
 *    y la pose de la petición actual. Pasa el filtro del proveedor, el control de edad y un control de identidad frente
 *    al retrato (un reintento si no es la misma persona). No se guarda ni se publica en el chat.
 * Si un plano de 5 s no puede mostrar lo pedido (varias escenas…), no se genera nada y se explica: nunca se sustituye
 * la acción. Los créditos se reservan antes de cualquier imagen; cualquier fallo libera la reserva y solo se cobra al
 * entregar el vídeo (/api/chat/video/status, donde el navegador consulta la cola de Venice).
 */
export async function POST(request: Request) {
  const body = await readJson<LocalPayload & { request?: string; fromChat?: boolean; photos?: LocalPhoto[]; idempotencyKey?: string; offerId?: string; expectedCredits?: number }>(request);
  let detail = body?.request?.trim() ?? "";
  const offerId = offerIdFrom(body?.offerId);
  const fromChat = body?.fromChat === true;
  if (detail.length > MAX_MESSAGE_LENGTH) return badRequest("Petición demasiado larga.");

  const ref = crypto.randomUUID().slice(0, 8);
  const started = Date.now();
  let stage: MediaStage = "context";
  let ctx: ChatContext | undefined;
  let scene: string | undefined;
  let hold: Reservation | null = null;
  // Id del mensaje del vídeo desde el principio: también es la clave de su registro de consumo (0025), que cierra
  // /api/chat/video/status al entregarlo o al fallar.
  let videoMsgId: string = crypto.randomUUID();
  // Desbloqueo de una tarjeta: el vídeo sustituye a la tarjeta en el MISMO mensaje.
  let target: { offerId: string; messageId: string } | null = null;
  let queued = false;
  let usageKey: string | null = null;
  // Imágenes generadas para la imagen de partida (coste estimado del registro de consumo, también si el vídeo falla).
  let frameImages = 0;
  try {
    ctx = await resolveChatContext(body);
    const userPhotoCheck = () => {
      // Nunca se anima una foto subida por el usuario: si la pide, se explica (sin coste) en lugar de usar otra imagen.
      if (refersToUserPhoto(detail)) {
        throw new MediaStageError("context", "Solo puedo hacer vídeos a partir de mi retrato o de fotos que te haya enviado yo, no de fotos tuyas.", 422, undefined, undefined, "user_photo");
      }
    };

    // Cuentas (rediseño 0030): la reserva va ANTES del planificador y de cualquier otra llamada de pago. Primero el
    // vídeo incluido en el plan; sin él, no se planifica ni se genera nada: tarjeta bloqueada en el chat. Los créditos
    // solo se reservan al pulsar la tarjeta (offerId + coste exacto). Moderación, planificador e identidad se aplican
    // después igual que siempre; cualquier parada libera la reserva (catch) y la tarjeta vuelve a estar disponible.
    if (ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      const session = ctx.session;
      if (offerId) {
        const o = await offerBegin(session, offerId, await creditsConfirmed(session, "video_5s", true, body?.expectedCredits));
        const early = await offerStartResponse(session, ctx.conversation.id, o, "video_5s", "este vídeo", ref);
        if (early) {
          logMedia({ ref, kind: "video", outcome: "offer", reason: o.outcome, credits: o.credits });
          return early;
        }
        hold = { outcome: "reserved", hold_id: o.hold_id, source: o.source, credits: o.credits, locked: false };
        target = { offerId, messageId: o.message_id! };
        videoMsgId = o.message_id!;
        detail = o.request ?? "";
        const begun = await usageBegin(session, "video", `video-${videoMsgId}-${o.idempotency_key}`, ctx.character.id);
        if (begun === "rate_limited" || begun === "cost_blocked") {
          await release(session, o.hold_id!).catch(() => {});
          await offerSettle(session, offerId, false).catch(() => {});
          return usageLimitResponse(begun, ref);
        }
        if (begun === "ok") usageKey = `video-${videoMsgId}-${o.idempotency_key}`;
        userPhotoCheck();
      } else {
        userPhotoCheck();
        const key = typeof body?.idempotencyKey === "string" && /^[\w-]{8,80}$/.test(body.idempotencyKey) ? body.idempotencyKey : crypto.randomUUID();
        const r = await reserveExplicit(session, "video_5s", key);
        if (r.outcome === "completed" || r.outcome === "in_progress" || r.outcome === "released" || r.outcome === "key_conflict") {
          logMedia({ ref, kind: "video", outcome: "reused_key", reason: r.outcome });
          if (r.outcome === "completed") {
            const id = await deliveredMessageId(session, r.hold_id!);
            const delivered = id ? await getMessage(session, ctx.conversation.id, id) : null;
            if (delivered) return NextResponse.json({ messages: [delivered], replay: true, ref });
          }
          return NextResponse.json({ error: reusedKeyMessage(r.outcome, "el vídeo"), code: r.outcome === "completed" ? "already_completed" : r.outcome, ref }, { status: 409 });
        }
        if (r.outcome !== "reserved") {
          if (r.outcome === "unavailable") return NextResponse.json({ error: "Ahora no se pueden pedir vídeos. Inténtalo más tarde.", code: "unavailable", ref }, { status: 503 });
          stage = "moderation";
          const messages = await lockedCard({ ...ctx, session, conversation: ctx.conversation }, "video_5s", detail, fromChat ? null : requestMessage(detail));
          logMedia({ ref, kind: "video", outcome: "locked_card", reason: r.outcome, credits: r.credits, fromChat });
          return NextResponse.json({ messages, locked: true, ref });
        }
        hold = r;
        const begun = await usageBegin(session, "video", `video-${videoMsgId}`, ctx.character.id);
        if (begun === "rate_limited" || begun === "cost_blocked") {
          await release(session, r.hold_id!).catch(() => {});
          hold = null;
          return usageLimitResponse(begun, ref);
        }
        if (begun === "ok") usageKey = `video-${videoMsgId}`;
      }
    } else userPhotoCheck();
    const { candidates, portrait } = await referenceCandidates(ctx, body?.photos, ref);

    // 1. Plan: foto de partida, movimiento y viabilidad (misma llamada que componía la escena).
    stage = "composition";
    let plan: VideoPlan;
    let planSource: "model" | "fallback" = "model";
    try {
      plan = await composeVideoPlan({ character: ctx.character, history: ctx.history, request: detail, photos: candidates });
    } catch (e) {
      // Negativa del planificador: nunca se envía al generador ni se sustituye por otra cosa; se para aquí.
      if (e instanceof ComposerRefusalError) throw new MediaStageError("composition", COMPOSER_REFUSED_REASON, 422, undefined, undefined, `composer_refusal_${e.part}`);
      // Fallo técnico del plan. Sin petición concreta («mándame un vídeo») se anima la imagen más reciente: cualquier
      // imagen sirve. Con petición concreta no se puede saber si esa imagen la cumple (otra ropa u otro lugar), así que
      // no se genera nada: se pide reintentar, antes de reservar créditos (no se cobra).
      if (detail) {
        logMedia({ ref, kind: "video", outcome: "plan_failed", reason: e instanceof Error ? e.message.slice(0, 80) : "unknown" });
        throw new MediaStageError("composition", "No se pudo preparar el vídeo. No se han descontado créditos. Inténtalo de nuevo.", 503, undefined, undefined, "plan_failed");
      }
      planSource = "fallback";
      plan = { scene: detail, reference: candidates.at(-1)?.n ?? 0, frameScene: "", feasible: true, limitation: "" };
    }
    // Una referencia explícita por posición («la primera foto») manda sobre la elección del modelo.
    const ordinal = explicitPhotoOrdinal(detail, candidates.length);
    const newFrame = ordinal === null && plan.reference === -1;
    const chosen =
      ordinal !== null ? candidates[ordinal - 1] : newFrame || plan.reference === 0 ? undefined : (candidates.find((c) => c.n === plan.reference) ?? candidates.at(-1));
    const refReason = newFrame
      ? "new_scene"
      : ordinal !== null
        ? "explicit_ordinal"
        : !chosen
          ? candidates.length ? "portrait_choice" : "no_photos"
          : chosen.n === plan.reference ? (chosen.n === candidates.length ? "latest" : "model_choice") : "latest_default";
    const refSource = newFrame ? "generated" : chosen ? "chat_photo" : "portrait";
    // Escena completa (imagen de partida + movimiento): la que se modera y la que se guarda en el mensaje.
    scene = newFrame ? `${plan.frameScene} Motion: ${plan.scene}` : plan.scene;

    if (!plan.feasible) {
      logMedia({ ref, kind: "video", outcome: "not_feasible", refSource, refMessageId: chosen?.id, refReason });
      throw new MediaStageError(
        "composition",
        plan.limitation || "Lo que pides no cabe en un único vídeo de 5 segundos. Pídeme un solo momento de esa escena.",
      );
    }

    // 2. Moderación de la petición y de la escena final (con la imagen de partida nueva, si la hay), antes de cobrar.
    stage = "moderation";
    const mod = await moderateContent({
      ref,
      stage: "moderation",
      kind: "video",
      characterName: ctx.character.name,
      characterAge: ctx.character.age, // edad REAL, nunca la de referencia visual
      request: detail || "(no details)",
      scene,
      appearance: ctx.character.appearance,
      context: moderationContext(ctx.history),
      alwaysClassify: true,
    });
    if (!mod.allowed) {
      await logModeration(ctx, mod.category, "video", `${detail} | ${scene}`);
      throw new MediaStageError("moderation", mod.reason, 422, mod.category, mod.layer, mod.rule);
    }

    // 3. Primer fotograma: la foto elegida o el retrato, con procedencia e integridad comprobadas (0021); o, en una
    // escena nueva, una imagen generada a partir del retrato verificado. Si algo falla, se para aquí (reserva liberada
    // en el catch): nunca se sustituye por otra imagen.
    stage = "context";
    const frameStarted = performance.now();
    let frame: Frame | GeneratedFrame = await verifiedFrame(ctx, chosen, portrait, ref);
    if (newFrame) {
      frame = await generateStartFrame(ctx, frame.image, plan.frameScene, ref, started, (s) => (stage = s), (n) => (frameImages = n));
    }
    const frameMs = performance.now() - frameStarted;
    const image = frame.image;
    const prompt = videoPrompt(plan.scene, ctx.character.age, { fromChatPhoto: Boolean(chosen) || newFrame });

    stage = "generation";
    const [job, caption] = await Promise.all([
      queueVideo({ imageDataUrl: image.dataUrl, prompt }),
      chatCompletion({ messages: captionMessages(ctx.character.name, "video", detail, scene), maxTokens: 60 }).catch(() => ""),
    ]);
    // Qué recibe realmente el modelo: id de la imagen de origen y longitud del prompt (sin contenido).
    logMedia({
      ref,
      kind: "video",
      outcome: "queued",
      model: job.model,
      refSource,
      refMessageId: chosen?.id,
      refReason,
      ...("attempts" in frame ? { frameAttempts: frame.attempts, frameImages: frame.images, identity: frame.identity, faceRefine: frame.refined, frameGenerationMs: frame.generationMs } : {}),
      candidates: candidates.length,
      planSource,
      imageBytes: image.bytes.length,
      provenance: frame.provenance,
      frameMs: Math.round(frameMs * 100) / 100,
      hashMs: frame.hashMs !== undefined ? Math.round(frame.hashMs * 100) / 100 : undefined,
      promptLength: prompt.length,
      ms: Date.now() - started,
      fromChat,
    });
    if (mediaDebugEnabled()) console.info(JSON.stringify({ event: "media_debug_video", ref, prompt, refMessageId: chosen?.id }));

    stage = "storage";
    const now = Date.now();
    const userMsg: ChatMessage | null = fromChat || target ? null : { ...requestMessage(detail), createdAt: new Date(now).toISOString() };
    const videoMsg: ChatMessage = {
      id: videoMsgId,
      role: "assistant",
      kind: "video",
      // El texto se muestra solo cuando el vídeo está listo; si falla se sustituye por el error.
      content: caption.replace(/^["“]|["”]$/g, ""),
      status: "pending",
      scene,
      job: await signJob({ ...job, messageId: videoMsgId, issuedAt: now, ...(hold?.hold_id ? { holdId: hold.hold_id } : {}), ...(target ? { offerId: target.offerId, ...(usageKey ? { usageKey } : {}) } : {}), ...(frameImages ? { frameModel: veniceModels.imageEdit, frameImages } : {}) }),
      createdAt: new Date(now + 1).toISOString(),
    };

    let messages = [...(userMsg ? [userMsg] : []), videoMsg];
    if (ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      if (target) {
        // La tarjeta pasa a «Preparando tu vídeo…» en el mismo mensaje; el estado lo cierra /api/chat/video/status.
        const updated = await fulfillLockedMessage(ctx.session, target.messageId, { status: "pending", content: videoMsg.content, scene, job: videoMsg.job });
        if (!updated) throw new MediaStageError("storage", "Este vídeo ya se había pedido.", 409);
        messages = [updated];
      } else messages = await insertMessages(ctx.session, ctx.conversation.id, messages);
    }
    queued = true;
    return NextResponse.json({ messages, ref });
  } catch (error) {
    // Nada en marcha: se libera la reserva (créditos o vídeo incluido del plan). Sin reintentos automáticos.
    if (hold?.hold_id && ctx?.session) await release(ctx.session, hold.hold_id).catch(() => {});
    if (target && ctx?.session && !queued) await offerSettle(ctx.session, target.offerId, false).catch(() => {});
    if (usageKey && ctx?.session) await usageFinish(ctx.session, usageKey, { outcome: "failed", source: "none", ...(frameImages ? { costUsd: imageCost(veniceModels.imageEdit, frameImages) } : {}) });
    return mediaFailure({ error, stage, kind: "video", ref, started, fromChat, ctx, request: detail, scene });
  }
}

/**
 * Fotos de la pareja que pueden ser primer fotograma, de la más antigua a la más reciente, y el retrato.
 * - Supabase: las fotos que la pareja envió en la conversación (mensajes guardados por el servidor) con su registro de
 *   procedencia, obtenidos en UNA consulta junto con el del retrato. Una foto protegida que sigue bloqueada, o una sin
 *   registro, sigue en la lista (para no elegir otra en su lugar sin decirlo) pero no puede animarse: se explica por qué.
 *   Al planificador solo le llegan el pie y la escena (texto), nunca el original de una foto bloqueada.
 *   Las fotos subidas por el usuario nunca son candidatas (no son mensajes de la pareja ni tienen registro).
 * - Local (solo desarrollo): las que envía el navegador, solo si están en el historial y llevan la firma del servidor,
 *   que solo se emite tras superar los controles (así nunca se anima una imagen subida por el usuario ni de otra pareja).
 */
async function referenceCandidates(
  ctx: ChatContext,
  localPhotos: LocalPhoto[] | undefined,
  ref: string,
): Promise<{ candidates: Candidate[]; portrait?: ProvenanceRow }> {
  const sent = ctx.history.filter((m) => m.role === "assistant" && m.kind === "image" && m.status !== "failed").slice(-MAX_REFERENCE_PHOTOS);

  if (ctx.mode === "supabase" && ctx.session) {
    const itemIds = sent.flatMap((m) => (m.mediaItemId ? [m.mediaItemId] : []));
    const messageIds = sent.flatMap((m) => (m.mediaItemId ? [] : [m.id]));
    const rows = await provenanceForVideo(ctx.session, ctx.character.id, messageIds, itemIds).catch((e) => {
      if (!(e instanceof ProvenanceError)) throw e;
      logMedia({ ref, kind: "video", outcome: "reference_blocked", reason: e.reason, code: e.detail });
      throw new MediaStageError("context", PROVENANCE_MESSAGES.unavailable, 503, undefined, undefined, "provenance_unavailable");
    });
    const byMessage = new Map(rows.flatMap((r) => (r.message_id ? [[r.message_id, r] as const] : [])));
    const byItem = new Map(rows.flatMap((r) => (r.media_item_id ? [[r.media_item_id, r] as const] : [])));
    const candidates = sent.map((m, i) => ({
      n: i + 1,
      id: m.id,
      caption: m.content.slice(0, 120),
      scene: (m.scene ?? "").slice(0, 300),
      row: m.mediaItemId ? byItem.get(m.mediaItemId) : byMessage.get(m.id),
    }));
    const missing = candidates.filter((c) => !c.row).length;
    if (missing) logMedia({ ref, kind: "video", outcome: "reference_unregistered", count: missing });
    return { candidates, portrait: rows.find((r) => r.source === "portrait") };
  }

  const byId = new Map((Array.isArray(localPhotos) ? localPhotos : []).filter((p) => typeof p?.id === "string").map((p) => [p.id!, p]));
  const context = photoContext(ctx.character.name, ctx.character.appearance, ctx.character.age);
  const candidates: Candidate[] = [];
  let rejected = 0;
  for (const m of sent) {
    const p = byId.get(m.id);
    const img = p ? decodeImageDataUrl(p.dataUrl) : null;
    const signed = img && (await verifyImageSignature(img.bytes, context, p?.token));
    if (!signed) rejected++;
    // Sin firma válida sigue en la lista (no se elige otra en su lugar), pero no puede animarse.
    candidates.push({ n: candidates.length + 1, id: m.id, caption: m.content.slice(0, 120), scene: (m.scene ?? "").slice(0, 300), local: signed ? img : undefined });
  }
  if (rejected) logMedia({ ref, kind: "video", outcome: "reference_rejected", count: rejected, reason: "unsigned_or_invalid" });
  return { candidates };
}

/**
 * Primer fotograma verificado. Supabase: lee el archivo de la ruta REGISTRADA (una descarga), comprueba su SHA-256 y su
 * validación; una imagen validada al generarse no repite ninguna comprobación de pago. Una imagen anterior a 0021
 * (pendiente) pasa UNA comprobación de edad, que queda ligada a su hash. Local: firma del servidor ya comprobada.
 */
async function verifiedFrame(ctx: ChatContext, chosen: Candidate | undefined, portrait: ProvenanceRow | undefined, ref: string): Promise<Frame> {
  if (ctx.mode !== "supabase" || !ctx.session) {
    // Modo local: la foto elegida y el retrato llegan con la firma del servidor (comprobada en referenceCandidates y en
    // resolveChatContext), que solo se emite tras superar la moderación y el control de edad.
    if (chosen && !chosen.local) {
      logMedia({ ref, kind: "video", outcome: "reference_blocked", reason: "missing", source: "chat_photo" });
      throw new MediaStageError("context", PROVENANCE_MESSAGES.missing, 422, undefined, undefined, "provenance_missing");
    }
    return { image: chosen?.local ?? (await ctx.loadPortrait()), provenance: "signed" };
  }
  const session = ctx.session;
  const row = chosen ? chosen.row : portrait;
  try {
    if (!row) throw new ProvenanceError("missing");
    const image = await loadVerifiedImage(session, row, ref);
    const provenance = await ensureValidated(session, row, image.sha256, () => assertImageShowsAdult(image.base64, image.mime, { ref, source: "video_frame" }), ref);
    return { image, provenance, hashMs: image.hashMs };
  } catch (e) {
    // Imagen anterior a 0021 que no supera la comprobación única (posible menor o no verificable): rechazada para siempre.
    // Un fallo técnico del control (VeniceError 503) sigue su curso: la imagen queda pendiente y no se cobra.
    if (e instanceof VeniceError && e.code === "content_policy") throw new MediaStageError("age_check", PROVENANCE_MESSAGES.rejected);
    if (!(e instanceof ProvenanceError)) throw e;
    logMedia({ ref, kind: "video", outcome: "reference_blocked", reason: e.reason, source: row?.source ?? (chosen ? "chat_photo" : "portrait") });
    const status = e.reason === "busy" ? 409 : e.reason === "unavailable" || e.reason === "storage" ? 503 : 422;
    throw new MediaStageError("context", PROVENANCE_MESSAGES[e.reason], status, undefined, undefined, `provenance_${e.reason}`);
  }
}

/**
 * Imagen de partida de una escena nueva, con la misma cadena que una foto del chat: el retrato verificado como
 * referencia de identidad, la escena pedida (ropa y lugar de la petición, nunca del retrato), filtro del proveedor,
 * refuerzo facial opcional y control de edad. Después, control de identidad frente al retrato, tolerante a iluminación,
 * peinado, ropa, pose y encuadre: si no es la misma persona, UN reintento (si queda tiempo); si vuelve a fallar, se
 * para. Nada de esto se guarda ni se publica: la imagen solo existe para encolar el vídeo.
 */
async function generateStartFrame(
  ctx: ChatContext,
  portrait: DecodedImage,
  frameScene: string,
  ref: string,
  started: number,
  setStage: (s: MediaStage) => void,
  setImages: (n: number) => void,
): Promise<GeneratedFrame> {
  const prompt = photoPrompt(frameScene, ctx.character.appearance, promptLimit(veniceModels.imageEdit), ctx.character.age);
  const debug = mediaDebugEnabled();
  let images = 0;
  let generationMs = 0;
  for (let attempt = 1; attempt <= 2; attempt++) {
    setStage("generation");
    const genStarted = Date.now();
    let image: GeneratedImage = await generateFromReference({ referenceBase64: portrait.base64, prompt });
    setImages(++images);
    generationMs += Date.now() - genStarted;
    if (debug) console.info(JSON.stringify({ event: "media_debug_video_frame", ref, attempt, model: veniceModels.imageEdit, safeMode: venicePhotoSafeMode, prompt, blurred: image.blurred }));
    if (image.blurred) {
      throw new MediaStageError(
        "provider_filter",
        venicePhotoSafeMode
          ? "La imagen de partida del vídeo no ha superado los filtros de contenido, así que no se ha hecho el vídeo. No se han descontado créditos."
          : "La imagen de partida del vídeo ha salido difuminada, así que no se ha hecho el vídeo. No se han descontado créditos.",
        422,
        undefined,
        "provider",
        "blurred",
      );
    }
    let refined: GeneratedFrame["refined"] = "skipped";
    if (faceRefineMode === "always" || (faceRefineMode === "wide" && isWideShot(frameScene))) {
      try {
        const better = await refineFaceIdentity({ baseBase64: image.base64, referenceBase64: portrait.base64, prompt: faceRefinePrompt(ctx.character.age) });
        setImages(++images);
        if (!better.blurred) {
          image = better;
          refined = "applied";
        } else refined = "failed";
      } catch (e) {
        refined = "failed";
        logMedia({ ref, kind: "video", outcome: "face_refine_failed", code: e instanceof VeniceError ? e.code : "internal" });
      }
    }
    setStage("age_check");
    await assertImageShowsAdult(image.base64, image.mime, { ref, source: "video_frame", blurred: image.blurred }).catch((e) => {
      throw e instanceof VeniceError && e.code === "content_policy" ? new MediaStageError("age_check", e.message) : e;
    });
    setStage("identity_check");
    const identity = await checkSameIdentity({ base64: portrait.base64, mime: portrait.mime }, image, { ref, attempt });
    if (identity !== "mismatch") {
      const bytes = new Uint8Array(Buffer.from(image.base64, "base64"));
      return { image: { mime: image.mime, base64: image.base64, bytes, dataUrl: toDataUrl(image.mime, image.base64) }, provenance: "generated", attempts: attempt, images, identity, refined, generationMs };
    }
    const canRetry = attempt === 1 && Date.now() - started < RETRY_DEADLINE_MS;
    logMedia({ ref, kind: "video", outcome: "identity_mismatch", attempt, retry: canRetry, ms: Date.now() - started });
    if (!canRetry) break;
  }
  throw new MediaStageError(
    "identity_check",
    "No he conseguido una imagen de partida en la que se me reconozca bien, así que no he hecho el vídeo. No se han descontado créditos. Inténtalo de nuevo.",
    422,
    undefined,
    undefined,
    "identity_mismatch",
  );
}
