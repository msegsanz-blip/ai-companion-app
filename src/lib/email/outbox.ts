/**
 * Procesador de la cola de correos (email_outbox, migración 0026). Independiente de Next y de Supabase: recibe sus
 * dependencias, así se prueba con dobles. Garantías:
 * - cada registro lo procesa un solo proceso a la vez (email_claim con FOR UPDATE SKIP LOCKED y plazo de reserva);
 * - estados: pending → processing → accepted (aceptado por Resend) → delivered | bounced; o failed / skipped;
 * - los datos de la plantilla se resuelven en el primer intento y se guardan (instantánea): los reintentos envían lo
 *   mismo, y Resend descarta el duplicado por `Idempotency-Key` = clave del correo;
 * - un lote que se alarga no empieza envíos cuya reserva pueda vencer a mitad (LEASE_MARGIN_SECONDS);
 * - si Resend aceptó pero la respuesta se perdió (tiempo agotado, red, fallo al guardar), el reintento repite la misma
 *   petición con la misma Idempotency-Key: Resend devuelve el id original sin enviar otro correo. Todos los reintentos
 *   caben en su ventana de 24 h (suma de esperas ≈ 7,4 h), así que nunca se envía dos veces por esta vía;
 * - errores transitorios: reintento con espera creciente (15 s, 45 s, 5 min, 15 min, 1 h, 6 h) hasta MAX_ATTEMPTS; el
 *   primero lo hace la misma invocación que envió (followUp) y los demás el planificador (0027, cada minuto);
 *   errores permanentes: «failed» sin bucles;
 * - el registro nunca contiene la dirección (salvo el de eliminación, que se borra al terminar) ni el contenido; los
 *   logs solo llevan id, tipo, estado y código de error.
 */
import { allowedRecipient, type EmailConfig } from "./config.ts";
import type { AnyEmailData, EmailKind } from "./kinds.ts";
import type { SendInput, SendResult } from "./resend.ts";
import { renderEmail } from "./templates.ts";
import type { Seed } from "./transitions.ts";

export const MAX_ATTEMPTS = 7;
export const LEASE_SECONDS = 120;
/** Margen para terminar un envío ya empezado (tiempo máximo de Resend 10 s + guardar el resultado) dentro de la reserva. */
export const LEASE_MARGIN_SECONDS = 45;
const BACKOFF_SECONDS = [15, 45, 300, 900, 3600, 21600];

export type OutboxRow = {
  id: string;
  kind: EmailKind;
  user_id: string | null;
  dedupe_key: string;
  payload: { seed?: Seed; data?: AnyEmailData } | null;
  recipient: string | null;
  attempts: number;
};

export type CompleteArgs = { messageId?: string | null; error?: string | null; retryAt?: string | null; payload?: OutboxRow["payload"] | null };

export type OutboxStore = {
  claim(limit: number, leaseSeconds: number): Promise<OutboxRow[]>;
  complete(id: string, status: "accepted" | "failed" | "skipped" | "retry", args?: CompleteArgs): Promise<string>;
};

/** Datos de la plantilla a partir de la semilla, o un motivo para no enviar (p. ej. ya tiene plan). */
export type Resolution = { data: AnyEmailData } | { skip: string };

export type DispatchDeps = {
  cfg: EmailConfig;
  store: OutboxStore;
  resolve: (row: OutboxRow) => Promise<Resolution>;
  /** Dirección del titular desde Supabase Auth (nunca la del cliente de Stripe). null si ya no existe. */
  recipientOf: (row: OutboxRow) => Promise<string | null>;
  /**
   * Opcional: ¿sigue teniendo sentido enviarlo? Se comprueba en CADA intento (también con instantánea), p. ej. el fin
   * de prueba de quien ya se ha suscrito o el impago ya resuelto. Devuelve el motivo para descartarlo, o null.
   */
  guard?: (row: OutboxRow) => Promise<string | null>;
  send: (input: SendInput) => Promise<SendResult>;
  log?: (entry: Record<string, unknown>) => void;
  now?: () => Date;
  /** Recibe la hora (ms) de cada reintento programado (para el seguimiento en la misma invocación). */
  onRetry?: (at: number) => void;
};

export type BatchResult = {
  claimed: number;
  accepted: number;
  retry: number;
  failed: number;
  skipped: number;
  /** Reservados pero no empezados porque el lote se alargó (los recoge el siguiente despacho al vencer la reserva). */
  deferred?: number;
  /** Hora (ms) del reintento más próximo programado en este lote, si hubo errores transitorios. */
  nextRetryAt?: number | null;
};

export function backoffSeconds(attempts: number, retryAfter: number | null = null): number {
  const base = BACKOFF_SECONDS[Math.min(Math.max(attempts, 1), BACKOFF_SECONDS.length) - 1];
  return Math.max(base, retryAfter ?? 0);
}

const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]").slice(0, 160);

export async function processRow(deps: DispatchDeps, row: OutboxRow): Promise<"accepted" | "retry" | "failed" | "skipped"> {
  const { cfg, store } = deps;
  const now = deps.now?.() ?? new Date();
  const log = (status: string, extra: Record<string, unknown> = {}) =>
    deps.log?.({ event: "email", id: row.id, kind: row.kind, status, attempt: row.attempts, ...extra });
  const finish = async (status: "accepted" | "failed" | "skipped" | "retry", args: CompleteArgs = {}) => {
    const r = await store.complete(row.id, status, args);
    log(status === "retry" ? "retry" : status, { ...(args.error ? { error: args.error } : {}), ...(r !== "updated" ? { store: r } : {}) });
    return status;
  };
  const transient = (error: string, retryAfter: number | null, payload?: OutboxRow["payload"]) => {
    if (row.attempts >= MAX_ATTEMPTS) return finish("failed", { error: `max_attempts:${error}`, payload });
    const at = now.getTime() + backoffSeconds(row.attempts, retryAfter) * 1000;
    deps.onRetry?.(at);
    return finish("retry", { error, retryAt: new Date(at).toISOString(), payload });
  };

  // Un registro que vuelve una y otra vez sin completarse (fallo inesperado tras reservarlo) no entra en bucle.
  if (row.attempts > MAX_ATTEMPTS + 2) return finish("failed", { error: "too_many_claims" });
  if (!cfg.apiKey) return finish("skipped", { error: "no_api_key" });
  if (!cfg.baseUrl || !cfg.assetBaseUrl) return finish("skipped", { error: "no_base_url" });

  // 0) ¿Sigue vigente?
  if (deps.guard) {
    let reason: string | null;
    try {
      reason = await deps.guard(row);
    } catch (e) {
      return transient(`guard:${short(e)}`, null, row.payload ?? undefined);
    }
    if (reason) return finish("skipped", { error: reason });
  }

  // 1) Datos (instantánea).
  let payload = row.payload ?? {};
  if (!payload.data) {
    let r: Resolution;
    try {
      r = await deps.resolve(row);
    } catch (e) {
      return transient(`resolve:${short(e)}`, null);
    }
    if ("skip" in r) return finish("skipped", { error: r.skip });
    payload = { ...payload, data: r.data };
  }

  // 2) Destinatario.
  let to: string | null;
  try {
    to = await deps.recipientOf(row);
  } catch (e) {
    return transient(`recipient:${short(e)}`, null, payload);
  }
  if (!to) return finish("skipped", { error: "no_recipient", payload });
  if (!allowedRecipient(cfg, to)) return finish("skipped", { error: "not_allowlisted", payload });

  // 3) Envío.
  let rendered;
  try {
    rendered = renderEmail(row.kind, payload.data as never, { baseUrl: cfg.baseUrl, assetBaseUrl: cfg.assetBaseUrl, replyTo: cfg.replyTo });
  } catch (e) {
    return finish("failed", { error: `render:${short(e)}`, payload });
  }
  const res = await deps.send({
    from: cfg.from,
    to,
    replyTo: cfg.replyTo,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    idempotencyKey: row.dedupe_key,
    tags: [{ name: "kind", value: row.kind }],
  });
  switch (res.outcome) {
    case "accepted":
      return finish("accepted", { messageId: res.id, payload });
    case "duplicate":
      return finish("accepted", { error: `already_sent:${res.error}`, payload });
    case "transient":
      return transient(res.error, res.retryAfterSeconds, payload);
    case "permanent":
      return finish("failed", { error: res.error, payload });
  }
}

/** Procesa hasta `limit` correos listos. Nunca lanza: un fallo de un registro no detiene los demás. */
export async function processBatch(deps: DispatchDeps, limit = 10): Promise<BatchResult> {
  const out: BatchResult = { claimed: 0, accepted: 0, retry: 0, failed: 0, skipped: 0, nextRetryAt: null };
  const outer = deps.onRetry;
  deps = { ...deps, onRetry: (at) => { out.nextRetryAt = out.nextRetryAt == null ? at : Math.min(out.nextRetryAt, at); outer?.(at); } };
  let rows: OutboxRow[];
  try {
    rows = await deps.store.claim(limit, LEASE_SECONDS);
  } catch (e) {
    deps.log?.({ event: "email", status: "claim_error", error: short(e) });
    return out;
  }
  out.claimed = rows.length;
  const clock = () => (deps.now?.() ?? new Date()).getTime();
  const started = clock();
  for (const row of rows) {
    // Los registros de este lote se reservaron a la vez: si el lote se alarga (Resend lento), no se empieza un envío
    // cuya reserva pueda vencer a mitad, porque otro despacho podría reservarlo y enviarlo a la vez. Se dejan; su
    // reserva vence y los recoge el siguiente despacho (sin intento gastado).
    if (clock() - started > (LEASE_SECONDS - LEASE_MARGIN_SECONDS) * 1000) {
      out.deferred = (out.deferred ?? 0) + 1;
      continue;
    }
    try {
      out[await processRow(deps, row)]++;
    } catch (e) {
      // Fallo inesperado (p. ej. la base de datos al completar): el plazo de reserva vence y se reintenta.
      deps.log?.({ event: "email", id: row.id, kind: row.kind, status: "error", error: short(e) });
    }
  }
  return out;
}

/**
 * Seguimiento en la misma invocación: tras despachar, si quedó un reintento programado dentro del presupuesto de tiempo
 * (p. ej. Resend devolvió un 5xx y el siguiente intento toca en 15 s), espera a su hora y vuelve a despachar. Así un
 * error temporal se recupera aunque nadie vuelva a entrar ni haya otra actividad. Si la plataforma corta la función
 * antes, no se pierde nada: el registro sigue pendiente (o su reserva vence) y lo recoge el siguiente despacho.
 */
export async function followUp(
  run: () => Promise<BatchResult | { disabled: true }>,
  opts: { budgetMs: number; now?: () => number; sleep?: (ms: number) => Promise<void>; marginMs?: number },
): Promise<{ rounds: number; last: BatchResult | { disabled: true } }> {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const margin = opts.marginMs ?? 500;
  const deadline = now() + opts.budgetMs;
  let last = await run();
  let rounds = 1;
  for (;;) {
    if ("disabled" in last || last.nextRetryAt == null) break;
    const wait = Math.max(0, last.nextRetryAt - now()) + margin;
    if (now() + wait > deadline) break;
    await sleep(wait);
    last = await run();
    rounds++;
  }
  return { rounds, last };
}
