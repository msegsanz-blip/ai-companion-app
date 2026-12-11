import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/server/store";
import { authErrorMessage, isAuthUnavailable, isValidEmail } from "@/lib/auth/errors";
import { afterLogin } from "@/lib/auth/post-login";
import { clientIp, hit } from "@/lib/auth/rate-limit";
import { readJson } from "@/lib/server/http";

/** Comprueba el código de 6 dígitos. Si es correcto, la sesión queda en cookies httpOnly y se indica el destino. */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return NextResponse.json({ error: "El acceso con cuenta todavía no está disponible." }, { status: 503 });
  const body = await readJson<{ email?: string; code?: string; acceptTerms?: boolean }>(request);
  const email = body?.email?.trim().toLowerCase() ?? "";
  const code = (body?.code ?? "").replace(/\D/g, "");
  if (!isValidEmail(email) || code.length !== 6) return NextResponse.json({ error: "Escribe el código de 6 dígitos que te hemos enviado." }, { status: 400 });

  // Fuerza bruta: como máximo 8 intentos por correo y 30 por IP cada 15 minutos (además del límite de Supabase).
  const limit = hit("otp-verify", email, 8, 15 * 60 * 1000);
  const perIp = hit("otp-verify-ip", clientIp(request), 30, 15 * 60 * 1000);
  if (!limit.ok || !perIp.ok) {
    return NextResponse.json({ error: "Demasiados intentos. Pide un código nuevo dentro de unos minutos.", retryAfter: Math.max(limit.retryAfter, perIp.retryAfter) }, { status: 429 });
  }

  const supabase = (await getSupabaseServerClient())!;
  const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: "email" });
  if (error || !data.user) {
    console.info(JSON.stringify({ event: "auth", op: "otp_verify", outcome: "failed", status: error?.status, code: error?.code, name: error?.name }));
    return NextResponse.json({ error: authErrorMessage(error) }, { status: isAuthUnavailable(error) ? 503 : 400 });
  }
  const next = await afterLogin(supabase, data.user.id, { acceptedTerms: body?.acceptTerms === true });
  console.info(JSON.stringify({ event: "auth", op: "otp_verify", outcome: "ok", next }));
  return NextResponse.json({ ok: true, next });
}
