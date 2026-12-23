import "server-only";
import { NextResponse } from "next/server";
import { moderateText } from "@/lib/safety/moderation";
import type { ChatContext } from "@/lib/server/context";
import { availableCredits, offerBegin, offerCreate, paymentMessage, type ContentKind, type OfferStart } from "@/lib/server/billing";
import { getMessage, insertMessages, type Session } from "@/lib/server/store";
import { MediaStageError } from "@/lib/server/media-failure";
import type { ChatMessage, OfferKind } from "@/lib/types";

/** Identificador de tarjeta válido (uuid); cualquier otro valor se ignora. */
export const offerIdFrom = (v: unknown): string | null =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v : null;

/**
 * Tarjeta bloqueada (0030) de una foto o un vídeo sin prestación incluida: se guarda en el historial SIN generar nada
 * (ninguna llamada a Venice, ningún gasto). La petición pasa antes por las reglas locales (gratuitas); al desbloquear,
 * la moderación completa se aplica igual que siempre, y si para la escena no se cobra nada.
 */
export async function lockedCard(
  ctx: ChatContext & { session: Session; conversation: NonNullable<ChatContext["conversation"]> },
  kind: Exclude<OfferKind, "audio">,
  request: string,
  userMsg: ChatMessage | null,
): Promise<ChatMessage[]> {
  const mod = moderateText(request, { media: true });
  if (!mod.allowed) throw new MediaStageError("moderation", mod.reason, 422, mod.category, mod.layer, mod.rule);
  const now = Date.now();
  const card: ChatMessage = {
    id: crypto.randomUUID(),
    role: "assistant",
    kind: kind === "photo" ? "image" : "video",
    content: "",
    status: "locked",
    createdAt: new Date(now + 1).toISOString(),
  };
  const saved = await insertMessages(ctx.session, ctx.conversation.id, [...(userMsg ? [{ ...userMsg, createdAt: new Date(now).toISOString() }] : []), card]);
  const id = await offerCreate(ctx.session, ctx.character.id, card.id, kind, request);
  return saved.map((m) => (m.id === card.id ? { ...m, offer: { id, kind, status: "open" as const } } : m));
}

/**
 * Resultado de pulsar «Desbloquear» / «Recibir» en una tarjeta: solo `reserved` sigue a la generación. El resto se
 * responde aquí: entregada (se devuelve el mensaje), en curso (otra pulsación u otro dispositivo), sin saldo (402 con
 * el coste exacto y el saldo del servidor) o inexistente.
 */
export async function offerStartResponse(
  session: Session,
  conversationId: string,
  o: OfferStart,
  expected: ContentKind,
  what: string,
  ref: string,
): Promise<NextResponse | null> {
  if (o.outcome === "not_found" || (o.kind && o.kind !== expected)) {
    return NextResponse.json({ error: "Este contenido ya no está disponible.", code: "offer_not_found", ref }, { status: 404 });
  }
  if (o.outcome === "completed") {
    const m = o.message_id ? await getMessage(session, conversationId, o.message_id) : null;
    if (m) return NextResponse.json({ messages: [m], replay: true, ref });
    return NextResponse.json({ error: "Ya se ha entregado.", code: "already_completed", ref }, { status: 409 });
  }
  if (o.outcome === "in_progress") {
    return NextResponse.json({ error: `Ya se está preparando ${what}.`, code: "in_progress", ref }, { status: 409 });
  }
  if (o.outcome === "reserved") return null;
  return NextResponse.json(
    {
      error: paymentMessage({ outcome: o.outcome, credits: o.credits }, what),
      code: o.outcome === "confirmation_required" ? "confirm_credits" : "payment_required",
      reason: o.outcome,
      credits: o.credits,
      balance: await availableCredits(session),
      ref,
    },
    { status: 402 },
  );
}

export { offerBegin };
