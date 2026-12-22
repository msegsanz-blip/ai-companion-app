import { NextResponse } from "next/server";
import { getSession, isSupabaseConfigured } from "@/lib/server/store";
import { setVoiceAutoCredits } from "@/lib/server/billing";
import { badRequest, errorResponse, readJson } from "@/lib/server/http";

/**
 * Autorización anterior SOLO para notas de voz (0022). Desde 0029 se concede con «Usar mis créditos automáticamente»
 * (/api/account/auto-credits); aquí solo se puede RETIRAR, para quien la tenía activada y no ha autorizado el uso
 * general. Nunca amplía permisos.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  const body = await readJson<{ enabled?: unknown }>(request);
  if (typeof body?.enabled !== "boolean") return badRequest("Valor no válido.");
  if (body.enabled) return badRequest("Para usar tus créditos automáticamente, actívalo en «Planes y créditos».", 400, { code: "use_auto_credits" });
  try {
    const session = await getSession();
    const enabled = await setVoiceAutoCredits(session, body.enabled);
    console.info(JSON.stringify({ event: "billing", op: "voice_auto_credits", enabled }));
    return NextResponse.json({ enabled }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
