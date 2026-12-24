import { NextResponse } from "next/server";
import { chatCompletion, transcribeAudio, type ChatMessageInput } from "@/lib/venice/client";
import { VeniceError, veniceModels, voiceLimits, voiceProvider } from "@/lib/venice/config";
import { AgeCheckError, assertImageShowsAdult, moderateContent } from "@/lib/safety/ai-moderation";
import { looksLikeModelRefusal } from "@/lib/safety/refusal";
import { categoryDecline, refusalRetryInstruction, softDecline } from "@/lib/safety/chat-refusal";
import { contextNeedsReview } from "@/lib/safety/context-risk";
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
import { logModeration, moderationContext, recentSafetyBlocks, resolveChatContext, type LocalPayload } from "@/lib/server/context";
import { badRequest, decodeAudioDataUrl, decodeImageDataUrl, errorResponse, readJson } from "@/lib/server/http";
import { recordUsage } from "@/lib/server/usage";
import { audioExt } from "@/lib/venice/models";
import { logVoice, SPOKEN_REPLY_MAX_TOKENS, SPOKEN_REPLY_RULE, synthesizeReply, type SpokenReply } from "@/lib/voice/server";
import { hasSpeechTags, speechMarkup, stripSpeechTags } from "@/lib/voice/speech-tags";
import { supportsSpeechTags, ttsProvider } from "@/lib/voice/catalog";
import { cleanTranscript, deniesVoiceNotes, isVoiceRejection, removeVoiceDenial, toSpokenText, voiceFailureNotice, voiceSafeReply } from "@/lib/voice/text";
import { wantsSpokenReply } from "@/lib/voice/intent";
import { DuplicateMessageError, forBrowser, fulfillLockedMessage, insertMessages, listMessageAudio, messageAudioPath, replayMessage, saveMediaForCharacter, uploadMedia, type Session } from "@/lib/server/store";
import { captureDelivered, offerCreate, release, reserveVoiceExplicit, type VoiceReservation } from "@/lib/server/billing";
import { aiAbort, aiBegin, aiEnd, chatTick, chatTimeStatus, sourceOf, timeExhaustedResponse, usageBegin, usageFinish, usageLimitResponse } from "@/lib/server/quotas";
import { asrCost, sumCosts, tokensCost, ttsCost } from "@/lib/server/costs";
import { audioDurationSeconds } from "@/lib/voice/duration";
import type { TimeStatus } from "@/lib/kascai/quotas";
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
  // Turno en curso (0025): la espera de la IA solo cuenta si la respuesta se entrega, y el turno queda registrado en
  // usage_events con su resultado, tokens y coste estimado.
  let turn: { session: Session; key: string; owner: boolean } | null = null;
  let asrKey: string | null = null;
  const tokens = { in: 0, out: 0 };
  // Reserva de la nota de voz (bloque C): se cobra al entregarla o se libera si no llega.
  let voiceHold: { session: Session; id: string } | null = null;
  let voiceUsage: { session: Session; key: string; source: string | null; credits: number } | null = null;
  let voiceNotice: VoiceNotice | null = null;
  // Nota de voz pedida sin prestación incluida: la respuesta se guarda como audio BLOQUEADO (tarjeta «audio», 0030).
  let voiceOfferFor: string | null = null;
  // El turno no termina en una respuesta entregada (no se entiende, se bloquea, falla…): no consume tiempo.
  const notDelivered = async (outcome: "failed" | "blocked") => {
    const t = turn;
    turn = null;
    // Solo la dueña del turno lo cierra como no entregado: un duplicado simultáneo que pierde la carrera no lo toca.
    if (!t || !t.owner) return;
    await aiAbort(t.session);
    await usageFinish(t.session, t.key, { outcome, source: "none", tokensIn: tokens.in, tokensOut: tokens.out, costUsd: tokensCost(veniceModels.chat, tokens) });
    if (asrKey) await usageFinish(t.session, asrKey, { outcome: "failed" });
  };
  const uncount = async (res: Response) => {
    await notDelivered("blocked");
    return res;
  };
  // Respuesta entregada: cuenta el tiempo efectivo (incluida la espera hasta 15 s) y devuelve el tiempo que queda.
  const delivered = async (extraCost: number | null = null): Promise<TimeStatus | null> => {
    const t = turn;
    turn = null;
    if (!t) return null;
    const tick = await chatTick(t.session, "message");
    if (t.owner) await aiEnd(t.session);
    await usageFinish(t.session, t.key, {
      outcome: "ok",
      source: "none",
      units: tick?.counted ?? 0,
      tokensIn: tokens.in,
      tokensOut: tokens.out,
      costUsd: sumCosts(tokensCost(veniceModels.chat, tokens), extraCost),
    });
    return chatTimeStatus(t.session).catch(() => null);
  };
  try {
    const ctx = await resolveChatContext(body);

    // Reintento tras un corte de red: si este mensaje ya se guardó, se devuelve lo guardado (mensaje y respuesta)
    // sin volver a generar ni a contarlo en la prueba gratuita o en el uso diario.
    if (ctx.mode === "supabase" && ctx.session && ctx.conversation && isUuid(body?.message?.id)) {
      const replay = await replayMessage(ctx.session, ctx.conversation.id, body!.message!.id!);
      if (replay) return await replayResponse(ctx.session, ctx.character.id, replay);
    }

    // Tiempo de conversación (0025): prueba de 30 min, cuota mensual del plan y después horas adicionales. Se comprueba
    // ANTES de cualquier llamada de pago (transcripción, clasificador, control de edad, chat). Sin tiempo, no se genera
    // nada y se ofrece añadir una hora con créditos (nunca se cobra sola). Después, límites de frecuencia y freno de
    // abuso del registro de consumo. Una nota de voz del usuario (hasta 60 s) cuenta como conversación, sin cargo aparte.
    if (ctx.mode === "supabase" && ctx.session) {
      const time = await chatTimeStatus(ctx.session);
      if (time.totalRemaining <= 0) return timeExhaustedResponse(time, ref);
      const key = `turn-${isUuid(body?.message?.id) ? body!.message!.id! : ref}`;
      const begun = await usageBegin(ctx.session, "chat_turn", key, ctx.character.id);
      if (begun === "rate_limited" || begun === "cost_blocked") return usageLimitResponse(begun, ref);
      // «duplicate»: otra petición con este mismo mensaje ya abrió el turno (doble envío simultáneo). Esta no es su dueña:
      // no abre la espera de IA ni lo cierra como fallido. Si es ella la que guarda la respuesta, lo cierra como entregado
      // (la original, al chocar con el duplicado, encuentra el registro ya cerrado y no lo cambia).
      const owner = begun !== "duplicate";
      if (audio && owner) {
        asrKey = `asr-${key.slice(5)}`;
        const asr = await usageBegin(ctx.session, "asr", asrKey, ctx.character.id);
        if (asr === "rate_limited" || asr === "cost_blocked") {
          await usageFinish(ctx.session, key, { outcome: "blocked" });
          return usageLimitResponse(asr, ref);
        }
      }
      turn = { session: ctx.session, key, owner };
      if (owner) await aiBegin(ctx.session);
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
      if (turn && asrKey) {
        const seconds = audioDurationSeconds(audio.bytes, audio.mime);
        await usageFinish(turn.session, asrKey, { outcome: text ? "ok" : "failed", units: seconds === null ? undefined : Math.ceil(seconds), costUsd: seconds === null ? null : asrCost(veniceModels.asr, seconds) });
        asrKey = null;
      }
      if (!text) return uncount(badRequest("No se ha entendido la nota de voz. Prueba a grabarla de nuevo, más cerca del micrófono.", 422));
      if (text.length > MAX_MESSAGE_LENGTH) return uncount(badRequest("La nota de voz es demasiado larga. Prueba con una más breve.", 422));
    }

    // Reglas locales y, si hay una expresión ambigua («nena», «hace 5 años»…) o señales de riesgo en los últimos
    // mensajes, el clasificador con contexto y la edad REAL de la pareja. Fail-closed.
    // Un mensaje bloqueado no se guarda en la conversación: los bloqueos recientes de este usuario (menores, consentimiento)
    // mantienen la vigilancia y llegan al clasificador como contexto.
    const priorBlocks = await recentSafetyBlocks(ctx, ref);
    const riskyContext = priorBlocks.length > 0 || contextNeedsReview(ctx.history);
    const mod = await moderateContent({
      ref,
      stage: "moderation",
      kind: audio ? "voice_note" : "chat_message",
      characterName: ctx.character.name,
      characterAge: ctx.character.age,
      request: text,
      context: moderationContext(ctx.history),
      priorBlocks,
      // Con señales de riesgo recientes (menores, consentimiento), siempre con el clasificador y el contexto.
      alwaysClassify: riskyContext,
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
      // La dueña del turno NO lo cierra todavía: si lo marcara como fallido antes de que la otra petición (la que sí
      // guardó la respuesta) lo cierre como entregado, esa respuesta no contaría tiempo. Primero espera a la otra:
      // si entregó, el turno lo cierra ella (una sola vez); si no llega a tiempo, se cierra como no entregado.
      const t = turn;
      turn = null;
      if (voiceHold) await release(voiceHold.session, voiceHold.id).catch(() => {});
      voiceHold = null;
      const replay = ctx.session && ctx.conversation ? await awaitConcurrent(ctx.session, ctx.conversation.id, userMsg.id, startedAt + CONCURRENT_WAIT_MS) : null;
      if (t?.owner && replay) {
        await aiEnd(t.session);
        if (asrKey) await usageFinish(t.session, asrKey, { outcome: "failed" });
      } else {
        turn = t;
        await notDelivered("failed");
      }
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
      const time = await delivered();
      return NextResponse.json({ messages: saved, media: { kind, request: text }, ...(time ? { time } : {}) });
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
    let raw = await chatCompletion({ messages: modelMessages, usage: tokens, ...(speak ? { maxTokens: SPOKEN_REPLY_MAX_TOKENS } : {}) });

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
        usage: tokens,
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
        usage: tokens,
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
      const retry = await chatCompletion({ messages: [...modelMessages, { role: "system", content: refusalRetryInstruction(ctx.character.name) }], usage: tokens }).catch(() => "");
      const clean = simulatesMediaSend(retry) ? stripSimulatedSends(retry) : retry;
      if (clean.trim() && !looksLikeModelRefusal(clean)) raw = clean;
      else {
        refusal = "replaced";
        raw = softDecline(ref);
      }
    }

    // Notas de voz con xAI o ElevenLabs: el modelo puede marcar la interpretación con etiquetas de expresión. Solo viajan al audio:
    // desde aquí, la moderación, lo guardado, lo mostrado, la respuesta escrita de respaldo y el historial usan el texto
    // sin ellas (mismas palabras). Con Gemini no se toca nada.
    let speechSource: string | null = null;
    if (speak && supportsSpeechTags(ttsProvider) && hasSpeechTags(raw)) {
      speechSource = raw;
      raw = stripSpeechTags(raw);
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
      priorBlocks,
      alwaysClassify: riskyContext || contextNeedsReview([userMsg]),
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
    const spokenText = speak ? toSpokenText(reply.content, voiceLimits.noteMaxChars) : "";
    // El mismo texto con las etiquetas que puso el modelo, solo si la respuesta no se sustituyó (moderación).
    const speech = speak && speechSource && out.allowed && reply.content === raw ? speechMarkup(speechSource, spokenText, ttsProvider).text : spokenText;

    // Memoria en modo local (el navegador la guarda): empieza ya, en paralelo con el audio. Con Supabase se actualiza
    // DESPUÉS de responder (más abajo, con after), sin añadir latencia a la respuesta.
    const localMemoryPromise =
      ctx.mode === "local" ? updateLocalMemory(ctx.memory, [...history, speak ? { ...reply, content: spokenText } : reply], ctx.memoryCursor, ref, ctx.timeZone) : Promise.resolve(null);

    // Bloque C: la nota de voz se reserva ANTES de sintetizarla (cuota de Premium → créditos solo si el usuario los
    // autorizó una vez para voz). Sin derecho, no se llama al TTS: la respuesta queda escrita tal cual y la app muestra
    // su propio aviso (`voice`), nunca un texto de la pareja. La clave sale del mensaje del usuario: un reintento no
    // cobra dos veces.
    if (speak && ctx.mode === "supabase" && ctx.session && spokenText.trim()) {
      const usageKey = `voice-${userMsg.id}`;
      const begun = await usageBegin(ctx.session, "voice", usageKey, ctx.character.id);
      const r: VoiceReservation =
        begun === "rate_limited" || begun === "cost_blocked"
          ? { outcome: "unavailable", hold_id: null, source: null, credits: 0, kind: "audio", auto_enabled: false }
          : await reserveVoiceExplicit(ctx.session, spokenText.length, usageKey, reply.id);
      if (begun === "rate_limited" || begun === "cost_blocked") logVoice({ ref, op: "billing", outcome: begun });
      if (r.outcome === "reserved") {
        voiceHold = { session: ctx.session, id: r.hold_id! };
        voiceUsage = { session: ctx.session, key: usageKey, source: r.source, credits: r.credits };
        logVoice({ ref, op: "billing", outcome: "reserved", source: r.source, kind: r.kind, credits: r.credits });
      } else if (r.outcome === "in_progress" || r.outcome === "completed") {
        // La misma clave (`voice-<id del mensaje>`) ya está reservada o cobrada: otra petición simultánea con este mismo
        // mensaje genera (o ya entregó) la nota. No se sintetiza otra vez ni se guarda una respuesta escrita que le gane.
        logVoice({ ref, op: "billing", outcome: r.outcome, kind: r.kind, duplicate: true });
        return await concurrentDuplicate();
      } else {
        speak = false;
        // Sin notas incluidas (0030): la respuesta pedida en audio no se convierte en una escrita. Se guarda como audio
        // bloqueado con el texto EXACTO que se locutará al desbloquearlo (nunca se genera otra respuesta), sin llamar al
        // TTS ni cobrar nada; el navegador solo ve la tarjeta. Una frase de rechazo de la moderación no se cobra como
        // audio: se entrega escrita, como cualquier rechazo.
        if ((r.outcome === "confirmation_required" || r.outcome === "insufficient_credits") && out.allowed) {
          voiceOfferFor = reply.id;
          reply.content = spokenText;
          reply.status = "locked";
        } else voiceNotice = voiceUnavailable(r);
        if (begun === "ok") await usageFinish(ctx.session, usageKey, { outcome: "blocked", source: "none" });
        logVoice({ ref, op: "billing", outcome: r.outcome, kind: r.kind, credits: r.credits, auto: r.auto_enabled });
      }
    }
    // El texto escrito original se conserva: si el audio falla, la pareja responde con él (coherente y completo).
    const writtenText = reply.content;
    if (speak) reply.content = spokenText;

    // El audio: una sola llamada, sin reintentos.
    const [localMemory, synthesized] = await Promise.all([
      localMemoryPromise,
      speak ? synthesizeReply({ ref, text: reply.content, speech, character: ctx.character }) : Promise.resolve(null),
    ]);
    let spoken: SpokenReply | null = synthesized;

    let audioUrl: string | undefined;
    if (spoken?.ok && ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      // El audio se guarda ANTES que el mensaje: una respuesta hablada nunca queda guardada solo como texto.
      const path = messageAudioPath(ctx.session, ctx.character.id, reply.id, audioExt(spoken.mime));
      try {
        await uploadMedia(ctx.session, path, spoken.bytes, spoken.mime);
        audioUrl = `/api/media/${path}`;
      } catch {
        logVoice({ ref, op: "tts", outcome: "storage_failed" });
        spoken = { ok: false, code: "storage", chars: spoken.chars };
      }
    }

    // Se pidió una nota de voz y no se pudo generar: la pareja responde igualmente por escrito (su texto, que nunca se
    // presenta como audio) y la app lo dice con un aviso breve y el código de soporte. Como antes, no se cobra la nota y
    // el mensaje no cuenta en la cuota.
    // Si el audio se rehízo más corto (pasaba de 20 s), lo guardado y mostrado es exactamente lo que dice.
    if (spoken?.ok) reply.content = spoken.text;
    const voiceFailed = spoken !== null && !spoken.ok;
    const failCode = spoken && !spoken.ok ? spoken.code : null;
    const failReason = spoken && !spoken.ok ? spoken.reason : undefined;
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
            notice: { stage: failCode === "storage" ? "storage" : "generation", ref, layer: "tts", ...(failCode ? { code: failCode } : {}), ...(failReason ? { reason: failReason } : {}) },
            createdAt: new Date(Date.parse(reply.createdAt) + 1).toISOString(),
          },
        ]
      : [reply];
    // Audio no generado o no guardado: no se descuenta la nota de voz (ni cuota de voz ni créditos). La respuesta escrita
    // sí se entrega, así que el turno cuenta como conversación.
    if (voiceFailed && voiceHold) {
      await release(voiceHold.session, voiceHold.id).catch(() => {});
      voiceHold = null;
    }
    const voiceCost = spoken ? ttsCost(veniceModels.tts, spoken.chars) : null;
    if (voiceFailed && voiceUsage) {
      await usageFinish(voiceUsage.session, voiceUsage.key, { outcome: "refunded", source: "none", costUsd: voiceCost });
      voiceUsage = null;
    }

    let messages: ChatMessage[] = [userMsg, ...answers];
    if (ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      try {
        // Audio bloqueado de xAI: la fila guarda también sus etiquetas de expresión (solo servidor) para locutarlo igual
        // al desbloquearlo. Lo que vuelve y lo que se muestra es el texto sin ellas.
        const stored = answers.map((m) => (m.id === voiceOfferFor && speech !== spokenText && stripSpeechTags(speech) === m.content ? { ...m, storedContent: speech } : m));
        messages = await insertMessages(ctx.session, ctx.conversation.id, [{ ...userMsg, mediaPath: await userMediaPath() }, ...stored]);
      } catch (e) {
        // Otra petición simultánea guardó antes este mismo mensaje: la respuesta de esta no se entrega ni se cobra.
        if (e instanceof DuplicateMessageError) return await concurrentDuplicate();
        throw e;
      }
      // Nota entregada (audio y mensaje guardados): se cobra. Si el cobro falla, nunca se libera (0022 lo cobra al caducar).
      const held = voiceHold;
      voiceHold = null;
      if (held) await captureDelivered(held.session, held.id, { messageId: reply.id, ref });
      if (held && voiceUsage) {
        await usageFinish(held.session, voiceUsage.key, { outcome: "ok", source: sourceOf(voiceUsage.source), credits: voiceUsage.credits, costUsd: voiceCost, holdId: held.id });
        voiceUsage = null;
      }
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
      if (voiceOfferFor) {
        const offerId = await offerCreate(ctx.session, ctx.character.id, voiceOfferFor, "audio", "").catch(() => null);
        if (offerId) messages = messages.map((m) => (m.id === voiceOfferFor ? { ...m, offer: { id: offerId, kind: "audio" as const, status: "open" as const } } : m));
        else {
          // Sin tarjeta (fallo de la base de datos) el audio no podría desbloquearse nunca: se muestra la respuesta.
          const shown = await fulfillLockedMessage(ctx.session, voiceOfferFor, { status: "ready", content: reply.content }).catch(() => null);
          messages = messages.map((m) => (m.id === voiceOfferFor ? (shown ?? { ...m, status: "ready" as const }) : m));
          logVoice({ ref, op: "offer", outcome: "create_failed" });
        }
      }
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
    const time = await delivered();
    return NextResponse.json({ messages: forBrowser(messages), ...memoryOut, ...(audioResult ? { audio: audioResult } : {}), ...(voiceNotice ? { voice: voiceNotice } : {}), ...(time ? { time } : {}) });
  } catch (e) {
    // La respuesta no se generó: el turno no consume tiempo y la nota no se cobra.
    await notDelivered("failed");
    if (voiceHold) await release(voiceHold.session, voiceHold.id).catch(() => {});
    if (voiceUsage) await usageFinish(voiceUsage.session, voiceUsage.key, { outcome: "failed", source: "none" });
    return errorResponse(e);
  }
}

/** Tope de espera a la petición simultánea del mismo mensaje (la ruta tiene 60 s; TTS 25 s + guardado). */
const CONCURRENT_WAIT_MS = 50_000;

/** Respuesta de un mensaje ya guardado: la respuesta hablada se devuelve con su audio (nunca se vuelve a sintetizar). */
async function replayResponse(session: Session, characterId: string, replay: ChatMessage[]) {
  const voiced = replay.some((m) => m.role === "assistant") ? await listMessageAudio(session, characterId) : new Map<string, "mp3" | "wav">();
  const messages = replay.map((m) => {
    const ext = voiced.get(m.id);
    return ext ? { ...m, audioUrl: `/api/media/${messageAudioPath(session, characterId, m.id, ext)}` } : m;
  });
  return NextResponse.json({ messages: forBrowser(messages), replay: true });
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
