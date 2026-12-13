import "server-only";
import { after } from "next/server";
import { chatCompletion } from "@/lib/venice/client";
import { veniceModels } from "@/lib/venice/config";
import { getMessages, type Session } from "@/lib/server/store";
import {
  computeMemory,
  memoryDue,
  EXTRACTION_MAX_TOKENS,
  extractionBudget,
  MEMORY_LEASE_SECONDS,
  MEMORY_SCHEMA,
  refreshMemory,
  type Claim,
  type Extractor,
  type MemoryResult,
  type MemoryStorePort,
} from "@/lib/memory";
import type { ChatMessage } from "@/lib/types";

/** Extractor de memoria: el mismo modelo de siempre (moderación), sin cambios de modelo. */
export const veniceExtractor = (timeoutMs?: number): Extractor => (messages) =>
  chatCompletion({ model: veniceModels.moderation, temperature: 0.2, maxTokens: EXTRACTION_MAX_TOKENS, responseFormat: MEMORY_SCHEMA, messages, timeoutMs });

/**
 * Ciclo de vida serverless. `after()` entrega el trabajo a `waitUntil` de la plataforma (en Vercel mantiene viva la
 * función tras responder, dentro de su `maxDuration`; si `waitUntil` no existiera, `after()` falla de forma explícita).
 * Aun así, nada depende de que termine: el cursor solo avanza al GUARDAR, y una reserva abandonada caduca en 90 s.
 * Si la función se corta, lo pendiente se recupera en el siguiente mensaje o al abrir la conversación.
 * Para no ser cortado a medias, el extractor solo empieza si queda tiempo y con un tope que acaba antes del límite.
 */


/** Historial que se relee al actualizar (incluye los mensajes de peticiones simultáneas ya guardados). */
const HISTORY_FOR_MEMORY = 80;

/**
 * Operaciones de 0023 con la clave de servicio y SIEMPRE con el usuario de la sesión verificada; cada función de la
 * base comprueba además que la conversación (la pareja) es de ese usuario.
 */
export function supabaseMemoryPort(session: Session, conversationId: string): MemoryStorePort {
  const args = { p_user: session.userId, p_conversation: conversationId };
  const one = <T>(data: T[] | T | null) => (Array.isArray(data) ? (data[0] ?? null) : data);
  return {
    async claim() {
      const { data, error } = await session.db.rpc("memory_claim", { ...args, p_lease_seconds: MEMORY_LEASE_SECONDS });
      if (error) throw new Error(`memory_claim ${error.code}`);
      const r = one(data as Record<string, unknown>[]);
      if (!r) throw new Error("memory_claim empty");
      return {
        outcome: r.outcome as Claim["outcome"],
        lease: (r.lease as string) ?? null,
        memory: r.memory,
        version: (r.version as number) ?? null,
        cursor: (r.memory_cursor as string) ?? null,
        failures: (r.failures as number) ?? null,
        retryAt: (r.retry_at as string) ?? null,
      };
    },
    history: () => getMessages(session, conversationId, HISTORY_FOR_MEMORY),
    async save(lease, version, facts, cursor) {
      const { data, error } = await session.db.rpc("memory_save", { ...args, p_lease: lease, p_expected_version: version, p_memory: facts, p_cursor: cursor });
      if (error) throw new Error(`memory_save ${error.code}`);
      return data as "saved" | "conflict" | "invalid" | "not_found";
    },
    async fail(lease) {
      const { data, error } = await session.db.rpc("memory_fail", { ...args, p_lease: lease });
      if (error) throw new Error(`memory_fail ${error.code}`);
      const r = one(data as { outcome: string; failures: number | null; retry_at: string | null }[]);
      return { outcome: r?.outcome ?? "error", failures: r?.failures ?? null, retryAt: r?.retry_at ?? null };
    },
    async release(lease) {
      await session.db.rpc("memory_release", { ...args, p_lease: lease });
    },
  };
}

/** Registro estructurado: nunca incluye el contenido de la memoria ni de la conversación. */
export function logMemory(ref: string, mode: "supabase" | "local", r: MemoryResult, ms: number) {
  const level = r.outcome === "failed" ? console.warn : console.info;
  level(
    JSON.stringify({
      event: "memory",
      ref,
      mode,
      outcome: r.outcome,
      ...(r.code ? { code: r.code } : {}),
      ...(r.facts ? { facts: r.facts.length } : {}),
      ...(r.pending !== undefined ? { pending: r.pending } : {}),
      ...(r.rejected ? { rejected: r.rejected } : {}),
      ...(r.overflow ? { overflow: true } : {}),
      ...(r.failures ? { failures: r.failures } : {}),
      ...(r.retryAt ? { retryAt: r.retryAt } : {}),
      ms,
    }),
  );
}

/** Supabase: se ejecuta DESPUÉS de responder (after), sin añadir latencia. `deadline`: fin de la función. Nunca lanza. */
export async function refreshConversationMemory(session: Session, conversationId: string, ref: string, opts: { deadline: number; timeZone?: string; extract?: Extractor }) {
  const started = Date.now();
  const budget = extractionBudget(opts.deadline, started);
  if (!budget.run) {
    const r: MemoryResult = { outcome: "deferred", code: "no_time" };
    logMemory(ref, "supabase", r, 0);
    return r;
  }
  const extract = opts.extract ?? veniceExtractor(budget.timeoutMs);
  const r = await refreshMemory(supabaseMemoryPort(session, conversationId), extract, () => new Date(), opts.timeZone).catch((): MemoryResult => ({ outcome: "failed", code: "internal" }));
  logMemory(ref, "supabase", r, Date.now() - started);
  return r;
}

/**
 * Programa la actualización tras responder si toca (≥ MEMORY_EVERY mensajes nuevos del usuario desde el cursor) y no
 * está en espera tras un fallo. La usan el chat (tras cada mensaje) y la carga de la conversación (recuperación).
 */
export function scheduleMemoryRefresh(
  session: Session,
  conv: { id: string; memoryCursor: string | null; memoryRetryAt: string | null },
  history: ChatMessage[],
  ref: string,
  opts: { deadline: number; timeZone?: string; via: "chat" | "load" },
) {
  const waiting = conv.memoryRetryAt !== null && Date.parse(conv.memoryRetryAt) > Date.now();
  if (waiting || !memoryDue(history, conv.memoryCursor).due) return false;
  after(() => refreshConversationMemory(session, conv.id, `${ref}${opts.via === "load" ? "-load" : ""}`, opts));
  return true;
}

/**
 * Modo local (sin base de datos): el navegador guarda la memoria y el cursor. Se calcula durante la petición y se
 * devuelve en la respuesta. Un fallo deja memoria y cursor como estaban: se reintenta en el siguiente mensaje.
 */
export async function updateLocalMemory(existing: string[], history: ChatMessage[], cursor: string | null, ref: string, timeZone?: string, extract: Extractor = veniceExtractor()) {
  const started = Date.now();
  const r = await computeMemory(existing, history, cursor, extract, new Date(), timeZone);
  if (r.ok === null) return null;
  const result: MemoryResult = r.ok
    ? { outcome: r.changed ? "updated" : "unchanged", facts: r.facts, cursor: r.cursor, pending: r.pending, rejected: r.rejected, overflow: r.overflow }
    : { outcome: "failed", code: r.code, pending: r.pending };
  logMemory(ref, "local", result, Date.now() - started);
  return r.ok ? { memory: r.facts, cursor: r.cursor } : null;
}
