/**
 * Rutas accesibles sin verificación de edad (no contienen contenido para adultos).
 * Todo lo demás (crear pareja, chat y todas las APIs salvo la de verificación) exige
 * la cookie de edad firmada.
 */
// /api/stripe/webhook: lo llama Stripe (sin cookies); se autentica con la firma del evento (STRIPE_WEBHOOK_SECRET).
const PUBLIC_EXACT = new Set(["/", "/verificar-edad", "/bloqueado", "/api/verificar-edad", "/api/stripe/webhook"]);
const PUBLIC_PREFIXES = ["/legal/"];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_EXACT.has(pathname) || PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}
