import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/server/store";
import { authErrorMessage, isAuthUnavailable, isValidEmail } from "@/lib/auth/errors";
import { otpResendSeconds } from "@/lib/auth/config";
import { clientIp, hit } from "@/lib/auth/rate-limit";
import { readJson } from "@/lib/server/http";

/**
 * Envía un código de 6 dígitos al correo (crea la cuenta si no existe). La respuesta es la misma para
 * cuentas nuevas y existentes: no permite averiguar qué correos están registrados.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return NextResponse.json({ error: "El acceso con cuenta todavía no está disponible." }, { status: 503 });
  const body = await readJson<{ email?: string; acceptTerms?: boolean }>(request);
  const email = body?.email?.trim().toLowerCase() ?? "";
  if (!isValidEmail(email)) return NextResponse.json({ error: "Revisa el correo electrónico." }, { status: 400 });
  if (body?.acceptTerms !== true) return NextResponse.json({ error: "Acepta los términos y la política de privacidad para continuar." }, { status: 400 });

  const cooldown = otpResendSeconds();
  const perEmail = hit("otp-email", email, 1, cooldown * 1000);
  const perIp = hit("otp-ip", clientIp(request), 10, 15 * 60 * 1000);
  if (!perEmail.ok || !perIp.ok) {
    return NextResponse.json({ error: "Espera un momento antes de pedir otro código.", retryAfter: Math.max(perEmail.retryAfter, perIp.retryAfter) }, { status: 429 });
  }

  const supabase = (await getSupabaseServerClient())!;
  const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
  if (error) {
    console.info(JSON.stringify({ event: "auth", op: "otp_send", outcome: "failed", status: error.status, code: error.code, name: error.name }));
    return NextResponse.json({ error: authErrorMessage(error) }, { status: error.status === 429 ? 429 : isAuthUnavailable(error) ? 503 : 400 });
  }
  console.info(JSON.stringify({ event: "auth", op: "otp_send", outcome: "sent" }));
  return NextResponse.json({ ok: true, cooldown });
}
