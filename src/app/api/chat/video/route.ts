import { NextResponse } from "next/server";
import { chatCompletion, queueVideo } from "@/lib/venice/client";
import { mediaDebugEnabled, VeniceError } from "@/lib/venice/config";
import { assertImageShowsAdult, moderateContent } from "@/lib/safety/ai-moderation";
import { COMPOSER_REFUSED_REASON, ComposerRefusalError } from "@/lib/safety/refusal";
import { MAX_MESSAGE_LENGTH } from "@/lib/safety/moderation";
import { captionMessages, videoPrompt } from "@/lib/persona";
import { composeVideoPlan, explicitPhotoOrdinal, type ReferencePhoto, type VideoPlan } from "@/lib/media-intent";
import { logModeration, moderationContext, resolveChatContext, type ChatContext, type LocalPayload } from "@/lib/server/context";
import { badRequest, decodeImageDataUrl, photoContext, readJson, signJob, verifyImageSignature, type DecodedImage } from "@/lib/server/http";
import { logMedia, mediaFailure, MediaStageError } from "@/lib/server/media-failure";
import { usageBegin, usageFinish, usageLimitResponse } from "@/lib/server/quotas";
import { getMessage, insertMessages } from "@/lib/server/store";
import { ensureValidated, loadVerifiedImage, PROVENANCE_MESSAGES, ProvenanceError, provenanceForVideo, type ProvenanceRow } from "@/lib/server/provenance";
import { refersToUserPhoto } from "@/lib/video-source";
import { deliveredMessageId, paymentMessage, release, reserve, reusedKeyMessage, type Reservation, availableCredits, creditsConfirmed } from "@/lib/server/billing";
import type { ChatMessage, MediaStage } from "@/lib/types";

export const maxDuration = 60;

/** Cuántas fotos recientes de la pareja se consideran como primer fotograma. */
const MAX_REFERENCE_PHOTOS = 6;

type LocalPhoto = { id?: string; dataUrl?: string; token?: string };
/** Foto candidata: en Supabase, con su registro de procedencia (o sin él: entonces no puede animarse). */
type Candidate = ReferencePhoto & { id: string; row?: ProvenanceRow; local?: DecodedImage };
type Frame = { image: DecodedImage; provenance: "verified" | "checked" | "signed"; hashMs?: number };

/**
 * Vídeo de la pareja (imagen a vídeo). El primer fotograma es una foto que la pareja ya envió en el
 * chat: la que el usuario menciona («la primera», «la de la cafetería») o, si no menciona ninguna,
 * la más reciente. Así el vídeo continúa esa escena (identidad, ropa, lugar, encuadre). Solo si no
 * hay ninguna foto válida se usa el retrato. Si la acción pedida no es posible desde ese fotograma
 * (otro lugar, otra ropa…), no se genera nada y se explica la limitación: nunca se sustituye la acción.
 * Venice lo procesa en cola; el navegador consulta el estado en /api/chat/video/status.
 */
export async function POST(request: Request) {
  const body = await readJson<LocalPayload & { request?: string; fromChat?: boolean; photos?: LocalPhoto[]; idempotencyKey?: string; confirmCredits?: boolean; expectedCredits?: number }>(request);
  const detail = body?.request?.trim() ?? "";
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
  const videoMsgId = crypto.randomUUID();
  let usageKey: string | null = null;
  try {
    ctx = await resolveChatContext(body);
    // Nunca se anima una foto subida por el usuario: si la pide, se explica (sin coste) en lugar de usar otra imagen.
    if (refersToUserPhoto(detail)) {
      throw new MediaStageError("context", "Solo puedo hacer vídeos a partir de mi retrato o de fotos que te haya enviado yo, no de fotos tuyas.", 422, undefined, undefined, "user_photo");
    }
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
      plan = { scene: detail, reference: candidates.at(-1)?.n ?? 0, feasible: true, limitation: "" };
    }
    // Una referencia explícita por posición («la primera foto») manda sobre la elección del modelo.
    const ordinal = explicitPhotoOrdinal(detail, candidates.length);
    const chosen = ordinal !== null ? candidates[ordinal - 1] : (candidates.find((c) => c.n === plan.reference) ?? candidates.at(-1));
    const refReason = !chosen ? "no_photos" : ordinal !== null ? "explicit_ordinal" : chosen.n === plan.reference ? (chosen.n === candidates.length ? "latest" : "model_choice") : "latest_default";
    scene = plan.scene;

    if (!plan.feasible) {
      logMedia({ ref, kind: "video", outcome: "not_feasible", refSource: chosen ? "chat_photo" : "portrait", refMessageId: chosen?.id, refReason });
      throw new MediaStageError(
        "composition",
        plan.limitation || "Lo que pides no se puede hacer a partir de la foto de partida del vídeo. Pídeme primero una foto así y luego el vídeo.",
      );
    }

    // 2. Moderación de la petición y de la escena final.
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

    // Cuentas (después de la moderación: un bloqueo nunca cobra). Premium consume primero sus vídeos incluidos;
    // después, créditos con confirmación explícita (5 por vídeo de 5 s). La reserva se confirma cuando el vídeo
    // está listo (/api/chat/video/status) y se libera si falla. Una clave ya usada nunca genera otro vídeo.
    if (ctx.mode === "supabase" && ctx.session) {
      const key = typeof body?.idempotencyKey === "string" && /^[\w-]{8,80}$/.test(body.idempotencyKey) ? body.idempotencyKey : crypto.randomUUID();
      const begun = await usageBegin(ctx.session, "video", `video-${videoMsgId}`, ctx.character.id);
      if (begun === "rate_limited" || begun === "cost_blocked") return usageLimitResponse(begun, ref);
      if (begun === "ok") usageKey = `video-${videoMsgId}`;
      const r = await reserve(ctx.session, "video_5s", key, await creditsConfirmed(ctx.session, "video_5s", body?.confirmCredits, body?.expectedCredits));
      if (r.outcome === "completed" || r.outcome === "in_progress" || r.outcome === "released" || r.outcome === "key_conflict") {
        logMedia({ ref, kind: "video", outcome: "reused_key", reason: r.outcome });
        if (usageKey) await usageFinish(ctx.session, usageKey, { outcome: "blocked", source: "none" });
        usageKey = null;
        if (r.outcome === "completed" && ctx.conversation) {
          const id = await deliveredMessageId(ctx.session, r.hold_id!);
          const delivered = id ? await getMessage(ctx.session, ctx.conversation.id, id) : null;
          if (delivered) return NextResponse.json({ messages: [delivered], replay: true, ref });
        }
        return NextResponse.json({ error: reusedKeyMessage(r.outcome, "el vídeo"), code: r.outcome === "completed" ? "already_completed" : r.outcome, ref }, { status: 409 });
      }
      if (r.outcome !== "reserved") {
        logMedia({ ref, kind: "video", outcome: "payment_required", reason: r.outcome, credits: r.credits });
        if (usageKey) await usageFinish(ctx.session, usageKey, { outcome: "blocked", source: "none" });
        usageKey = null;
        return NextResponse.json(
          { error: paymentMessage(r, "este vídeo"), code: r.outcome === "confirmation_required" ? "confirm_credits" : "payment_required", reason: r.outcome, credits: r.credits, balance: await availableCredits(ctx.session), idempotencyKey: key, ref },
          { status: 402 },
        );
      }
      hold = r;
    }

    // 3. Primer fotograma: la foto elegida o, si no hay ninguna foto, el retrato. Solo imágenes generadas y validadas
    // por Kascai, con procedencia e integridad comprobadas (0021). Si la elegida no se puede verificar, se para aquí
    // (reserva liberada en el catch): nunca se sustituye por otra imagen.
    stage = "context";
    const frameStarted = performance.now();
    const frame = await verifiedFrame(ctx, chosen, portrait, ref);
    const frameMs = performance.now() - frameStarted;
    const image = frame.image;
    const prompt = videoPrompt(scene, ctx.character.age, { fromChatPhoto: Boolean(chosen) });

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
      refSource: chosen ? "chat_photo" : "portrait",
      refMessageId: chosen?.id,
      refReason,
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
      job: await signJob({ ...job, messageId: videoMsgId, issuedAt: now, ...(hold?.hold_id ? { holdId: hold.hold_id } : {}) }),
      createdAt: new Date(now + 1).toISOString(),
    };

    let messages = [...(userMsg ? [userMsg] : []), videoMsg];
    if (ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      messages = await insertMessages(ctx.session, ctx.conversation.id, messages);
    }
    return NextResponse.json({ messages, ref });
  } catch (error) {
    // Nada en marcha: se libera la reserva (créditos o vídeo incluido del plan). Sin reintentos automáticos.
    if (hold?.hold_id && ctx?.session) await release(ctx.session, hold.hold_id).catch(() => {});
    if (usageKey && ctx?.session) await usageFinish(ctx.session, usageKey, { outcome: "failed", source: "none" });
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
