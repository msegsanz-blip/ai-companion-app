import { NextResponse } from "next/server";
import { getSession, isSupabaseConfigured } from "@/lib/server/store";
import { badRequest, errorResponse, sameOrigin } from "@/lib/server/http";
import { paymentsConfig, PROVIDER } from "@/lib/payments/stripe";
import { cancelScheduledDowngrade } from "@/lib/payments/downgrade";
import { cancelRetention, openRetention } from "@/lib/server/retention";
import { notifyEmail } from "@/lib/email/server";

/** Anula una bajada programada: la suscripción sigue igual y no se retira ninguna pareja. Idempotente. */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  if (!sameOrigin(request)) return badRequest("Origen no permitido.", 403);
  try {
    const session = await getSession();
    if (!paymentsConfig().enabled) return badRequest("Los pagos no están disponibles en este momento.", 503);
    const { data: s } = await session.db.from("subscriptions").select("plan_id, current_period_end, cancel_at_period_end, provider, provider_ref").eq("user_id", session.userId).maybeSingle();
    if (!s?.provider_ref || s.provider !== PROVIDER) return badRequest("No tienes una suscripción activa.", 409, { code: "no_subscription" });
    let released: string | null;
    try {
      released = await cancelScheduledDowngrade(s.provider_ref as string);
    } catch {
      return badRequest("No se ha podido anular el cambio de plan. Inténtalo de nuevo.", 502, { code: "provider_error" });
    }
    const open = await openRetention(session.db, session.userId);
    if (open) await cancelRetention(session.db, session.userId, open.id, "user_canceled");
    console.info(JSON.stringify({ event: "payments", op: "downgrade_cancel", outcome: "canceled", retention: !!open }));
    // Aviso solo si de verdad había un cambio programado (una vez por schedule).
    if (released) {
      await notifyEmail(session.db, "downgrade_canceled", session.userId, `downgrade_canceled:${released}`, {
        plan: s.plan_id as string, renewsAt: s.cancel_at_period_end ? null : (s.current_period_end as string),
      });
    }
    return NextResponse.json({ canceled: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
