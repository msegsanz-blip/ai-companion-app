import { NextResponse } from "next/server";
import { chatCompletion, transcribeAudio, type ChatMessageInput } from "@/lib/venice/client";
import { VeniceError, veniceModels, voiceProvider } from "@/lib/venice/config";
import { AgeCheckError, assertImageShowsAdult, moderateContent } from "@/lib/safety/ai-moderation";
import { looksLikeModelRefusal } from "@/lib/safety/refusal";
import { categoryDecline, refusalRetryInstruction, softDecline } from "@/lib/safety/chat-refusal";
import {
  buildSystemPrompt,
  MEMORY_EVERY,
  MEMORY_MAX,
  MEMORY_SCHEMA,
  memoryExtractionMessages,
  toVeniceMessages,
} from "@/lib/persona";
import { MAX_MESSAGE_LENGTH, scanText } from "@/lib/safety/moderation";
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
import { assertWithinLimit, recordUsage } from "@/lib/server/usage";
import { logVoice, SPOKEN_REPLY_FAILED, SPOKEN_REPLY_RULE, synthesizeReply, type SpokenReply } from "@/lib/voice/server";
import { wantsSpokenReply } from "@/lib/voice/intent";
import { insertMessages, messageAudioPath, replayMessage, saveMediaForCharacter, saveMemory, uploadMedia, type Session } from "@/lib/server/store";
import { chatMessage, chatRefund } from "@/lib/server/billing";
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
  let chatCounted: Session | null = null;
  try {
    const ctx = await resolveChatContext(body);

    // Reintento tras un corte de red: si este mensaje ya se guardó, se devuelve lo guardado (mensaje y respuesta)
    // sin volver a generar ni a contarlo en la prueba gratuita o en el uso diario.
    if (ctx.mode === "supabase" && ctx.session && ctx.conversation && isUuid(body?.message?.id)) {
      const replay = await replayMessage(ctx.session, ctx.conversation.id, body!.message!.id!);
      if (replay) return NextResponse.json({ messages: replay, replay: true });
    }

    if (audio) {
      await assertWithinLimit("voice_asr");
      const started = Date.now();
      try {
        text = await transcribeAudio(audio);
      } catch (e) {
        logVoice({ ref, op: "asr", outcome: "failed", code: e instanceof VeniceError ? e.code : "internal", bytes: audio.bytes.length, ms: Date.now() - started });
        throw e;
      }
      logVoice({ ref, op: "asr", outcome: text ? "ok" : "empty", bytes: audio.bytes.length, chars: text.length, ms: Date.now() - started });
      recordUsage({ ref, feature: "voice_asr", units: audio.bytes.length, unit: "bytes" });
      if (!text) return badRequest("No se ha entendido la nota de voz. Prueba a grabarla de nuevo, más cerca del micrófono.", 422);
      if (text.length > MAX_MESSAGE_LENGTH) return badRequest("La nota de voz es demasiado larga. Prueba con una más breve.", 422);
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
      return badRequest(mod.reason, 422, { category: mod.category, layer: mod.layer, rule: mod.rule, ref });
    }

    // Foto del usuario: el mismo control de edad que las imágenes generadas. Si la persona
    // podría ser menor, la foto no se envía ni se guarda. Nunca se usa como referencia para generar.
    if (photo) {
      try {
        await assertImageShowsAdult(photo.base64, photo.mime, { source: "user_photo" });
      } catch (e) {
        if (e instanceof AgeCheckError && e.outcome === "unverifiable") {
          return badRequest("No se puede enviar esta foto: no se ha podido comprobar con claridad que la persona sea adulta. Prueba con otra más nítida.", 422, { category: "minors" });
        }
        if (e instanceof VeniceError && e.code === "content_policy") {
          await logModeration(ctx, "minors", "chat", "user photo rejected by age check");
          return badRequest("No se puede enviar esta foto: la persona podría parecer menor de edad.", 422, { category: "minors" });
        }
        throw e;
      }
    }

    // Cuentas: prueba gratuita (mensajes) o uso razonable con plan. Se cuenta antes de generar y se devuelve si falla.
    if (ctx.mode === "supabase" && ctx.session) {
      const usage = await chatMessage(ctx.session);
      if (usage?.outcome === "trial_limit") {
        return NextResponse.json(
          { error: `Has usado los ${usage.max_allowed} mensajes de la prueba gratuita. Para seguir conversando, mira los planes.`, code: "payment_required", reason: "trial_limit", ref },
          { status: 402 },
        );
      }
      if (usage?.outcome === "fair_use_limit") {
        return NextResponse.json({ error: "Has alcanzado el límite de uso razonable de hoy. Podrás seguir mañana.", code: "fair_use_limit", ref }, { status: 429 });
      }
      chatCounted = ctx.session;
    }

    // Respuesta hablada (decisión solo del servidor): a una nota de voz se responde con voz, y a un
    // mensaje escrito solo si pide expresamente un audio. El resto de mensajes, solo texto.
    const speak = voiceProvider !== null && (audio !== null || wantsSpokenReply(text));

    const now = Date.now();
    const userMsg: ChatMessage = {
      id: isUuid(body?.message?.id) ? body!.message!.id! : crypto.randomUUID(),
      role: "user",
      kind: photo ? "image" : audio ? "audio" : "text",
      content: text,
      createdAt: new Date(now).toISOString(),
    };
    const history = [...ctx.history, userMsg];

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

    const system = buildSystemPrompt(ctx.character, ctx.memory, history);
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
    let raw = await chatCompletion({ messages: modelMessages });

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

    // Memoria a largo plazo: se actualiza cada MEMORY_EVERY mensajes del usuario.
    let memory: string[] | undefined;
    const userCount = history.filter((m) => m.role === "user").length;
    if (userCount % MEMORY_EVERY === 0) {
      memory = await updateMemory(ctx.memory, [...history, reply]);
    }

    // Audio de la respuesta: una sola llamada, con el texto exacto que se muestra. Si se rechaza,
    // queda la respuesta escrita y un aviso discreto (sin reintentos ni otro proveedor).
    let spoken: SpokenReply | null = null;
    if (speak) {
      spoken = out.allowed
        ? await synthesizeReply({ ref, text: reply.content, character: ctx.character })
        : { ok: false, reason: SPOKEN_REPLY_FAILED, code: "blocked_local" };
    }

    let messages: ChatMessage[] = [userMsg, reply];
    let audioUrl: string | undefined;
    if (ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      messages = await insertMessages(ctx.session, ctx.conversation.id, [{ ...userMsg, mediaPath: await userMediaPath() }, reply]);
      if (memory) await saveMemory(ctx.session, ctx.conversation.id, memory);
      if (spoken?.ok) {
        const path = messageAudioPath(ctx.session, ctx.character.id, reply.id);
        try {
          await uploadMedia(ctx.session, path, spoken.bytes, spoken.mime);
          audioUrl = `/api/media/${path}`;
          messages = messages.map((m) => (m.id === reply.id ? { ...m, audioUrl } : m));
        } catch {
          logVoice({ ref, op: "tts", outcome: "storage_failed" });
          spoken = { ok: false, reason: SPOKEN_REPLY_FAILED, code: "storage" };
        }
      }
    }
    if (photo && ctx.mode === "local") messages = [{ ...userMsg, mediaUrl: photo.dataUrl }, reply];

    const audioResult = spoken && {
      messageId: reply.id,
      ...(spoken.ok
        ? // Modo local: el audio viaja en la respuesta y el navegador lo guarda en IndexedDB.
          { status: "ok" as const, url: audioUrl, ...(audioUrl ? {} : { mime: spoken.mime, base64: Buffer.from(spoken.bytes).toString("base64") }) }
        : { status: "failed" as const, reason: spoken.reason }),
    };
    return NextResponse.json({ messages, memory, ...(audioResult ? { audio: audioResult } : {}) });
  } catch (e) {
    // La respuesta no se generó: el mensaje no cuenta para la prueba ni para el uso diario.
    if (chatCounted) await chatRefund(chatCounted).catch(() => {});
    return errorResponse(e);
  }
}

async function updateMemory(existing: string[], history: ChatMessage[]): Promise<string[] | undefined> {
  try {
    const raw = await chatCompletion({
      model: veniceModels.moderation,
      temperature: 0.2,
      maxTokens: 600,
      responseFormat: MEMORY_SCHEMA,
      messages: memoryExtractionMessages(existing, history),
    });
    const facts = (JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as { facts: unknown }).facts;
    if (!Array.isArray(facts)) return undefined;
    return facts
      // Memoria: solo datos sin ninguna coincidencia (ni ambigua): sin coste y conservador.
      .filter((f): f is string => typeof f === "string" && f.trim().length > 0 && scanText(f).verdict === "allow")
      .map((f) => f.trim().slice(0, 200))
      .slice(0, MEMORY_MAX);
  } catch {
    // La memoria es secundaria: si falla, la conversación sigue y se reintenta más adelante.
    return undefined;
  }
}

const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
