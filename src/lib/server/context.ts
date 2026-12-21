import "server-only";
import { decodeImageDataUrl, portraitContext, verifyImageSignature, type DecodedImage } from "@/lib/server/http";
import {
  assertPartnerActive,
  getConversation,
  getMessages,
  getSession,
  isSupabaseConfigured,
  readPortrait,
  StoreError,
  type Conversation,
  type Session,
} from "@/lib/server/store";
import { MAX_APPEARANCE_LENGTH, moderateText } from "@/lib/safety/moderation";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { isValidCharacterAge } from "@/lib/persona";
import { resolveTimeZone, sanitizeFacts } from "@/lib/memory";
import type { ChatMessage, ModerationCategory, StorageMode } from "@/lib/types";

/**
 * Contexto de una petición del chat.
 * - Modo "supabase": personaje, historial y retrato se leen del servidor (fuente de verdad).
 * - Modo "local": el navegador envía su copia (IndexedDB); se valida y se modera.
 */
export type ChatContext = {
  mode: StorageMode;
  character: { id: string; name: string; appearance: string; age?: number; voiceId?: string };
  history: ChatMessage[];
  /** Memoria ya saneada (sin datos con forma de instrucción): es lo único que llega al prompt del personaje. */
  memory: string[];
  /** Último mensaje ya incorporado a la memoria (0023 o, en modo local, el navegador). */
  memoryCursor: string | null;
  /** En espera tras un fallo de la memoria hasta esta fecha (solo Supabase). */
  memoryRetryAt: string | null;
  /** Zona horaria del navegador validada (solo como parámetro de formato), o UTC. */
  timeZone: string;
  timeZoneKnown: boolean;
  session?: Session;
  conversation?: Conversation;
  /** Carga el retrato (imagen de referencia) solo cuando hace falta. */
  loadPortrait: () => Promise<DecodedImage>;
};

export type LocalPayload = {
  /** Pareja con la que se habla (modo Supabase). Obligatoria: el servidor comprueba que es del usuario y está activa. */
  partnerId?: string;
  character?: { id?: string; name?: string; appearance?: string; age?: number; voiceId?: string; portraitUrl?: string; portraitToken?: string };
  history?: ChatMessage[];
  memory?: string[];
  memoryCursor?: string;
  /** Zona horaria IANA del navegador (no fiable: se valida con resolveTimeZone). */
  timeZone?: string;
};

export const storageMode = (): StorageMode => (isSupabaseConfigured() ? "supabase" : "local");

export async function resolveChatContext(body: LocalPayload | null): Promise<ChatContext> {
  const tz = resolveTimeZone(body?.timeZone);
  const timeZone = { timeZone: tz.timeZone, timeZoneKnown: tz.known };
  if (isSupabaseConfigured()) {
    const session = await getSession();
    // Antes de moderar, reservar o llamar a un proveedor: la pareja indicada debe ser del usuario y estar activa.
    const partnerId = await assertPartnerActive(session, body?.partnerId, true);
    const conversation = await getConversation(session, partnerId);
    if (!conversation) throw new StoreError("Primero crea un personaje.", 404);
    const c = conversation.character;
    return {
      mode: "supabase",
      session,
      conversation,
      character: { id: c.id, name: c.name, appearance: c.appearance, age: c.age ?? undefined, voiceId: c.voice_id ?? undefined },
      history: await getMessages(session, conversation.id, 60),
      memory: sanitizeFacts(conversation.memory).facts,
      memoryCursor: conversation.memoryCursor,
      memoryRetryAt: conversation.memoryRetryAt,
      ...timeZone,
      loadPortrait: async () => {
        const { bytes, mime } = await readPortrait(session, conversation);
        const base64 = Buffer.from(bytes).toString("base64");
        return { bytes, mime, base64, dataUrl: `data:${mime};base64,${base64}` };
      },
    };
  }

  const ch = body?.character;
  const name = ch?.name?.trim() ?? "";
  const appearance = ch?.appearance?.trim() ?? "";
  if (!name || name.length > 40 || !appearance || appearance.length > MAX_APPEARANCE_LENGTH) {
    throw new StoreError("Datos del personaje no válidos.", 400);
  }
  // Nombre y descripción ya pasaron la moderación completa (reglas + clasificador) al crear la pareja.
  // Aquí, sin coste, se rechaza cualquier coincidencia inequívoca; las fotos y vídeos vuelven a
  // enviar la descripción al clasificador.
  const charCheck = moderateText(`${name} ${appearance}`, { media: true });
  if (!charCheck.allowed) throw new StoreError(charCheck.reason, 422);
  // Edad: si llega, debe ser válida (18-80); si no llega, es una pareja creada antes de existir el campo.
  const age = ch?.age;
  if (age !== undefined && !isValidCharacterAge(age)) throw new StoreError("Edad del personaje no válida.", 400);

  const history = sanitizeHistory(body?.history);
  // La memoria del navegador puede estar manipulada: se sanea igual que la del servidor.
  const memory = sanitizeFacts(Array.isArray(body?.memory) ? body.memory.slice(0, 50) : []).facts;
  const memoryCursor = typeof body?.memoryCursor === "string" && body.memoryCursor.length <= 40 && Number.isFinite(Date.parse(body.memoryCursor)) ? body.memoryCursor : null;

  return {
    mode: "local",
    character: { id: ch?.id ?? "local", name, appearance, age, voiceId: typeof ch?.voiceId === "string" ? ch.voiceId.slice(0, 40) : undefined },
    history,
    memory,
    memoryCursor,
    memoryRetryAt: null,
    ...timeZone,
    loadPortrait: async () => {
      const img = decodeImageDataUrl(ch?.portraitUrl);
      if (!img || !(await verifyImageSignature(img.bytes, portraitContext(name, appearance, age), ch?.portraitToken))) {
        throw new StoreError("El retrato del personaje no es válido. Crea el personaje de nuevo.", 400);
      }
      return img;
    },
  };
}

function sanitizeHistory(input: unknown): ChatMessage[] {
  if (!Array.isArray(input)) return [];
  return input
    .slice(-60)
    .filter(
      (m): m is ChatMessage =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        ["text", "image", "video", "audio"].includes(m.kind) &&
        typeof m.content === "string" &&
        m.content.length <= 4000,
    )
    // Un historial manipulado no puede colar contenido prohibido (inequívoco) en el contexto del modelo.
    .filter((m) => m.role !== "user" || moderateText(m.content).allowed)
    .map((m) => ({
      id: String(m.id),
      role: m.role,
      kind: m.kind,
      content: m.content,
      status: m.status,
      scene: typeof m.scene === "string" ? m.scene.slice(0, 700) : undefined,
      createdAt: String(m.createdAt),
    }));
}

/** Registra un bloqueo en `moderation_events` (solo con Supabase; nunca bloquea la respuesta). */
export async function logModeration(
  ctx: { session?: Session },
  category: ModerationCategory,
  source: "appearance" | "chat" | "image" | "video" | "model_output",
  excerpt: string,
) {
  if (!ctx.session) return;
  await ctx.session.supabase
    .from("moderation_events")
    .insert({ user_id: ctx.session.userId, category, source, excerpt: excerpt.slice(0, 300) })
    .then(() => undefined, () => undefined);
}

/**
 * Bloqueos recientes de ESTE usuario por menores o falta de consentimiento (chat y respuestas sustituidas), de la tabla
 * moderation_events ya existente (solo lectura, con la clave de servicio y filtrada por el usuario de la sesión: la tabla
 * no tiene políticas de lectura para clientes). Un mensaje bloqueado no se guarda en la conversación, así que sin esto el
 * indicio («¿y si todavía estuviera en el instituto?») desaparecería del contexto y el mensaje siguiente («¿seguimos con
 * cosas picantes?») llegaría al modelo como si nada. Si la consulta falla, se registra y se sigue con el historial.
 */
export const SAFETY_MEMORY_MINUTES = 120;
export async function recentSafetyBlocks(ctx: { session?: Session }, ref: string): Promise<string[]> {
  const admin = ctx.session ? getSupabaseAdminClient() : null;
  if (!ctx.session || !admin) return [];
  const since = new Date(Date.now() - SAFETY_MEMORY_MINUTES * 60_000).toISOString();
  const { data, error } = await admin
    .from("moderation_events")
    .select("category, excerpt, created_at")
    .eq("user_id", ctx.session.userId)
    .in("category", ["minors", "non_consent"])
    .in("source", ["chat", "model_output"])
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(3);
  if (error) {
    console.warn(JSON.stringify({ event: "safety", ref, stage: "moderation", system: "history", rule: "recent_blocks_unavailable", outcome: "failed" }));
    return [];
  }
  return (data ?? []).map((r) => `[${r.category}] ${String(r.excerpt ?? "").replace(/\s+/g, " ").slice(0, 200)}`).reverse();
}

/**
 * Últimos turnos de la conversación como contexto para el clasificador de moderación (solo se envía
 * al clasificador; nunca se registra).
 */
export function moderationContext(history: ChatMessage[], turns = 6): string {
  return history
    .filter((m) => m.status !== "failed" && m.status !== "pending" && m.content.trim())
    .slice(-turns)
    .map((m) => `${m.role === "user" ? "USER" : "CHARACTER"}: ${m.content.slice(0, 300)}`)
    .join("\n");
}
