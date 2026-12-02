import { NextResponse } from "next/server";
import { synthesizeSpeech } from "@/lib/venice/client";
import { VeniceError, veniceModels, voiceLimits, voiceProvider } from "@/lib/venice/config";
import { moderateText } from "@/lib/safety/moderation";
import { resolveChatContext, type LocalPayload } from "@/lib/server/context";
import { badRequest, errorResponse, readJson } from "@/lib/server/http";
import { getMessage, listMessageAudio, messageAudioPath, uploadMedia } from "@/lib/server/store";
import { assertWithinLimit, recordUsage } from "@/lib/server/usage";
import { logVoice, partnerVoice } from "@/lib/voice/server";
import type { ChatMessage } from "@/lib/types";

export const maxDuration = 60;

/** Precio de Gemini TTS en Venice: 187,50 $ por millón de caracteres (solo para el registro de uso). */
const TTS_USD_PER_CHAR = 187.5 / 1e6;
const REJECTED = "No se ha podido generar el audio de este mensaje.";

/**
 * Convierte en voz una respuesta de la pareja, solo cuando el usuario lo pide.
 * - Usa siempre la voz asignada a la pareja y el texto exacto del mensaje (sin reformular).
 * - Un audio ya generado no se vuelve a pagar: en Supabase vive en una ruta fija de Storage;
 *   en modo local, el navegador lo guarda en IndexedDB y no vuelve a pedirlo.
 * - Si Venice o Gemini lo rechazan, el texto se conserva y se devuelve un aviso. Sin reintentos
 *   automáticos ni cambio de proveedor.
 */
export async function POST(request: Request) {
  if (!voiceProvider) return badRequest("Las notas de voz no están activadas.", 404);
  const body = await readJson<LocalPayload & { messageId?: string }>(request);
  const messageId = typeof body?.messageId === "string" ? body.messageId : "";
  if (!messageId) return badRequest("Falta el mensaje.");

  const ref = crypto.randomUUID().slice(0, 8);
  const started = Date.now();
  try {
    const ctx = await resolveChatContext(body);
    const supabase = ctx.mode === "supabase" && ctx.session && ctx.conversation ? { session: ctx.session, conversation: ctx.conversation } : null;

    let message: ChatMessage | null | undefined;
    if (supabase) {
      // Ya generado: se devuelve sin coste.
      if ((await listMessageAudio(supabase.session, ctx.character.id)).has(messageId)) {
        logVoice({ ref, op: "tts", outcome: "reused" });
        return NextResponse.json({ audioUrl: `/api/media/${messageAudioPath(supabase.session, ctx.character.id, messageId)}` });
      }
      message = await getMessage(supabase.session, supabase.conversation.id, messageId);
    } else {
      message = ctx.history.find((m) => m.id === messageId);
    }

    if (!message || message.role !== "assistant" || message.status === "failed" || message.status === "pending" || !message.content.trim()) {
      return badRequest("Este mensaje no se puede convertir en audio.", 404);
    }
    const text = message.content.trim();
    if (text.length > voiceLimits.ttsMaxChars) {
      logVoice({ ref, op: "tts", outcome: "too_long", chars: text.length });
      return badRequest("Este mensaje es demasiado largo para convertirlo en audio.", 413, { code: "too_long" });
    }
    // Mismas reglas locales que el resto del chat (menores, consentimiento…). Sin coste.
    if (!moderateText(text).allowed) {
      logVoice({ ref, op: "tts", outcome: "blocked_local", chars: text.length });
      return badRequest(REJECTED, 422, { code: "tts_rejected" });
    }

    await assertWithinLimit("voice_tts");
    const voice = partnerVoice(ctx.character);
    let audio: { bytes: Uint8Array; mime: string };
    try {
      audio = await synthesizeSpeech({ text, voice: voice.gemini });
    } catch (e) {
      const code = e instanceof VeniceError ? e.code : "internal";
      logVoice({ ref, op: "tts", outcome: code === "content_policy" ? "rejected" : "failed", code, model: veniceModels.tts, voice: voice.profile.id, chars: text.length, ms: Date.now() - started });
      if (code === "content_policy") return badRequest(REJECTED, 422, { code: "tts_rejected" });
      throw e;
    }
    logVoice({ ref, op: "tts", outcome: "ok", model: veniceModels.tts, voice: voice.profile.id, chars: text.length, bytes: audio.bytes.length, ms: Date.now() - started });
    recordUsage({ ref, feature: "voice_tts", units: text.length, unit: "chars", estUsd: +(text.length * TTS_USD_PER_CHAR).toFixed(5) });

    if (supabase) {
      const path = messageAudioPath(supabase.session, ctx.character.id, messageId);
      await uploadMedia(supabase.session, path, audio.bytes, audio.mime);
      return NextResponse.json({ audioUrl: `/api/media/${path}` });
    }
    // Modo local: el audio va directamente al navegador, que lo guarda en IndexedDB.
    return new NextResponse(Buffer.from(audio.bytes), { headers: { "Content-Type": audio.mime, "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
