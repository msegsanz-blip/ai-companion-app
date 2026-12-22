import { NextResponse } from "next/server";
import { getSession, isSupabaseConfigured } from "@/lib/server/store";
import { setAutoCredits } from "@/lib/server/billing";
import { badRequest, errorResponse, readJson } from "@/lib/server/http";

/**
 * «Usar mis créditos automáticamente» (0029): autorización expresa, desactivada por defecto y revocable en cualquier
 * momento. Cuando se agota lo incluido en el plan, fotos, vídeos y notas de voz usan créditos sin confirmar cada uso.
 * No se aplica a horas de conversación, a desbloqueos ni a otros consumos. Se guarda en el servidor (entre sesiones y
 * dispositivos) y la comprueba la base de datos en cada reserva.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  const body = await readJson<{ enabled?: unknown }>(request);
  if (typeof body?.enabled !== "boolean") return badRequest("Valor no válido.");
  try {
    const session = await getSession();
    const r = await setAutoCredits(session, body.enabled);
    console.info(JSON.stringify({ event: "billing", op: "auto_credits", enabled: r.enabled }));
    return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
