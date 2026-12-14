import { connection, NextResponse } from "next/server";
import { badRequest, errorResponse, readJson, sameOrigin } from "@/lib/server/http";
import { getSession, isSupabaseConfigured, isUuid, listPartners, setActivePartners } from "@/lib/server/store";
import { openRetention } from "@/lib/server/retention";

/**
 * «Mis parejas»: lista (activas y conservadas), límite del plan y máximo por cuenta; parejas retiradas en una bajada
 * (recuperables hasta su fecha de eliminación) y la retirada programada, si la hay (F4).
 */
export async function GET() {
  await connection();
  if (!isSupabaseConfigured()) return NextResponse.json({ mode: "local" });
  try {
    const session = await getSession();
    const [state, retention] = await Promise.all([listPartners(session), openRetention(session.db, session.userId)]);
    return NextResponse.json({
      mode: "supabase",
      ...state,
      scheduledRetention: retention?.status === "confirmed" ? { targetPlan: retention.targetPlan, keepIds: retention.keepIds } : null,
    });
  } catch (e) {
    return errorResponse(e);
  }
}

/**
 * Elige con qué parejas sigue interactuando (como máximo, las que permite su situación: plan, prueba o 1 con solo
 * créditos). Las demás se conservan con todos sus datos. Nunca borra ni retira ninguna.
 */
export async function PUT(request: Request) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  if (!sameOrigin(request)) return badRequest("Origen no permitido.", 403);
  const body = await readJson<{ active?: unknown }>(request);
  const ids = Array.isArray(body?.active) ? body.active : null;
  if (!ids || ids.length === 0 || ids.length > 3 || !ids.every(isUuid)) return badRequest("Elige al menos una pareja.");
  try {
    const session = await getSession();
    const outcome = await setActivePartners(session, ids as string[]);
    if (outcome === "too_many") return badRequest("Ahora no puedes seguir con tantas parejas a la vez. Elige menos (las demás se conservan).", 409, { code: "plan_limit" });
    if (outcome === "empty") return badRequest("Elige al menos una pareja.");
    if (outcome !== "ok") return badRequest("Pareja no encontrada.", 404, { code: "partner_not_found" });
    return NextResponse.json({ ok: true, ...(await listPartners(session)) });
  } catch (e) {
    return errorResponse(e);
  }
}
