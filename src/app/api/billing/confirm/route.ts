import { NextResponse } from "next/server";
import { getSession, isSupabaseConfigured } from "@/lib/server/store";
import { badRequest, errorResponse, readJson } from "@/lib/server/http";
import { confirmCheckout } from "@/lib/payments/webhook";
import { paymentReturnState } from "@/lib/payments/return-state";

/**
 * Al volver de Stripe Checkout: el servidor consulta la sesión a Stripe y, si está pagada, abona o activa el plan
 * (idempotente; el webhook hace lo mismo cuando puede llegar). El navegador solo envía el identificador de la sesión.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  const body = await readJson<{ sessionId?: string }>(request);
  const sessionId = body?.sessionId ?? "";
  if (!/^cs_test_[A-Za-z0-9]{10,200}$/.test(sessionId)) return badRequest("Sesión de pago no válida.", 400, { state: "unconfirmed" });
  try {
    const session = await getSession();
    const r = await confirmCheckout(session.db, session.userId, sessionId);
    console.info(JSON.stringify({ event: "payments", op: "confirm", outcome: r.status, detail: r.detail }));
    // Estado para la página (UX-022): «confirmed» solo si Stripe da el pago por cobrado y el beneficio ha quedado
    // registrado en la base de datos; nunca a partir de los parámetros de la URL.
    if (!r.found) return badRequest("Sesión de pago no encontrada.", 404, { state: "unconfirmed" });
    return NextResponse.json({ ok: true, outcome: r.status, detail: r.detail, state: paymentReturnState(r) });
  } catch (e) {
    return errorResponse(e);
  }
}
