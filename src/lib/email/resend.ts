/**
 * Cliente mínimo de la API de Resend (POST /emails) con fetch, sin SDK. Usa `Idempotency-Key` (= clave única del
 * correo en la cola) para que un reintento nunca produzca un segundo envío dentro de la ventana de 24 h de Resend.
 * Clasifica el resultado: aceptado, error transitorio (reintentar) o permanente (no reintentar).
 * Nunca registra la clave ni el contenido del correo.
 */
export type SendInput = { from: string; to: string; replyTo: string; subject: string; html: string; text: string; idempotencyKey: string; tags?: { name: string; value: string }[] };

export type SendResult =
  | { outcome: "accepted"; id: string }
  /** Resend ya recibió este correo con la misma clave (p. ej. respuesta perdida en un intento anterior). */
  | { outcome: "duplicate"; error: string }
  | { outcome: "transient"; error: string; retryAfterSeconds: number | null }
  | { outcome: "permanent"; error: string };

type Fetch = typeof fetch;

export async function sendWithResend(cfg: { apiKey: string; apiBase: string }, input: SendInput, fetchImpl: Fetch = fetch, timeoutMs = 10_000): Promise<SendResult> {
  let res: Response;
  try {
    res = await fetchImpl(`${cfg.apiBase}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": input.idempotencyKey,
        "User-Agent": "kascai-email/1",
      },
      body: JSON.stringify({
        from: input.from,
        to: [input.to],
        reply_to: input.replyTo,
        subject: input.subject,
        html: input.html,
        text: input.text,
        ...(input.tags ? { tags: input.tags } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    return { outcome: "transient", error: `network:${e instanceof Error ? e.name : "error"}`, retryAfterSeconds: null };
  }
  let body: { id?: unknown; name?: unknown; message?: unknown } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    /* cuerpo vacío o no JSON */
  }
  const name = typeof body.name === "string" ? body.name.slice(0, 60) : "";
  const error = `${res.status}${name ? `:${name}` : ""}`;
  if (res.ok && typeof body.id === "string") return { outcome: "accepted", id: body.id };
  if (res.ok) return { outcome: "transient", error: `${res.status}:no_id`, retryAfterSeconds: null };
  if (res.status === 409) {
    // invalid_idempotent_request: misma clave con otro contenido → ya se envió una versión; no repetir.
    // concurrent_idempotent_requests: otro intento con la misma clave sigue en curso → reintentar más tarde.
    if (name === "concurrent_idempotent_requests") return { outcome: "transient", error, retryAfterSeconds: 60 };
    return { outcome: "duplicate", error };
  }
  if (res.status === 429 || res.status >= 500 || res.status === 408) {
    const ra = Number(res.headers.get("retry-after"));
    return { outcome: "transient", error, retryAfterSeconds: Number.isFinite(ra) && ra > 0 ? Math.min(ra, 3600) : null };
  }
  return { outcome: "permanent", error };
}
