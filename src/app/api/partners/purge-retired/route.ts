import { timingSafeEqual } from "node:crypto";
import { connection, NextResponse } from "next/server";
import { badRequest, errorResponse } from "@/lib/server/http";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { purgeRetired } from "@/lib/server/retention";

/**
 * Purga diferida de parejas retiradas cuyo plazo de 7 días ha vencido (tarea programada, `Authorization: Bearer
 * $CRON_SECRET`). DESACTIVADA por defecto: sin CRON_SECRET no responde y, sin PARTNER_PURGE_ENABLED=true, solo informa
 * de cuántas purgaría (no borra nada). Idempotente: archivos primero, después la fila; lo que falle se repite después.
 * No está programada en ningún cron: activarla requiere autorización expresa.
 */
export async function GET(request: Request) {
  await connection();
  const secret = process.env.CRON_SECRET;
  if (!secret) return badRequest("No disponible.", 404);
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return badRequest("No autorizado.", 401);
  const db = getSupabaseAdminClient();
  if (!db) return badRequest("No disponible.", 404);
  try {
    const report = await purgeRetired(db, { enabled: process.env.PARTNER_PURGE_ENABLED === "true" });
    return NextResponse.json(report, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
