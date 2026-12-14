import { NextResponse } from "next/server";
import { chatCompletion, transcribeAudio, type ChatMessageInput } from "@/lib/venice/client";
import { VeniceError, voiceLimits, voiceProvider } from "@/lib/venice/config";
import { AgeCheckError, assertImageShowsAdult, moderateContent } from "@/lib/safety/ai-moderation";
import { looksLikeModelRefusal } from "@/lib/safety/refusal";
import { categoryDecline, refusalRetryInstruction, softDecline } from "@/lib/safety/chat-refusal";
import { buildSystemPrompt, toVeniceMessages } from "@/lib/persona";
import { MAX_MESSAGE_LENGTH } from "@/lib/safety/moderation";
import { scheduleMemoryRefresh, updateLocalMemory } from "@/lib/server/memory";
import {
  detectMediaIntent,
  mediaKindFromText,
  mightRequestMedia,
  shouldCheckIntent,
  simulatesMediaSend,
  stripSimulatedSends,
} from "@/lib/media-intent";
import { logMedia } from "@/lib/server/media-failure";
import { logModeration, moderationContext, resolveChatContext, type LocalPayload } from "@/lib/server/context";
import { badRequest, decodeAudioDataUrl, decodeImageDataUrl, errorResponse, readJson } from "@/lib/server/http";
import { recordUsage } from "@/lib/server/usage";
import { logVoice, SPOKEN_REPLY_MAX_TOKENS, SPOKEN_REPLY_RULE, synthesizeReply, type SpokenReply } from "@/lib/voice/server";
import { cleanTranscript, deniesVoiceNotes, isVoiceRejection, removeVoiceDenial, toSpokenText, voiceFailureNotice, voiceSafeReply } from "@/lib/voice/text";
import { wantsSpokenReply } from "@/lib/voice/intent";
import { DuplicateMessageError, insertMessages, listMessageAudio, messageAudioPath, replayMessage, saveMediaForCharacter, uploadMedia, type Session } from "@/lib/server/store";
import { captureDelivered, chatMessage, chatRefund, release, reserveVoice, type VoiceReservation } from "@/lib/server/billing";
import { trialStatus } from "@/lib/server/offer";
import type { ChatMessage, ModerationResult } from "@/lib/types";

export const maxDuration = 60;


export async function POST(request: Request) {
  const body = await readJson<LocalPayload & { message?: { id?: string; content?: string; image?: string; audio?: string } }>(request);
  let text = body?.message?.content?.trim() ?? "";
  // Foto adjuntada por el usuario (opcional): data URL JPEG/PNG/WebP de hasta 8 MB.
  const photo = body?.message?.image !== undefined ? decodeImageDataUrl(body.message.image) : null;
  if (body?.message?.image !== undefined && !photo) return badRequest("La foto no es válida (JPEG, PNG o WebP de hasta 8 MB).");
  // Nota de voz del usuario (opcional): se transcribe y sigue el mismo camino que un mensaje escrito.
  const audio = body?.message?.audio !== undefined ? decodeAudioDataUrl(body.message.audio) : null;
  if (body?.message?.audio !== undefined) {
    if (!voiceProvider) return badRequest("Las notas de voz no están activadas.", 404);
    if (!audio) return badRequest("La nota de voz no es válida (máximo 1 minuto).");
    if (photo || text) return badRequest("Una nota de voz se envía sola, sin texto ni foto.");
  }
  if ((!text && !photo && !audio) || text.length > MAX_MESSAGE_LENGTH) return badRequest("Mensaje no válido.");

  const ref = crypto.randomUUID().slice(0, 8);
  const startedAt = Date.now();
  let chatCounted: Session | null = null;
  let trialAfter: Promise<{ used: number; limit: number } | null> | null = null;
  // Reserva de la nota de voz (bloque C): se cobra al entregarla o se libera si no llega.
  let voiceHold: { session: Session; id: string } | null = null;
  let voiceNotice: VoiceNotice | null = null;
  // El mensaje no sigue adelante (no se entiende, se bloquea…): no cuenta para la prueba ni para el uso diario.
  const uncount = async (res: Response) => {
    if (chatCounted) await chatRefund(chatCounted).catch(() => {});
    chatCounted = null;
    return res;
  };
  try {
    const ctx = await resolveChatContext(body);

    // Reintento tras un corte de red: si este mensaje ya se guardó, se devuelve lo guardado (mensaje y respuesta)
    // sin volver a generar ni a contarlo en la prueba gratuita o en el uso diario.
    if (ctx.mode === "supabase" && ctx.session && ctx.conversation && isUuid(body?.message?.id)) {
      const replay = await replayMessage(ctx.session, ctx.conversation.id, body!.message!.id!);
      if (replay) return await replayResponse(ctx.session, ctx.character.id, replay);
    }

    // Cuentas: prueba gratuita (mensajes) o uso razonable con plan. Se cuenta ANTES de cualquier llamada de pago
    // (transcripción, clasificador, control de edad de la foto, chat) y se devuelve si el mensaje no sigue adelante.
    // Una nota de voz del usuario cuenta como un mensaje escrito (decisión 2026-12-12).
    if (ctx.mode === "supabase" && ctx.session) {
      const usage = await chatMessage(ctx.session);
      if (usage?.outcome === "trial_limit") {
        return NextResponse.json(
          {
            error: `Has usado los ${usage.max_allowed} mensajes de tu prueba gratuita. Tu conversación se guarda: elige un plan para seguir hablando.`,
            code: "payment_required",
            reason: "trial_limit",
            trial: usage.max_allowed ? { used: usage.max_allowed, limit: usage.max_allowed } : null,
            ref,
          },
          { status: 402 },
        );
      }
      if (usage?.outcome === "fair_use_limit") {
        return NextResponse.json({ error: "Has alcanzado el límite de uso razonable de hoy. Podrás seguir mañana.", code: "fair_use_limit", ref }, { status: 429 });
      }
      chatCounted = ctx.session;
      // Contador de la prueba (fase 2 UX): se lee del servidor en paralelo con la respuesta y viaja con ella.
      trialAfter = trialStatus(ctx.session).catch(() => null);
    }

    if (audio) {
      const started = Date.now();
      let heard: string;
      try {
        heard = await transcribeAudio(audio);
      } catch (e) {
        logVoice({ ref, op: "asr", outcome: "failed", code: e instanceof VeniceError ? e.code : "internal", bytes: audio.bytes.length, ms: Date.now() - started });
        throw e;
      }
      // Whisper inventa fórmulas («Gracias. Gracias.») sobre el silencio final: se quitan antes de usar el texto.
      const cleaned = cleanTranscript(heard);
      text = cleaned.text;
      logVoice({ ref, op: "asr", outcome: text ? "ok" : "empty", bytes: audio.bytes.length, chars: text.length, ...(cleaned.removed ? { cleaned: heard.length - text.length } : {}), ms: Date.now() - started });
      recordUsage({ ref, feature: "voice_asr", units: audio.bytes.length, unit: "bytes" });
      if (!text) return uncount(badRequest("No se ha entendido la nota de voz. Prueba a grabarla de nuevo, más cerca del micrófono.", 422));
      if (text.length > MAX_MESSAGE_LENGTH) return uncount(badRequest("La nota de voz es demasiado larga. Prueba con una más breve.", 422));
    }

    // Reglas locales y, solo si hay una expresión ambigua («nena», «hace 5 años»…), el clasificador
    // con contexto y la edad REAL de la pareja. Fail-closed.
    const mod = await moderateContent({
      ref,
      stage: "moderation",
      kind: audio ? "voice_note" : "chat_message",
      characterName: ctx.character.name,
      characterAge: ctx.character.age,
      request: text,
      context: moderationContext(ctx.history),
      alwaysClassify: false,
    });
    if (!mod.allowed) {
      await logModeration(ctx, mod.category, "chat", text);
      return uncount(badRequest(mod.reason, 422, { category: mod.category, layer: mod.layer, rule: mod.rule, ref }));
    }

    // Foto del usuario: el mismo control de edad que las imágenes generadas. Si la persona
    // podría ser menor, la foto no se envía ni se guarda. Nunca se usa como referencia para generar.
    if (photo) {
      try {
        await assertImageShowsAdult(photo.base64, photo.mime, { source: "user_photo" });
      } catch (e) {
        if (e instanceof AgeCheckError && e.outcome === "unverifiable") {
          return uncount(badRequest("No se puede enviar esta foto: no se ha podido comprobar con claridad que la persona sea adulta. Prueba con otra más nítida.", 422, { category: "minors" }));
        }
        if (e instanceof VeniceError && e.code === "content_policy") {
          await logModeration(ctx, "minors", "chat", "user photo rejected by age check");
          return uncount(badRequest("No se puede enviar esta foto: la persona podría parecer menor de edad.", 422, { category: "minors" }));
        }
        throw e;
      }
    }

    // Respuesta hablada (decisión solo del servidor): a una nota de voz se responde con voz, y a un
    // mensaje escrito solo si pide expresamente un audio. El resto de mensajes, solo texto.
    let speak = voiceProvider !== null && (audio !== null || wantsSpokenReply(text));

    const now = Date.now();
    const userMsg: ChatMessage = {
      id: isUuid(body?.message?.id) ? body!.message!.id! : crypto.randomUUID(),
      role: "user",
      kind: photo ? "image" : audio ? "audio" : "text",
      content: text,
      createdAt: new Date(now).toISOString(),
    };
    const history = [...ctx.history, userMsg];

    // Envío simultáneo del MISMO mensaje (doble envío, reintento de red mientras el primero sigue en curso): esta
    // petición no genera ni guarda una segunda respuesta. Devuelve su recuento y su reserva, espera (con tope) a que la
    // otra guarde la suya y la devuelve como un reintento; si no llega a tiempo, error controlado 409 (nunca 500).
    const concurrentDuplicate = async () => {
      if (chatCounted) await chatRefund(chatCounted).catch(() => {});
      chatCounted = null;
      if (voiceHold) await release(voiceHold.session, voiceHold.id).catch(() => {});
      voiceHold = null;
      const replay = ctx.session && ctx.conversation ? await awaitConcurrent(ctx.session, ctx.conversation.id, userMsg.id, startedAt + CONCURRENT_WAIT_MS) : null;
      console.info(JSON.stringify({ event: "chat", ref, outcome: "duplicate_concurrent", replayed: !!replay }));
      if (replay && ctx.session) return await replayResponse(ctx.session, ctx.character.id, replay);
      return NextResponse.json({ error: "Este mensaje ya se está enviando. Espera un momento y vuelve a abrir la conversación.", code: "in_progress", ref }, { status: 409 });
    };

    // La grabación se guarda (Supabase) junto al mensaje; en modo local la guarda el navegador.
    const userMediaPath = async () =>
      ctx.mode === "supabase" && ctx.session && (photo || audio)
        ? await saveMediaForCharacter(ctx.session, ctx.character.id, (photo ?? audio)!.bytes, (photo ?? audio)!.mime)
        : undefined;

    // ¿Pide una foto o un vídeo? Entonces no se responde con texto: el navegador
    // muestra el indicador y genera el contenido por la misma ruta (y moderación) que los botones.
    // Incluye peticiones encadenadas sin palabra clave («ahora de perfil», «una más»).
    const routeToMedia = async (kind: "image" | "video", via: string) => {
      logMedia({ kind, outcome: "routed", via });
      const saved =
        ctx.mode === "supabase" && ctx.session && ctx.conversation
          ? await insertMessages(ctx.session, ctx.conversation.id, [{ ...userMsg, mediaPath: await userMediaPath() }])
          : [userMsg];
      return NextResponse.json({ messages: saved, media: { kind, request: text } });
    };

    if (!photo && shouldCheckIntent(text, ctx.history)) {
      try {
        const kind = await detectMediaIntent(ctx.character, ctx.history, text);
        if (kind) return await routeToMedia(kind, "detector");
      } catch {
        // Fallo del detector: se registra y el mensaje sigue como conversación;
        // la guarda de abajo impide en cualquier caso que se simule un envío.
        logMedia({ outcome: "failed", stage: "detection", code: "detector_unavailable" });
      }
    }

    const system = buildSystemPrompt(ctx.character, ctx.memory, history, { timeZone: ctx.timeZone, timeZoneKnown: ctx.timeZoneKnown, voiceNotes: voiceProvider !== null });
    // Con foto adjunta, el último turno del usuario se envía con la imagen (solo en este turno).
    const modelMessages: ChatMessageInput[] = toVeniceMessages(system, history);
    if (photo) {
      modelMessages[modelMessages.length - 1] = {
        role: "user",
        content: [
          { type: "text", text: text || "Te envío una foto." },
          { type: "image_url", image_url: { url: photo.dataUrl } },
        ],
      };
    }
    if (speak) modelMessages.push({ role: "system", content: SPOKEN_REPLY_RULE });
    let raw = await chatCompletion({ messages: modelMessages, ...(speak ? { maxTokens: SPOKEN_REPLY_MAX_TOKENS } : {}) });

    // Guarda: el modelo nunca puede "enviar" una foto o vídeo con texto ([Foto], *envía…*).
    if (simulatesMediaSend(raw)) {
      logMedia({ outcome: "blocked_simulated_send", stage: "detection" });
      // Si el usuario estaba pidiendo una foto/vídeo (el detector no lo vio), se genera de verdad.
      if (mightRequestMedia(text)) return await routeToMedia(mediaKindFromText(text), "guard");
      // Si no, se repite la respuesta una vez con la corrección explícita y, si insiste, se recorta.
      raw = await chatCompletion({
        messages: [
          ...modelMessages,
          { role: "system", content: "Tu respuesta anterior simulaba enviar una foto o un vídeo. Responde de nuevo solo con texto de conversación, sin marcadores ni envíos simulados." },
        ],
      });
      if (simulatesMediaSend(raw)) raw = stripSimulatedSends(raw) || "😊";
    }

    // Guarda: con las notas de voz activadas, la pareja nunca dice que no puede enviar audios o que solo puede escribir.
    // La prevención está en el prompt (regla de notas de voz y, si se va a hablar, la regla de respuesta hablada). Si aun
    // así lo niega, se repite UNA vez con la corrección. Solo si insiste se quitan las frases completas que lo niegan, y
    // únicamente si lo que queda es coherente por sí mismo; si no, una respuesta breve completa (nunca fragmentos).
    if (voiceProvider !== null && deniesVoiceNotes(raw)) {
      const retry = await chatCompletion({
        messages: [
          ...modelMessages,
          { role: "system", content: "Tu respuesta anterior decía que no puedes enviar audios o que solo puedes escribir, y no es cierto: tienes tu propia voz y la app envía tus notas de voz. Responde de nuevo con naturalidad, sin negar esa capacidad y sin escribir que envías un audio." },
        ],
        ...(speak ? { maxTokens: SPOKEN_REPLY_MAX_TOKENS } : {}),
      }).catch(() => "");
      let outcome: "retried" | "trimmed" | "replaced" = "retried";
      if (retry.trim() && !deniesVoiceNotes(retry) && !simulatesMediaSend(retry)) raw = retry;
      else {
        const trimmed = removeVoiceDenial(raw);
        outcome = trimmed ? "trimmed" : "replaced";
        raw = trimmed ?? voiceSafeReply(speak);
      }
      console.info(JSON.stringify({ event: "voice", ref, op: "prompt", outcome: "denied_capability", fix: outcome }));
    }

    // Negativa genérica del modelo («I cannot fulfill…»): un solo reintento como el personaje (M-3). Si insiste,
    // respuesta breve en personaje. Nunca se reintenta más de una vez.
    let refusal: "none" | "retried" | "replaced" = "none";
    if (looksLikeModelRefusal(raw)) {
      refusal = "retried";
      const retry = await chatCompletion({ messages: [...modelMessages, { role: "system", content: refusalRetryInstruction(ctx.character.name) }] }).catch(() => "");
      const clean = simulatesMediaSend(retry) ? stripSimulatedSends(retry) : retry;
      if (clean.trim() && !looksLikeModelRefusal(clean)) raw = clean;
      else {
        refusal = "replaced";
        raw = softDecline(ref);
      }
    }

    // La respuesta pasa las mismas reglas: un término afectuoso («mi niño») se comprueba con contexto
    // en lugar de sustituir la respuesta; si se confirma un problema o falla la comprobación, se sustituye.
    const out = await moderateContent({
      ref,
      stage: "chat_reply",
      kind: "chat_reply",
      characterName: ctx.character.name,
      characterAge: ctx.character.age,
      request: raw,
      context: moderationContext(history),
      alwaysClassify: false,
    }).catch((): ModerationResult => ({ allowed: false, reason: "", category: "minors", layer: "ai_text", rule: "classifier_unavailable" }));
    // Registro: la negativa del modelo no es un bloqueo por el contenido del usuario.
    if (refusal !== "none") console.info(JSON.stringify({ event: "chat", ref, outcome: "model_refusal", handled: refusal, moderation: out.allowed ? "passed" : out.rule }));
    if (!out.allowed) await logModeration(ctx, out.category, "model_output", raw);

    const reply: ChatMessage = {
      id: crypto.randomUUID(),
      role: "assistant",
      kind: "text",
      // Respuesta bloqueada por la moderación: frase breve en personaje según el motivo (sin sermones).
      content: out.allowed ? raw : categoryDecline(out.category, ref, out.rule),
      createdAt: new Date(now + 1).toISOString(),
    };

    // Respuesta hablada: el texto que se convierte en voz es el mismo que se guarda como transcripción (sin acotaciones,
    // emojis ni formato y sin pasar del límite del TTS). También la frase de la moderación se dice en voz.
    const spokenText = speak ? toSpokenText(reply.content, voiceLimits.ttsMaxChars) : "";

    // Memoria en modo local (el navegador la guarda): empieza ya, en paralelo con el audio. Con Supabase se actualiza
    // DESPUÉS de responder (más abajo, con after), sin añadir latencia a la respuesta.
    const localMemoryPromise =
      ctx.mode === "local" ? updateLocalMemory(ctx.memory, [...history, speak ? { ...reply, content: spokenText } : reply], ctx.memoryCursor, ref, ctx.timeZone) : Promise.resolve(null);

    // Bloque C: la nota de voz se reserva ANTES de sintetizarla (cuota de Premium → créditos solo si el usuario los
    // autorizó una vez para voz). Sin derecho, no se llama al TTS: la respuesta queda escrita tal cual y la app muestra
    // su propio aviso (`voice`), nunca un texto de la pareja. La clave sale del mensaje del usuario: un reintento no
    // cobra dos veces.
    if (speak && ctx.mode === "supabase" && ctx.session && spokenText.trim()) {
      const r = await reserveVoice(ctx.session, spokenText.length, `voice-${userMsg.id}`, reply.id);
      if (r.outcome === "reserved") {
        voiceHold = { session: ctx.session, id: r.hold_id! };
        logVoice({ ref, op: "billing", outcome: "reserved", source: r.source, kind: r.kind, credits: r.credits });
      } else if (r.outcome === "in_progress" || r.outcome === "completed") {
        // La misma clave (`voice-<id del mensaje>`) ya está reservada o cobrada: otra petición simultánea con este mismo
        // mensaje genera (o ya entregó) la nota. No se sintetiza otra vez ni se guarda una respuesta escrita que le gane.
        logVoice({ ref, op: "billing", outcome: r.outcome, kind: r.kind, duplicate: true });
        return await concurrentDuplicate();
      } else {
        speak = false;
        voiceNotice = voiceUnavailable(r);
        logVoice({ ref, op: "billing", outcome: r.outcome, kind: r.kind, credits: r.credits, auto: r.auto_enabled });
      }
    }
    // El texto escrito original se conserva: si el audio falla, la pareja responde con él (coherente y completo).
    const writtenText = reply.content;
    if (speak) reply.content = spokenText;

    // El audio: una sola llamada, sin reintentos.
    const [localMemory, synthesized] = await Promise.all([
      localMemoryPromise,
      speak ? synthesizeReply({ ref, text: reply.content, character: ctx.character }) : Promise.resolve(null),
    ]);
    let spoken: SpokenReply | null = synthesized;

    let audioUrl: string | undefined;
    if (spoken?.ok && ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      // El audio se guarda ANTES que el mensaje: una respuesta hablada nunca queda guardada solo como texto.
      const path = messageAudioPath(ctx.session, ctx.character.id, reply.id);
      try {
        await uploadMedia(ctx.session, path, spoken.bytes, spoken.mime);
        audioUrl = `/api/media/${path}`;
      } catch {
        logVoice({ ref, op: "tts", outcome: "storage_failed" });
        spoken = { ok: false, code: "storage" };
      }
    }

    // Se pidió una nota de voz y no se pudo generar: la pareja responde igualmente por escrito (su texto, que nunca se
    // presenta como audio) y la app lo dice con un aviso breve y el código de soporte. Como antes, no se cobra la nota y
    // el mensaje no cuenta en la cuota.
    const voiceFailed = spoken !== null && !spoken.ok;
    const failCode = spoken && !spoken.ok ? spoken.code : null;
    const answers: ChatMessage[] = voiceFailed
      ? [
          // Otro id: el de la respuesta queda anotado en la reserva de voz y significa «nota entregada».
          { ...reply, id: crypto.randomUUID(), content: writtenText },
          {
            id: crypto.randomUUID(),
            role: "assistant",
            kind: "text",
            status: "failed",
            content: voiceFailureNotice(ctx.character.name, isVoiceRejection(failCode) ? "rejected" : "technical"),
            notice: { stage: failCode === "storage" ? "storage" : "generation", ref, layer: "tts", ...(failCode ? { code: failCode } : {}) },
            createdAt: new Date(Date.parse(reply.createdAt) + 1).toISOString(),
          },
        ]
      : [reply];
    if (voiceFailed && chatCounted) {
      await chatRefund(chatCounted).catch(() => {});
      chatCounted = null;
    }
    // Audio no generado o no guardado: no se descuenta la nota de voz (ni cuota de voz ni créditos).
    if (voiceFailed && voiceHold) {
      await release(voiceHold.session, voiceHold.id).catch(() => {});
      voiceHold = null;
    }

    let messages: ChatMessage[] = [userMsg, ...answers];
    if (ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      try {
        messages = await insertMessages(ctx.session, ctx.conversation.id, [{ ...userMsg, mediaPath: await userMediaPath() }, ...answers]);
      } catch (e) {
        // Otra petición simultánea guardó antes este mismo mensaje: la respuesta de esta no se entrega ni se cobra.
        if (e instanceof DuplicateMessageError) return await concurrentDuplicate();
        throw e;
      }
      // Nota entregada (audio y mensaje guardados): se cobra. Si el cobro falla, nunca se libera (0022 lo cobra al caducar).
      const held = voiceHold;
      voiceHold = null;
      if (held) await captureDelivered(held.session, held.id, { messageId: reply.id, ref });
      // Memoria (bloque D1): si hay al menos MEMORY_EVERY mensajes nuevos del usuario desde el cursor y no está en espera
      // tras un fallo, se actualiza después de responder (after → waitUntil), con el tiempo que le queda a la función.
      scheduleMemoryRefresh(
        ctx.session,
        { id: ctx.conversation.id, memoryCursor: ctx.memoryCursor, memoryRetryAt: ctx.memoryRetryAt },
        [...history, answers[0]],
        ref,
        { deadline: startedAt + maxDuration * 1000, timeZone: ctx.timeZone, via: "chat" },
      );
      if (audioUrl) messages = messages.map((m) => (m.id === reply.id ? { ...m, audioUrl } : m));
    }
    if (photo && ctx.mode === "local") messages = [{ ...userMsg, mediaUrl: photo.dataUrl }, ...answers];

    const audioResult =
      spoken?.ok &&
      ({
        messageId: reply.id,
        status: "ok" as const,
        // Modo local: el audio viaja en la respuesta y el navegador lo guarda en IndexedDB.
        ...(audioUrl ? { url: audioUrl } : { mime: spoken.mime, base64: Buffer.from(spoken.bytes).toString("base64") }),
      });
    // Modo local: memoria y cursor nuevos para el navegador (la respuesta se entrega también si la voz falla).
    const memoryOut = localMemory ? { memory: localMemory.memory, memoryCursor: localMemory.cursor } : {};
    const trial = trialAfter ? await trialAfter : undefined;
    return NextResponse.json({ messages, ...memoryOut, ...(audioResult ? { audio: audioResult } : {}), ...(voiceNotice ? { voice: voiceNotice } : {}), ...(trial !== undefined ? { trial } : {}) });
  } catch (e) {
    // La respuesta no se generó: el mensaje no cuenta para la prueba ni para el uso diario, y la nota no se cobra.
    if (chatCounted) await chatRefund(chatCounted).catch(() => {});
    if (voiceHold) await release(voiceHold.session, voiceHold.id).catch(() => {});
    return errorResponse(e);
  }
}

/** Tope de espera a la petición simultánea del mismo mensaje (la ruta tiene 60 s; TTS 25 s + guardado). */
const CONCURRENT_WAIT_MS = 50_000;

/** Respuesta de un mensaje ya guardado: la respuesta hablada se devuelve con su audio (nunca se vuelve a sintetizar). */
async function replayResponse(session: Session, characterId: string, replay: ChatMessage[]) {
  const voiced = replay.some((m) => m.role === "assistant") ? await listMessageAudio(session, characterId) : new Set<string>();
  const messages = replay.map((m) => (voiced.has(m.id) ? { ...m, audioUrl: `/api/media/${messageAudioPath(session, characterId, m.id)}` } : m));
  return NextResponse.json({ messages, replay: true });
}

/** Espera, consultando cada 0,5 s y como mucho hasta `deadline`, a que otra petición guarde la respuesta de este mensaje. */
async function awaitConcurrent(session: Session, conversationId: string, messageId: string, deadline: number) {
  while (Date.now() < deadline) {
    const replay = await replayMessage(session, conversationId, messageId);
    if (replay?.some((m) => m.role === "assistant")) return replay;
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

/** Aviso de la app (no de la pareja) cuando una nota de voz no se puede pagar: la respuesta va escrita. */
type VoiceNotice = { status: "unavailable"; reason: "needs_activation" | "no_credits" | "unavailable"; credits: number; autoEnabled: boolean };
function voiceUnavailable(r: VoiceReservation): VoiceNotice {
  const reason = r.outcome === "confirmation_required" ? "needs_activation" : r.outcome === "insufficient_credits" ? "no_credits" : "unavailable";
  return { status: "unavailable", reason, credits: r.credits, autoEnabled: r.auto_enabled };
}

const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
