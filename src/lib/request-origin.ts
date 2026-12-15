/**
 * Protección CSRF de las APIs (sin dependencias: la usa el proxy). Toda petición que modifica datos o puede generar
 * costes (POST, PUT, PATCH, DELETE en /api/) debe venir del propio sitio: cabecera Origin con el mismo host, o, si el
 * navegador no la envía, Sec-Fetch-Site: same-origin. Los navegadores actuales (incluido Safari) envían Origin en
 * todas las peticiones POST/PUT/PATCH/DELETE, también las del mismo sitio.
 *
 * Excepciones: llamadas de servidor a servidor que se autentican de otra forma (firma de Stripe).
 */
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const SERVER_TO_SERVER = new Set(["/api/stripe/webhook", "/api/email/resend-webhook"]);

export function needsOriginCheck(method: string, pathname: string) {
  return MUTATING.has(method.toUpperCase()) && pathname.startsWith("/api/") && !SERVER_TO_SERVER.has(pathname);
}

export function isSameOriginRequest(headers: Headers) {
  const origin = headers.get("origin");
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  if (origin && origin !== "null") {
    try {
      return !!host && new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  if (origin === "null") return false;
  return headers.get("sec-fetch-site") === "same-origin";
}
