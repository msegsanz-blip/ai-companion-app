import { NextResponse } from "next/server";
import { veniceModels, voiceLimits, voiceProvider } from "@/lib/venice/config";
import { audioExt } from "@/lib/venice/models";
import { logVoice, synthesizeReply } from "@/lib/voice/server";
import { toSpokenText } from "@/lib/voice/text";
import { resolveChatContext } from "@/lib/server/context";
import { errorResponse, readJson } from "@/lib/server/http";
import { bindMessage, captureDelivered, creditsConfirmed, offerSettle, release } from "@/lib/server/billing";
import { offerBegin, offerIdFrom, offerStartResponse } from "@/lib/server/offers";
import { getMessage, messageAudioPath, uploadMedia } from "@/lib/server/store";
import { sourceOf, usageBegin, usageFinish, usageLimitResponse } from "@/lib/server/quotas";
import { ttsCost } from "@/lib/server/costs";

export const maxDuration = 60;

/**
 * «Escuchar en voz» (rediseño 0030): la nota de voz de un mensaje que la pareja ya escribió porque no quedaban notas
 * incluidas. Solo se genera al pulsarlo: primero la cuota del plan (p. ej. tras cambiar de plan) y, si no, los créditos
 * del coste exacto que mostraba el botón (la pulsación es la confirmación). Una reserva por intento; si el audio falla,
 * se libera y el botón vuelve a estar disponible. El audio es el del mismo mensaje (mismo texto, mismo id).
 */
export async function POST(request: Request) {
  const body = await readJson<{ partnerId?: string; offerId?: string; expectedCredits?: number }>(request);
  const offerId = offerIdFrom(body?.offerId);
  const ref = crypto.randomUUID().slice(0, 8);
  if (!offerId) return NextResponse.json({ error: "Este contenido ya no está disponible.", code: "offer_not_found", ref }, { status: 404 });
  let hold: string | null = null;
  let usageKey: string | null = null;
  let delivered = false;
  let session: Awaited<ReturnType<typeof resolveChatContext>>["session"] | undefined;
  try {
    const ctx = await resolveChatContext(body ?? {});
    session = ctx.session;
    if (ctx.mode !== "supabase" || !ctx.session || !ctx.conversation || !voiceProvider) {
      return NextResponse.json({ error: "Las notas de voz no están disponibles ahora.", code: "unavailable", ref }, { status: 503 });
    }
    const s = ctx.session;
    const o = await offerBegin(s, offerId, await creditsConfirmed(s, "audio", true, body?.expectedCredits));
    const early = await offerStartResponse(s, ctx.conversation.id, o, "audio", "esta nota de voz", ref);
    if (early) {
      logVoice({ ref, op: "listen", outcome: o.outcome, credits: o.credits });
      return early;
    }
    hold = o.hold_id;
    const message = await getMessage(s, ctx.conversation.id, o.message_id!);
    const text = message?.role === "assistant" ? toSpokenText(message.content, voiceLimits.noteMaxChars) : "";
    if (!message || !text.trim()) throw Object.assign(new Error("not_found"), { status: 404 });
    const key = `voice-${o.idempotency_key}`;
    const begun = await usageBegin(s, "voice", key, ctx.character.id);
    if (begun === "rate_limited" || begun === "cost_blocked") {
      await release(s, hold!).catch(() => {});
      hold = null;
      await offerSettle(s, offerId, false).catch(() => {});
      return usageLimitResponse(begun, ref);
    }
    if (begun === "ok") usageKey = key;

    const spoken = await synthesizeReply({ ref, text, character: ctx.character });
    const cost = ttsCost(veniceModels.tts, spoken.chars);
    if (!spoken.ok) {
      logVoice({ ref, op: "listen", outcome: "tts_failed", code: spoken.code });
      throw Object.assign(new Error("tts"), { status: 503, costUsd: cost });
    }
    const path = messageAudioPath(s, ctx.character.id, message.id, audioExt(spoken.mime));
    await uploadMedia(s, path, spoken.bytes, spoken.mime);
    delivered = true;
    await bindMessage(s, hold!, message.id).catch(() => {});
    await captureDelivered(s, hold!, { messageId: message.id, ref });
    await offerSettle(s, offerId, true).catch(() => {});
    if (usageKey) await usageFinish(s, usageKey, { outcome: "ok", source: sourceOf(o.source), credits: o.credits, costUsd: cost, holdId: hold });
    logVoice({ ref, op: "listen", outcome: "delivered", source: o.source, credits: o.credits });
    return NextResponse.json({ audio: { messageId: message.id, status: "ok", url: `/api/media/${path}` }, ref });
  } catch (e) {
    // Nada entregado: sin cargo y el botón vuelve a estar disponible.
    if (session && hold && !delivered) await release(session, hold).catch(() => {});
    if (session && !delivered) await offerSettle(session, offerId, false).catch(() => {});
    if (session && usageKey) await usageFinish(session, usageKey, { outcome: delivered ? "ok" : "failed", source: "none", costUsd: (e as { costUsd?: number }).costUsd ?? null });
    const status = (e as { status?: number }).status;
    if (status === 404) return NextResponse.json({ error: "Este mensaje ya no está disponible.", code: "offer_not_found", ref }, { status: 404 });
    if (status === 503) return NextResponse.json({ error: "No se ha podido generar la nota de voz. No se ha cobrado nada; inténtalo de nuevo.", code: "voice_failed", ref }, { status: 503 });
    return errorResponse(e);
  }
}
