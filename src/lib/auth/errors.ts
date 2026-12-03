/** Traduce los errores de Supabase Auth a mensajes comprensibles (sin revelar si una cuenta existe). */
export function authErrorMessage(e: { status?: number; code?: string; message?: string } | null | undefined): string {
  const code = e?.code ?? "";
  const msg = (e?.message ?? "").toLowerCase();
  if (e?.status === 429 || code.includes("rate_limit") || msg.includes("security purposes") || msg.includes("rate limit")) {
    return "Has pedido demasiados códigos. Espera un momento antes de volver a intentarlo.";
  }
  if (code === "otp_expired" || msg.includes("expired") || msg.includes("invalid")) {
    return "El código no es correcto o ha caducado. Revísalo o pide uno nuevo.";
  }
  if (code === "email_address_invalid" || msg.includes("email") && msg.includes("invalid")) return "Revisa el correo electrónico.";
  if (code === "signup_disabled") return "El registro no está disponible en este momento.";
  return "No se ha podido completar el acceso. Inténtalo de nuevo.";
}

export const isValidEmail = (email: unknown): email is string =>
  typeof email === "string" && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
