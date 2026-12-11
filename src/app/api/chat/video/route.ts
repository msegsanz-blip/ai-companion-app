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
import { downloadMedia, getMessage, insertMessages } from "@/lib/server/store";
import { deliveredMessageId, paymentMessage, release, reserve, reusedKeyMessage, type Reservation } from "@/lib/server/billing";
import type { ChatMessage, MediaStage } from "@/lib/types";

export const maxDuration = 60;

/** Cuántas fotos recientes de la pareja se consideran como primer fotograma. */
const MAX_REFERENCE_PHOTOS = 6;

type LocalPhoto = { id?: string; dataUrl?: string; token?: string };
type Candidate = ReferencePhoto & { id: string; load: () => Promise<DecodedImage> };

/**
 * Vídeo de la pareja (imagen a vídeo). El primer fotograma es una foto que la pareja ya envió en el
 * chat: la que el usuario menciona («la primera», «la de la cafetería») o, si no menciona ninguna,
 * la más reciente. Así el vídeo continúa esa escena (identidad, ropa, lugar, encuadre). Solo si no
 * hay ninguna foto válida se usa el retrato. Si la acción pedida no es posible desde ese fotograma
 * (otro lugar, otra ropa…), no se genera nada y se explica la limitación: nunca se sustituye la acción.
 * Venice lo procesa en cola; el navegador consulta el estado en /api/chat/video/status.
 */
export async function POST(request: Request) {
  const body = await readJson<LocalPayload & { request?: string; fromChat?: boolean; photos?: LocalPhoto[]; idempotencyKey?: string; confirmCredits?: boolean }>(request);
  const detail = body?.request?.trim() ?? "";
  const fromChat = body?.fromChat === true;
  if (detail.length > MAX_MESSAGE_LENGTH) return badRequest("Petición demasiado larga.");

  const ref = crypto.randomUUID().slice(0, 8);
  const started = Date.now();
  let stage: MediaStage = "context";
  let ctx: ChatContext | undefined;
  let scene: string | undefined;
  let hold: Reservation | null = null;
  try {
    ctx = await resolveChatContext(body);
    const candidates = await referenceCandidates(ctx, body?.photos, ref);

    // 1. Plan: foto de partida, movimiento y viabilidad (misma llamada que componía la escena).
    stage = "composition";
    let plan: VideoPlan;
    let planSource: "model" | "fallback" = "model";
    try {
      plan = await composeVideoPlan({ character: ctx.character, history: ctx.history, request: detail, photos: candidates });
    } catch (e) {
      // Negativa del planificador: nunca se envía al generador ni se sustituye por otra cosa; se para aquí.
      if (e instanceof ComposerRefusalError) throw new MediaStageError("composition", COMPOSER_REFUSED_REASON, 422, undefined, undefined, `composer_refusal_${e.part}`);
      // Fallo técnico del plan: se usa la petición literal y la foto más reciente (como antes, sin inventar nada).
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
      const r = await reserve(ctx.session, "video_5s", key, body?.confirmCredits === true);
      if (r.outcome === "completed" || r.outcome === "in_progress" || r.outcome === "released" || r.outcome === "key_conflict") {
        logMedia({ ref, kind: "video", outcome: "reused_key", reason: r.outcome });
        if (r.outcome === "completed" && ctx.conversation) {
          const id = await deliveredMessageId(ctx.session, r.hold_id!);
          const delivered = id ? await getMessage(ctx.session, ctx.conversation.id, id) : null;
          if (delivered) return NextResponse.json({ messages: [delivered], replay: true, ref });
        }
        return NextResponse.json({ error: reusedKeyMessage(r.outcome, "el vídeo"), code: r.outcome === "completed" ? "already_completed" : r.outcome, ref }, { status: 409 });
      }
      if (r.outcome !== "reserved") {
        logMedia({ ref, kind: "video", outcome: "payment_required", reason: r.outcome, credits: r.credits });
        return NextResponse.json(
          { error: paymentMessage(r, "este vídeo"), code: r.outcome === "confirmation_required" ? "confirm_credits" : "payment_required", reason: r.outcome, credits: r.credits, idempotencyKey: key, ref },
          { status: 402 },
        );
      }
      hold = r;
    }

    // 3. Primer fotograma: la foto elegida o, si no hay ninguna válida, el retrato.
    stage = "context";
    const image = chosen ? await chosen.load() : await ctx.loadPortrait();
    const prompt = videoPrompt(scene, ctx.character.age, { fromChatPhoto: Boolean(chosen) });

    // Control de edad del fotograma de entrada (retrato o foto del chat), antes de enviarlo al modelo de vídeo:
    // ninguna imagen se anima sin verificar que muestra a una persona adulta, venga de donde venga. Si no se puede
    // verificar, se bloquea y la reserva se libera (catch) sin cobrar.
    stage = "age_check";
    await assertImageShowsAdult(image.base64, image.mime, { ref, source: "video_frame" }).catch((e) => {
      throw e instanceof VeniceError && e.code === "content_policy" ? new MediaStageError("age_check", e.message) : e;
    });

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
      promptLength: prompt.length,
      ms: Date.now() - started,
      fromChat,
    });
    if (mediaDebugEnabled()) console.info(JSON.stringify({ event: "media_debug_video", ref, prompt, refMessageId: chosen?.id }));

    stage = "storage";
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
    return mediaFailure({ error, stage, kind: "video", ref, started, fromChat, ctx, request: detail, scene });
  }
}

/**
 * Fotos de la pareja que pueden ser primer fotograma, de la más antigua a la más reciente.
 * - Supabase: las fotos guardadas de la conversación (fuente de verdad del servidor).
 * - Local: las que envía el navegador, solo si están en el historial y llevan la firma del servidor
 *   (así nunca se anima una imagen subida por el usuario ni de otra pareja).
 */
async function referenceCandidates(ctx: ChatContext, localPhotos: LocalPhoto[] | undefined, ref: string): Promise<Candidate[]> {
  const sent = ctx.history.filter((m) => m.role === "assistant" && m.kind === "image" && m.status !== "failed").slice(-MAX_REFERENCE_PHOTOS);
  const out: Candidate[] = [];

  if (ctx.mode === "supabase" && ctx.session) {
    const session = ctx.session;
    for (const m of sent) {
      // Foto protegida: si sigue bloqueada no puede ser fotograma (revelaría el original); si se desbloqueó,
      // se lee el original del bucket protegido con la clave de servicio.
      if (m.mediaItemId) {
        if (m.locked !== false) continue;
        const { data: item } = await session.supabase.from("media_items").select("original_path, original_bucket, locked").eq("id", m.mediaItemId).maybeSingle();
        if (!item || item.locked) continue;
        out.push({
          n: out.length + 1,
          id: m.id,
          caption: m.content.slice(0, 120),
          scene: (m.scene ?? "").slice(0, 300),
          load: async () => {
            const { data: blob, error } = await session.db.storage.from(item.original_bucket).download(item.original_path);
            if (error || !blob) throw new Error("original not found");
            const bytes = new Uint8Array(await blob.arrayBuffer());
            const mime = blob.type || "image/webp";
            const base64 = Buffer.from(bytes).toString("base64");
            return { bytes, mime, base64, dataUrl: `data:${mime};base64,${base64}` };
          },
        });
        continue;
      }
      const path = m.mediaUrl?.startsWith("/api/media/") ? m.mediaUrl.slice("/api/media/".length) : null;
      if (!path) continue;
      out.push({
        n: out.length + 1,
        id: m.id,
        caption: m.content.slice(0, 120),
        scene: (m.scene ?? "").slice(0, 300),
        load: async () => {
          const blob = await downloadMedia(session, path);
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const mime = blob.type || "image/webp";
          const base64 = Buffer.from(bytes).toString("base64");
          return { bytes, mime, base64, dataUrl: `data:${mime};base64,${base64}` };
        },
      });
    }
    return out;
  }

  const byId = new Map((Array.isArray(localPhotos) ? localPhotos : []).filter((p) => typeof p?.id === "string").map((p) => [p.id!, p]));
  const context = photoContext(ctx.character.name, ctx.character.appearance, ctx.character.age);
  let rejected = 0;
  for (const m of sent) {
    const p = byId.get(m.id);
    const img = p ? decodeImageDataUrl(p.dataUrl) : null;
    if (!img || !(await verifyImageSignature(img.bytes, context, p?.token))) {
      if (p) rejected++;
      continue;
    }
    out.push({ n: out.length + 1, id: m.id, caption: m.content.slice(0, 120), scene: (m.scene ?? "").slice(0, 300), load: async () => img });
  }
  if (rejected) logMedia({ ref, kind: "video", outcome: "reference_rejected", count: rejected, reason: "unsigned_or_invalid" });
  return out;
}
