import { NextResponse } from "next/server";
import { getSession, isSupabaseConfigured } from "@/lib/server/store";
import { setVoiceAutoCredits } from "@/lib/server/billing";
import { badRequest, errorResponse, readJson } from "@/lib/server/http";

/**
 * «Utilizar mis créditos para notas de voz adicionales»: autorización voluntaria, desactivada por defecto y revocable
 * en cualquier momento, para usar créditos en las notas de voz de la pareja cuando no quedan notas incluidas en el plan.
 * Se guarda en el servidor; con ella activada no se pide confirmación por cada nota. Precio: tarifa `audio` (1 crédito
 * por nota, formato único desde 0025). Si la generación falla, la reserva se libera y no se descuenta nada.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  const body = await readJson<{ enabled?: unknown }>(request);
  if (typeof body?.enabled !== "boolean") return badRequest("Valor no válido.");
  try {
    const session = await getSession();
    const enabled = await setVoiceAutoCredits(session, body.enabled);
    console.info(JSON.stringify({ event: "billing", op: "voice_auto_credits", enabled }));
    return NextResponse.json({ enabled }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
