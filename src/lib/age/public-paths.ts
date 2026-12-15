/**
 * Rutas accesibles sin verificación de edad (no contienen contenido para adultos).
 * Todo lo demás (crear pareja, chat y todas las APIs salvo la de verificación) exige
 * la cookie de edad firmada.
 */
// /inicio-con-sesion: la portada con la cabecera de usuario (el proxy la sirve en lugar de «/» con sesión).
// /planes: precios y prestaciones (sin contenido para adultos ni datos de la cuenta); la cuenta se carga por APIs protegidas.
// /api/stripe/webhook: lo llama Stripe (sin cookies); se autentica con la firma del evento (STRIPE_WEBHOOK_SECRET).
// /api/email/resend-webhook: lo llama Resend (sin cookies); se autentica con la firma Svix (RESEND_WEBHOOK_SECRET).
// /api/email/dispatch, /api/billing/expire-holds, /api/account/deletions/resume y /api/partners/purge-retired: tareas programadas (sin cookies); se autentica con CRON_SECRET y no devuelve contenido.
const PUBLIC_EXACT = new Set(["/", "/inicio-con-sesion", "/planes", "/verificar-edad", "/bloqueado", "/api/verificar-edad", "/api/stripe/webhook", "/api/billing/expire-holds", "/api/account/deletions/resume", "/api/partners/purge-retired", "/api/email/dispatch", "/api/email/resend-webhook"]);
const PUBLIC_PREFIXES = ["/legal/"];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_EXACT.has(pathname) || PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * Rutas que existen en la app (páginas, APIs y recursos de Next). Una ruta que no está aquí no existe: el proxy la
 * deja pasar sin la puerta de edad para que se vea la 404 en español (UX-031), que es estática y no tiene contenido
 * privado. Se compara la ruta decodificada y en minúsculas, y cualquier ruta con codificación dudosa se trata como
 * conocida (sigue pasando por la puerta), de modo que una variante como «/ch%61t» o «/CHAT» no esquiva la protección.
 */
const APP_EXACT = new Set(["/", "/inicio-con-sesion", "/acceder", "/bloqueado", "/chat", "/crear", "/cuenta", "/legal", "/parejas", "/planes", "/verificar-edad"]);
const APP_PREFIXES = ["/api/", "/auth/", "/legal/", "/voices/", "/_next/", "/_vercel/", "/.well-known/"];

export function isKnownAppPath(pathname: string): boolean {
  let p: string;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    return true;
  }
  if (p.includes("%") || p.includes("\\") || p.includes("\0")) return true;
  p = p.toLowerCase();
  // Barras repetidas o finales («//chat», «/chat/»): se normalizan antes de comparar.
  p = p.replace(/\/{2,}/g, "/");
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  return APP_EXACT.has(p) || APP_PREFIXES.some((prefix) => p.startsWith(prefix)) || p === "/api" || p === "/auth" || p === "/_next";
}
