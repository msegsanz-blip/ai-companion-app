import { NextResponse } from "next/server";
import { getSession, isSupabaseConfigured, isUuid } from "@/lib/server/store";
import { badRequest, errorResponse, readJson, sameOrigin } from "@/lib/server/http";
import { loadCatalog, paymentsConfig, PROVIDER } from "@/lib/payments/stripe";
import { scheduleDowngrade } from "@/lib/payments/downgrade";
import { cancelRetention, confirmRetention, requestRetention } from "@/lib/server/retention";
import { notifyEmail } from "@/lib/email/server";

/**
 * Bajada de plan al FINAL del periodo pagado (F4). El usuario conserva su plan actual hasta esa fecha.
 * Si tiene más parejas de las que permite el plan nuevo:
 *  - elige EXPRESAMENTE cuáles conserva (keepIds, exactamente las que permite el plan nuevo);
 *  - confirma (confirmRetire: true) que las demás se eliminan DEFINITIVAMENTE ese día, sin recuperación (internamente
 *    se purgan tras una retención técnica de 7 días, solo como protección ante errores operativos).
 * Orden seguro: 1) se registra la petición (pendiente); 2) Stripe programa el cambio; 3) se confirma. Si Stripe falla,
 * la petición se anula y no cambia nada. Nada se elimina hasta que el cambio es efectivo (webhook / sincronización).
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  if (!sameOrigin(request)) return badRequest("Origen no permitido.", 403);
  const body = await readJson<{ targetPlan?: unknown; keepIds?: unknown; confirmRetire?: unknown; idempotencyKey?: unknown }>(request);
  const key = typeof body?.idempotencyKey === "string" && /^[\w-]{8,80}$/.test(body.idempotencyKey) ? body.idempotencyKey : null;
  const targetPlan = typeof body?.targetPlan === "string" ? body.targetPlan : null;
  const keepIds = Array.isArray(body?.keepIds) ? [...new Set(body.keepIds.filter((x): x is string => typeof x === "string" && isUuid(x)))] : [];
  if (!key || !targetPlan) return badRequest("Petición no válida.");
  try {
    const session = await getSession();
    if (!paymentsConfig().enabled) return badRequest("Los pagos no están disponibles en este momento.", 503);
    const [{ plans }, sub] = await Promise.all([
      loadCatalog(session.db),
      session.db.from("subscriptions").select("plan_id, status, current_period_end, cancel_at_period_end, provider, provider_ref").eq("user_id", session.userId).maybeSingle(),
    ]);
    const s = sub.data as { plan_id: string; status: string; current_period_end: string; cancel_at_period_end: boolean; provider: string | null; provider_ref: string | null } | null;
    const current = plans.find((p) => p.id === s?.plan_id);
    const target = plans.find((p) => p.id === targetPlan && p.active);
    if (!s || !current || !["active", "past_due"].includes(s.status) || new Date(s.current_period_end) <= new Date() || s.provider !== PROVIDER || !s.provider_ref) {
      return badRequest("No tienes una suscripción activa que cambiar.", 409, { code: "no_subscription" });
    }
    if (!target || target.price_cents >= current.price_cents) return badRequest("Ese cambio no es una bajada de plan.", 400, { code: "not_a_downgrade" });
    if (s.cancel_at_period_end) return badRequest("Tu suscripción ya está cancelada al final del periodo.", 409, { code: "already_canceling" });

    // ¿Hace falta elegir parejas? (la base de datos lo decide: not_needed si caben todas)
    let requestId: string | null = null;
    const needed = await requestRetention(session.db, session.userId, target.id, keepIds.length ? keepIds : []);
    if (needed.outcome !== "not_needed") {
      const { max_partners: lim } = target as unknown as { max_partners: number };
      if (needed.outcome === "wrong_count") {
        return badRequest(`Elige ${lim === 1 ? "1 pareja" : `${lim} parejas`} para conservar con ${target.name}.`, 400, { code: "selection_required", keep: lim });
      }
      if (needed.outcome !== "pending" || !needed.request_id) return badRequest("Alguna de las parejas elegidas no existe.", 400, { code: "selection_invalid" });
      if (body?.confirmRetire !== true) {
        await cancelRetention(session.db, session.userId, needed.request_id, "not_confirmed");
        return badRequest("Confirma que entiendes que las parejas no elegidas se eliminarán definitivamente.", 400, { code: "confirm_retire" });
      }
      requestId = needed.request_id;
    }

    let scheduled;
    try {
      scheduled = await scheduleDowngrade(s.provider_ref, target, key);
    } catch (e) {
      if (requestId) await cancelRetention(session.db, session.userId, requestId, "stripe_error").catch(() => undefined);
      console.info(JSON.stringify({ event: "payments", op: "downgrade", outcome: "stripe_error", detail: e instanceof Error ? e.message.slice(0, 120) : "error" }));
      return badRequest("No se ha podido programar el cambio de plan. No ha cambiado nada; inténtalo de nuevo.", 502, { code: "provider_error" });
    }
    if (requestId) await confirmRetention(session.db, session.userId, requestId, scheduled.scheduleId);
    console.info(JSON.stringify({ event: "payments", op: "downgrade", outcome: "scheduled", plan: target.id, retention: !!requestId }));
    // Aviso (una vez por schedule): solo cuántas parejas conserva, nunca cuáles.
    await notifyEmail(session.db, "downgrade_scheduled", session.userId, `downgrade_scheduled:${scheduled.scheduleId}`, {
      from: current.id, to: target.id, effectiveAt: scheduled.at, keep: requestId ? keepIds.length : null,
    });
    return NextResponse.json({ scheduled: { plan: scheduled.plan, at: scheduled.at }, retention: requestId ? { keepIds } : null }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
