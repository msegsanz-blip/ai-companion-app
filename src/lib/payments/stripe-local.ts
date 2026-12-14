/**
 * Stripe SIMULADO para pruebas locales (tests/fakes/fake-stripe.mjs): STRIPE_API_BASE=http://127.0.0.1:<puerto>. Solo
 * se acepta una dirección local (127.0.0.1 o localhost) y, como siempre, una clave de pruebas: nunca redirige a otro
 * servidor remoto ni sirve para LIVE.
 */
export function localStripeHost(base = process.env.STRIPE_API_BASE, onVercel = !!process.env.VERCEL): { host: string; port: number; protocol: "http" } | null {
  if (!base || onVercel) return null; // en Vercel (Preview o Producción) nunca se usa el simulador
  try {
    const u = new URL(base);
    if (u.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(u.hostname)) return null;
    return { host: u.hostname, port: Number(u.port || 80), protocol: "http" };
  } catch {
    return null;
  }
}
