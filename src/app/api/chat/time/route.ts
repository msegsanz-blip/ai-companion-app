import { NextResponse } from "next/server";
import { getSession, isSupabaseConfigured } from "@/lib/server/store";
import { badRequest, errorResponse, readJson, sameOrigin } from "@/lib/server/http";
import { chatTick, chatTimeStatus } from "@/lib/server/quotas";

/**
 * Medidor de tiempo de conversación (0025). El chat abierto, visible y con el usuario activo en el último minuto envía
 * un latido cada 15 s; el servidor solo cuenta huecos cortos desde el evento anterior (pausas, segundo plano y esperas
 * largas no cuentan) y lleva UNA marca por usuario: varias pestañas o dispositivos a la vez no cuentan doble.
 * El navegador nunca indica cuánto tiempo sumar: solo «sigo aquí».
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  if (!sameOrigin(request)) return badRequest("Origen no permitido.", 403);
  const body = await readJson<{ event?: unknown }>(request);
  if (body?.event !== "heartbeat") return badRequest("Evento no válido.");
  try {
    const session = await getSession();
    const tick = await chatTick(session, "heartbeat");
    const time = await chatTimeStatus(session);
    return NextResponse.json({ outcome: tick?.outcome ?? "idle", time }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
