import { connection, NextResponse } from "next/server";
import { badRequest } from "@/lib/server/http";
import { verifySvix } from "@/lib/email/svix";
import { recordProviderEvent } from "@/lib/email/server";

/**
 * Webhook de Resend (firmado con Svix): registra la entrega, el rebote o la queja de un correo ya enviado. Sin
 * RESEND_WEBHOOK_SECRET, 404. Firma no válida o caducada (> 5 min): 400 sin tocar nada. No envía correos.
 */
const EVENTS: Record<string, "delivered" | "bounced" | "complained"> = {
  "email.delivered": "delivered",
  "email.bounced": "bounced",
  "email.complained": "complained",
};

export async function POST(request: Request) {
  await connection();
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return badRequest("No disponible.", 404);
  const body = await request.text();
  if (body.length > 64_000) return badRequest("Petición no válida.", 413);
  const h = request.headers;
  if (!verifySvix(secret, { id: h.get("svix-id"), timestamp: h.get("svix-timestamp"), signature: h.get("svix-signature") }, body)) {
    return badRequest("Firma no válida.", 400);
  }
  let ev: { type?: unknown; data?: { email_id?: unknown } };
  try {
    ev = JSON.parse(body);
  } catch {
    return badRequest("Petición no válida.", 400);
  }
  const kind = typeof ev.type === "string" ? EVENTS[ev.type] : undefined;
  const id = typeof ev.data?.email_id === "string" ? ev.data.email_id : null;
  if (!kind || !id) return NextResponse.json({ ignored: true });
  try {
    const r = await recordProviderEvent(id, kind);
    console.info(JSON.stringify({ event: "email", op: "provider_event", type: kind, outcome: r }));
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.info(JSON.stringify({ event: "email", op: "provider_event", type: kind, outcome: "error", error: e instanceof Error ? e.message.slice(0, 120) : "error" }));
    return badRequest("Error temporal.", 500); // Resend reintenta
  }
}
