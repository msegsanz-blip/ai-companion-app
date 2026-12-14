import { NextResponse } from "next/server";
import { getSession, isSupabaseConfigured } from "@/lib/server/store";
import { availableCredits } from "@/lib/server/billing";
import { badRequest, errorResponse, readJson, sameOrigin } from "@/lib/server/http";
import { buyHour, chatTimeStatus } from "@/lib/server/quotas";

/**
 * Añadir 1 hora de conversación con créditos (2 créditos, tarifa `chat_hour` del catálogo). Siempre con confirmación
 * expresa del usuario y del precio que vio: si la tarifa cambió, no se cobra y se vuelve a preguntar. La clave
 * idempotente evita cobrar dos veces un doble toque o un reintento. Las horas compradas no caducan y se usan cuando se
 * acaba lo incluido en el plan o la prueba, también sin suscripción.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  if (!sameOrigin(request)) return badRequest("Origen no permitido.", 403);
  const body = await readJson<{ idempotencyKey?: unknown; confirmCredits?: unknown; expectedCredits?: unknown }>(request);
  const key = typeof body?.idempotencyKey === "string" && /^[\w-]{8,80}$/.test(body.idempotencyKey) ? body.idempotencyKey : null;
  if (!key) return badRequest("Petición no válida.");
  try {
    const session = await getSession();
    // Confirmación válida: explícita y, si el navegador indica el precio que mostró, igual al vigente.
    let confirm = body?.confirmCredits === true;
    if (confirm && body?.expectedCredits !== undefined) {
      const { data, error } = await session.db.from("content_prices").select("credits").eq("kind", "chat_hour").eq("active", true).maybeSingle();
      confirm = !error && data?.credits === body.expectedCredits;
    }
    const r = await buyHour(session, `hour-${key}`, confirm);
    const [time, balance] = await Promise.all([chatTimeStatus(session).catch(() => null), availableCredits(session)]);
    if (r.outcome === "purchased" || r.outcome === "completed") return NextResponse.json({ outcome: r.outcome, credits: r.credits, time, balance }, { headers: { "Cache-Control": "no-store" } });
    if (r.outcome === "unavailable") return badRequest("Ahora no se puede añadir tiempo con créditos.", 503, { code: "unavailable" });
    const message =
      r.outcome === "confirmation_required"
        ? `Añadir 1 hora de conversación cuesta ${r.credits} créditos. ¿Quieres usarlos?`
        : `No tienes créditos suficientes: 1 hora de conversación cuesta ${r.credits} créditos. Puedes comprar créditos o ver los planes.`;
    return NextResponse.json(
      { error: message, code: r.outcome === "confirmation_required" ? "confirm_credits" : "payment_required", reason: r.outcome, credits: r.credits, balance, idempotencyKey: key, time },
      { status: 402, headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(e);
  }
}
