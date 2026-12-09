import { timingSafeEqual } from "node:crypto";
import { connection, NextResponse } from "next/server";
import { resumePendingDeletions } from "@/lib/account/deletion";
import { paymentsConfig, stripe } from "@/lib/payments/stripe";
import { badRequest, errorResponse } from "@/lib/server/http";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Completa borrados de cuenta interrumpidos después de borrar el usuario de Auth (archivos o comprobación final).
 * Tarea programada: `Authorization: Bearer $CRON_SECRET`. Sin CRON_SECRET configurado queda desactivada.
 * No devuelve datos personales: solo el identificador del registro de borrado y su estado.
 */
export async function GET(request: Request) {
  await connection(); // nunca se prerenderiza: cada llamada de la tarea programada se ejecuta de verdad
  const secret = process.env.CRON_SECRET;
  if (!secret) return badRequest("No disponible.", 404);
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return badRequest("No autorizado.", 401);
  const db = getSupabaseAdminClient();
  if (!db) return badRequest("No disponible.", 404);
  try {
    const results = await resumePendingDeletions({ db, stripe: paymentsConfig().enabled ? stripe : null });
    return NextResponse.json({ results }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
