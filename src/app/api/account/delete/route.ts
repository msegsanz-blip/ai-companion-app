import { NextResponse } from "next/server";
import { CONFIRM_PHRASE, DeletionError, deleteAccount } from "@/lib/account/deletion";
import { clearSupabaseSessionCookies } from "@/lib/auth/session-cookies";
import { paymentsConfig, stripe } from "@/lib/payments/stripe";
import { badRequest, errorResponse, readJson, sameOrigin } from "@/lib/server/http";
import { getSession, isSupabaseConfigured } from "@/lib/server/store";
import { notifyEmail } from "@/lib/email/server";

/**
 * Eliminación definitiva de la cuenta de la sesión actual (ver src/lib/account/deletion.ts).
 * Seguridad:
 * - el usuario sale SOLO de la sesión verificada con Supabase Auth (getUser); el cuerpo no admite ningún identificador;
 * - confirmación explícita: el cuerpo debe ser exactamente {"confirm":"ELIMINAR"};
 * - misma procedencia (cabecera Origin del propio sitio) además de las cookies SameSite=Lax;
 * - la clave de servicio y la de Stripe solo se usan aquí, en el servidor.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return badRequest("No disponible sin cuentas.", 404);
  if (!sameOrigin(request)) return badRequest("Origen no permitido.", 403);
  const body = await readJson<Record<string, unknown>>(request);
  if (!body || Object.keys(body).length !== 1 || body.confirm !== CONFIRM_PHRASE) {
    return badRequest(`Para confirmar, escribe ${CONFIRM_PHRASE}.`, 400, { code: "confirmation_required" });
  }
  try {
    const session = await getSession();
    const result = await deleteAccount(
      {
        db: session.db,
        stripe: paymentsConfig().enabled ? stripe : null,
        // Confirmación por correo: la cuenta ya no existe, así que la dirección viaja en la cola y se borra al enviarse.
        notifyDeleted: (deletionId, email) => notifyEmail(session.db, "account_deleted", null, `account_deleted:${deletionId}`, {}, { recipient: email }),
      },
      session.userId,
    );
    // La cuenta ya no existe: se borran las cookies de sesión (signOut no es posible sin usuario).
    await clearSupabaseSessionCookies();
    return NextResponse.json(
      { ok: true, status: result.status, next: "/acceder?cuenta=eliminada" },
      { headers: { "Cache-Control": "no-store", "Clear-Site-Data": '"cache", "storage"' } },
    );
  } catch (e) {
    if (e instanceof DeletionError) return badRequest(e.message, e.status, { code: "deletion_failed" });
    return errorResponse(e);
  }
}
