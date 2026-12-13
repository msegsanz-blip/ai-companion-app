import { NextResponse } from "next/server";
import { assertPartnerActive, getSession, isSupabaseConfigured } from "@/lib/server/store";
import { availableCredits, creditsConfirmed, paymentMessage, unlock } from "@/lib/server/billing";
import { badRequest, errorResponse, readJson } from "@/lib/server/http";

/**
 * Desbloquear una foto difuminada: prestación del plan o créditos (con confirmación previa del coste).
 * Se entrega exactamente la imagen generada originalmente; nunca se vuelve a generar. Desbloquear dos veces no cobra dos veces.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  const body = await readJson<{ mediaItemId?: string; confirm?: boolean; expectedCredits?: number }>(request);
  const id = body?.mediaItemId ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return badRequest("Foto no válida.");
  try {
    const session = await getSession();
    // Una pareja bloqueada no genera costes: su contenido no se desbloquea hasta que vuelva a estar activa.
    const { data: item } = await session.supabase.from("media_items").select("character_id").eq("id", id).maybeSingle();
    if (!item) return badRequest("Foto no encontrada.", 404);
    if (item.character_id) await assertPartnerActive(session, item.character_id);
    const r = await unlock(session, id, await creditsConfirmed(session, "photo", body?.confirm, body?.expectedCredits));
    console.info(JSON.stringify({ event: "billing", op: "unlock", outcome: r.outcome, credits: r.credits }));
    if (r.outcome === "unlocked" || r.outcome === "already_unlocked") {
      return NextResponse.json({ ok: true, url: `/api/media/item/${id}?v=${Date.now()}`, charged: r.outcome === "unlocked" ? r.credits : 0 });
    }
    if (r.outcome === "not_found") return badRequest("Foto no encontrada.", 404);
    return NextResponse.json(
      { error: paymentMessage({ outcome: r.outcome as "confirmation_required", credits: r.credits }, "desbloquear esta foto"), code: r.outcome, credits: r.credits, balance: await availableCredits(session) },
      { status: 402 },
    );
  } catch (e) {
    return errorResponse(e);
  }
}
