import type { NextConfig } from "next";

/**
 * Cabeceras de seguridad (S-4). Se aplican a todas las rutas.
 * - Aplicadas: no se puede incrustar Kascai en otra web (clickjacking sobre «usar créditos» o «desbloquear»), sin
 *   adivinar tipos de contenido, referer limitado, HTTPS estricto y permisos del navegador mínimos (micrófono solo
 *   para el propio sitio: notas de voz).
 * - CSP completa en modo «solo informe»: el navegador avisa de lo que bloquearía sin bloquear nada. Se aplicará
 *   cuando se confirme en la Preview que no rompe nada.
 */
const supabaseOrigin = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").origin;
  } catch {
    return "";
  }
})();
const reportOnlyCsp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${supabaseOrigin}`.trim(),
  `media-src 'self' data: blob: ${supabaseOrigin}`.trim(),
  "connect-src 'self'",
  "font-src 'self'",
  "frame-src 'none'",
  "worker-src 'self' blob:",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");
const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  { key: "Content-Security-Policy-Report-Only", value: reportOnlyCsp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(), payment=(), usb=()" },
];

const nextConfig: NextConfig = {
  // TEMPORAL: diagnóstico del cursor en iPhone (src/components/kascai/chat/caret-diag.tsx). Nunca en Production.
  env: { NEXT_PUBLIC_CARET_DIAG: process.env.VERCEL_ENV === "production" ? "" : "1" },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
