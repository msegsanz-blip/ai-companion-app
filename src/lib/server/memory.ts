import "server-only";
import { chatCompletion } from "@/lib/venice/client";
import { veniceModels } from "@/lib/venice/config";
import { getMessages, type Session } from "@/lib/server/store";
import {
  computeMemory,
  EXTRACTION_MAX_TOKENS,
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
export const veniceExtractor: Extractor = (messages) =>
  chatCompletion({ model: veniceModels.moderation, temperature: 0.2, maxTokens: EXTRACTION_MAX_TOKENS, responseFormat: MEMORY_SCHEMA, messages });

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

/** Supabase: se ejecuta DESPUÉS de responder (after), sin añadir latencia. Nunca lanza. */
export async function refreshConversationMemory(session: Session, conversationId: string, ref: string, extract: Extractor = veniceExtractor) {
  const started = Date.now();
  const r = await refreshMemory(supabaseMemoryPort(session, conversationId), extract).catch((): MemoryResult => ({ outcome: "failed", code: "internal" }));
  logMemory(ref, "supabase", r, Date.now() - started);
  return r;
}

/**
 * Modo local (sin base de datos): el navegador guarda la memoria y el cursor. Se calcula durante la petición y se
 * devuelve en la respuesta. Un fallo deja memoria y cursor como estaban: se reintenta en el siguiente mensaje.
 */
export async function updateLocalMemory(existing: string[], history: ChatMessage[], cursor: string | null, ref: string, extract: Extractor = veniceExtractor) {
  const started = Date.now();
  const r = await computeMemory(existing, history, cursor, extract, new Date());
  if (r.ok === null) return null;
  const result: MemoryResult = r.ok
    ? { outcome: r.changed ? "updated" : "unchanged", facts: r.facts, cursor: r.cursor, pending: r.pending, rejected: r.rejected, overflow: r.overflow }
    : { outcome: "failed", code: r.code, pending: r.pending };
  logMemory(ref, "local", result, Date.now() - started);
  return r.ok ? { memory: r.facts, cursor: r.cursor } : null;
}
