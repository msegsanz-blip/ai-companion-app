/**
 * Configuración del acceso con cuenta (Supabase Auth propio de Kascai).
 *
 * - Las cuentas se activan cuando Supabase está configurado (ver isSupabaseConfigured). Sin Supabase, la app
 *   sigue en modo local (temporal; se desactiva cuando la autenticación real funcione: decisión D-P4).
 * - Un proveedor solo se muestra como disponible cuando su variable está activada, y solo debe activarse tras
 *   comprobar su configuración real (nunca se declara funcional sin verificarlo).
 */
export const authProviders = () => ({
  email: true,
  google: process.env.AUTH_GOOGLE_ENABLED === "true",
  // Apple: preparado, oculto hasta tener credenciales propias y verificarlo de extremo a extremo.
  apple: process.env.AUTH_APPLE_ENABLED === "true",
});

/** Segundos de espera antes de poder reenviar el código (Supabase aplica además su propio límite). */
export const otpResendSeconds = () => Number(process.env.AUTH_OTP_RESEND_SECONDS) || 60;

/** Versión de los textos legales que acepta el usuario al registrarse (borradores pendientes de validación). */
export const LEGAL_VERSION = "2026-12-borrador";

/** Rutas de la app que exigen sesión cuando hay cuentas. */
export const isAccountRequiredPath = (pathname: string) =>
  pathname === "/crear" || pathname === "/chat" || pathname === "/parejas" || pathname === "/planes" || pathname === "/cuenta" || (pathname.startsWith("/api/") && !pathname.startsWith("/api/auth/") && pathname !== "/api/verificar-edad" && pathname !== "/api/status");

/** Destino seguro tras iniciar sesión (solo rutas internas conocidas). */
export const safeNext = (next: unknown): "/crear" | "/chat" | "/parejas" | null =>
  next === "/crear" || next === "/chat" || next === "/parejas" ? next : null;
