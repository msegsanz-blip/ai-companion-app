import type { ChatMessage } from "../types.ts";
import type { MemoryResult } from "./types.ts";
import { memoryDue, memoryTranscript } from "./trigger.ts";
import { extractionMessages, MemoryParseError, parseExtraction } from "./prompt.ts";
import { rejectedCount, sameFacts, sanitizeFacts, suspiciousShrink } from "./sanitize.ts";

/** Llamada al modelo extractor: recibe los mensajes y devuelve el texto de la respuesta. */
export type Extractor = (messages: ReturnType<typeof extractionMessages>) => Promise<string>;

type Computed =
  | { ok: true; facts: string[]; cursor: string; changed: boolean; rejected: number; overflow: boolean; pending: number }
  | { ok: false; code: string; pending: number; overflow?: boolean }
  | { ok: null; pending: number };

/**
 * Cálculo común (Supabase y modo local): comprueba si toca, arma la transcripción, llama al extractor, sanea y aplica
 * la protección contra borrados masivos. Nunca lanza: devuelve el motivo del fallo.
 */
export async function computeMemory(existing: string[], history: ChatMessage[], cursor: string | null, extract: Extractor, now: Date, timeZone?: string): Promise<Computed> {
  const { due, pending } = memoryDue(history, cursor);
  if (!due) return { ok: null, pending };
  const t = memoryTranscript(history, cursor);
  if (!t.cursor) return { ok: null, pending };
  let raw: string;
  try {
    raw = await extract(extractionMessages(existing, t.messages, now, timeZone));
  } catch (e) {
    return { ok: false, code: errorCode(e), pending, overflow: t.overflow };
  }
  let facts: unknown[];
  try {
    facts = parseExtraction(raw);
  } catch (e) {
    return { ok: false, code: e instanceof MemoryParseError ? e.message : "parse", pending, overflow: t.overflow };
  }
  const clean = sanitizeFacts(facts);
  if (suspiciousShrink(existing, clean.facts)) return { ok: false, code: "shrink", pending, overflow: t.overflow };
  return { ok: true, facts: clean.facts, cursor: t.cursor, changed: !sameFacts(existing, clean.facts), rejected: rejectedCount(clean.rejected), overflow: t.overflow, pending };
}

const errorCode = (e: unknown) => {
  const code = (e as { code?: unknown })?.code;
  return typeof code === "string" && /^[a-z_]{1,40}$/.test(code) ? code : "extractor_error";
};

/* ------------------------------------------------------------------ Supabase (0023) */

export type Claim = {
  outcome: "claimed" | "busy" | "backoff" | "not_found";
  lease: string | null;
  memory: unknown;
  version: number | null;
  cursor: string | null;
  failures: number | null;
  retryAt: string | null;
};

/** Operaciones de la base (inyectadas: así se prueban sin red). */
export type MemoryStorePort = {
  claim(): Promise<Claim>;
  history(): Promise<ChatMessage[]>;
  save(lease: string, version: number, facts: string[], cursor: string): Promise<"saved" | "conflict" | "invalid" | "not_found">;
  fail(lease: string): Promise<{ outcome: string; failures: number | null; retryAt: string | null }>;
  release(lease: string): Promise<void>;
};

/**
 * Actualización fiable de la memoria de UNA conversación (una pareja):
 *   reserva → relee el historial guardado → ¿toca? → extractor → saneado → guardado con versión y reserva.
 * Un fallo se anota (espera creciente) y la memoria anterior se conserva intacta. Nunca lanza.
 */
export async function refreshMemory(port: MemoryStorePort, extract: Extractor, now: () => Date = () => new Date(), timeZone?: string): Promise<MemoryResult> {
  let claim: Claim;
  try {
    claim = await port.claim();
  } catch {
    return { outcome: "failed", code: "claim_error" };
  }
  if (claim.outcome !== "claimed") return { outcome: claim.outcome, failures: claim.failures ?? undefined, retryAt: claim.retryAt };
  if (!claim.lease) return { outcome: "failed", code: "claim_error" };
  const lease = claim.lease;
  const existing = sanitizeFacts(claim.memory).facts;
  const recordFailure = async (code: string, extra: Partial<MemoryResult> = {}): Promise<MemoryResult> => {
    const f = await port.fail(lease).catch(() => ({ outcome: "error", failures: null, retryAt: null }));
    return { outcome: "failed", code, failures: f.failures ?? undefined, retryAt: f.retryAt, ...extra };
  };
  let history: ChatMessage[];
  try {
    history = await port.history();
  } catch {
    return recordFailure("history_error");
  }
  const r = await computeMemory(existing, history, claim.cursor, extract, now(), timeZone);
  if (r.ok === null) {
    await port.release(lease).catch(() => {});
    return { outcome: "not_due", pending: r.pending };
  }
  if (r.ok === false) return recordFailure(r.code, { pending: r.pending, overflow: r.overflow });
  let saved: Awaited<ReturnType<MemoryStorePort["save"]>>;
  try {
    saved = await port.save(lease, claim.version ?? 0, r.facts, r.cursor);
  } catch {
    return recordFailure("save_error", { pending: r.pending });
  }
  if (saved === "saved") {
    return { outcome: r.changed ? "updated" : "unchanged", facts: r.facts, cursor: r.cursor, pending: r.pending, rejected: r.rejected, overflow: r.overflow };
  }
  if (saved === "invalid") return recordFailure("invalid", { pending: r.pending });
  // Conflicto (la memoria cambió entretanto, p. ej. una corrección del usuario en D2): no se pisa nada.
  await port.release(lease).catch(() => {});
  return { outcome: saved, pending: r.pending };
}
