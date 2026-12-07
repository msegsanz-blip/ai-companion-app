/** Traduce los errores de Supabase Auth a mensajes comprensibles (sin revelar si una cuenta existe). */
export function authErrorMessage(e: { status?: number; code?: string; message?: string; name?: string } | null | undefined): string {
  const code = e?.code ?? "";
  const msg = (e?.message ?? "").toLowerCase();
  if (isAuthUnavailable(e)) return "El servicio de acceso no responde. Inténtalo de nuevo en unos minutos.";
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

/**
 * Fallo de red o del servidor de Supabase (URL mal configurada, caída, SMTP): no es culpa del usuario.
 * `signInWithOtp` devuelve AuthRetryableFetchError (estado 0) o estados 5xx.
 */
export function isAuthUnavailable(e: { status?: number; name?: string } | null | undefined): boolean {
  if (!e) return false;
  return e.name === "AuthRetryableFetchError" || e.status === 0 || (typeof e.status === "number" && e.status >= 500);
}

export const isValidEmail = (email: unknown): email is string =>
  typeof email === "string" && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
