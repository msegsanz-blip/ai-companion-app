import { timingSafeEqual } from "node:crypto";
import { connection, NextResponse } from "next/server";
import { expireAllHolds } from "@/lib/server/billing";
import { badRequest, errorResponse } from "@/lib/server/http";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Limpieza global de reservas de vídeo caducadas (M-6, migración 0016). Pensada para una tarea programada
 * (Vercel Cron envía `Authorization: Bearer $CRON_SECRET`). Sin CRON_SECRET configurado queda desactivada.
 * La liberación también ocurre sola, por usuario, al reservar y al consultar el saldo.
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
    return NextResponse.json(await expireAllHolds(db), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
