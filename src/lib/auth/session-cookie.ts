/**
 * ¿Lleva la petición la cookie de sesión de Supabase? (también troceada: «.0», «.1»…; no cuentan las del verificador
 * PKCE de un acceso a medias). Solo decide qué variante de la portada se sirve (cabecera de visitante o de usuario):
 * no autentica. Las rutas privadas siguen validando la sesión con Supabase (getUser).
 */
export const SESSION_COOKIE_RE = /^sb-.+-auth-token(\.\d+)?$/;

export function hasSessionCookie(cookies: { name: string; value: string }[]): boolean {
  return cookies.some((c) => SESSION_COOKIE_RE.test(c.name) && c.value !== "");
}
