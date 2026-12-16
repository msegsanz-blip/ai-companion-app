import { timingSafeEqual } from "node:crypto";
import { connection, NextResponse } from "next/server";
import { badRequest } from "@/lib/server/http";
import { dispatchEmails } from "@/lib/email/server";

/**
 * Despacho de la cola de correos para una tarea programada (`Authorization: Bearer $CRON_SECRET`). No es un endpoint
 * de envío: no recibe destinatarios ni contenido, solo procesa lo que el servidor ya encoló. Sin CRON_SECRET, 404.
 * Lo normal es que cada correo salga en segundos (after() tras el evento); esto recoge reintentos y pendientes.
 */
export const maxDuration = 60;

export async function GET(request: Request) {
  await connection();
  const secret = process.env.CRON_SECRET;
  if (!secret) return badRequest("No disponible.", 404);
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return badRequest("No autorizado.", 401);
  const totals = { claimed: 0, accepted: 0, retry: 0, failed: 0, skipped: 0 };
  // Hasta 5 lotes de 10 (≤ 50 correos por llamada), parando cuando la cola queda vacía.
  for (let i = 0; i < 5; i++) {
    const r = await dispatchEmails(10);
    if ("disabled" in r) return NextResponse.json({ disabled: true }, { headers: { "Cache-Control": "no-store" } });
    for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += r[k];
    if (r.claimed < 10 || r.deferred) break; // lote alargado: el resto, en el siguiente despacho
  }
  return NextResponse.json(totals, { headers: { "Cache-Control": "no-store" } });
}
