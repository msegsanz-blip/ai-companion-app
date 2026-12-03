import "server-only";
import { createHash } from "node:crypto";

/**
 * Límite de intentos en memoria (por instancia del servidor), complementario a los límites de Supabase Auth,
 * que son los que valen entre instancias. Las claves se guardan resumidas (hash), nunca el correo en claro.
 */
const buckets = new Map<string, { count: number; reset: number }>();

export function hit(scope: string, key: string, max: number, windowMs: number): { ok: boolean; retryAfter: number } {
  const id = `${scope}:${createHash("sha256").update(key.toLowerCase()).digest("hex").slice(0, 32)}`;
  const now = Date.now();
  const b = buckets.get(id);
  if (!b || b.reset <= now) {
    buckets.set(id, { count: 1, reset: now + windowMs });
    if (buckets.size > 10_000) for (const [k, v] of buckets) if (v.reset <= now) buckets.delete(k);
    return { ok: true, retryAfter: 0 };
  }
  b.count++;
  return { ok: b.count <= max, retryAfter: Math.ceil((b.reset - now) / 1000) };
}

export const clientIp = (request: Request) => request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
