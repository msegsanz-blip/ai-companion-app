import { connection, NextResponse } from "next/server";
import { badRequest, errorResponse, readJson, sameOrigin } from "@/lib/server/http";
import { getSession, isSupabaseConfigured, isUuid, listPartners, setActivePartners } from "@/lib/server/store";

/** «Mis parejas»: lista (activas y bloqueadas), límite del plan y máximo por cuenta. */
export async function GET() {
  await connection();
  if (!isSupabaseConfigured()) return NextResponse.json({ mode: "local" });
  try {
    return NextResponse.json({ mode: "supabase", ...(await listPartners(await getSession())) });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Elige qué parejas quedan activas (como máximo, las que permite el plan). Nunca borra ninguna. */
export async function PUT(request: Request) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  if (!sameOrigin(request)) return badRequest("Origen no permitido.", 403);
  const body = await readJson<{ active?: unknown }>(request);
  const ids = Array.isArray(body?.active) ? body.active : null;
  if (!ids || ids.length === 0 || ids.length > 3 || !ids.every(isUuid)) return badRequest("Elige al menos una pareja.");
  try {
    const session = await getSession();
    const outcome = await setActivePartners(session, ids as string[]);
    if (outcome === "too_many") return badRequest("Tu plan no permite tantas parejas activas.", 409, { code: "plan_limit" });
    if (outcome !== "ok") return badRequest("Pareja no encontrada.", 404, { code: "partner_not_found" });
    return NextResponse.json({ ok: true, ...(await listPartners(session)) });
  } catch (e) {
    return errorResponse(e);
  }
}
