import "server-only";
import { stripSpeechTags } from "@/lib/voice/speech-tags";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServerClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import type { Character, ChatMessage, CompanionState, ContentOffer, OfferKind } from "@/lib/types";
import { recordProvenance } from "@/lib/server/provenance";

/**
 * Persistencia en Supabase (Postgres + Storage).
 *
 * - Cada navegador obtiene un usuario anónimo de Supabase Auth (cookie httpOnly),
 *   de modo que las políticas RLS aíslan los datos de cada usuario.
 * - Las imágenes y vídeos se guardan en el bucket privado `media` bajo
 *   `<user_id>/<character_id>/...` y se sirven a través de /api/media/...
 *
 * Si Supabase no está configurado, las rutas trabajan en modo local y el
 * navegador guarda los datos en IndexedDB (ver src/lib/client/store.ts).
 */

export const MEDIA_BUCKET = "media";
export { isSupabaseConfigured };

export class StoreError extends Error {
  constructor(message: string, public status = 500) {
    super(message);
  }
}

/**
 * El mensaje del usuario ya lo guardó OTRA petición simultánea (mismo id, otra respuesta). No es un fallo: quien llama
 * devuelve lo guardado por la otra petición en lugar de un error 500.
 */
export class DuplicateMessageError extends StoreError {
  constructor() {
    super("Este mensaje ya se está guardando.", 409);
  }
}

/**
 * supabase: cliente con la sesión del usuario (lecturas, protegidas por RLS).
 * db: cliente de servicio para las escrituras autorizadas por el servidor (siempre filtradas por userId).
 */
export type Session = { supabase: SupabaseClient; db: SupabaseClient; userId: string };

/**
 * Sesión del usuario autenticado (Supabase Auth: correo con código, Google; Apple cuando se active).
 * Ya no se crean usuarios anónimos: sin sesión válida, la petición se rechaza y el cliente va a /acceder.
 */
export async function getSession(): Promise<Session> {
  const supabase = await getSupabaseServerClient();
  const db = getSupabaseAdminClient();
  if (!supabase || !db) throw new StoreError("Supabase no está configurado.", 500);
  // getUser valida el token con Supabase Auth (no se confía en la cookie sin verificar).
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new StoreError("Inicia sesión para continuar.", 401);
  return { supabase, db, userId: data.user.id };
}

const mediaUrl = (path: string) => `/api/media/${path}`;

function fail(context: string, error: { message: string } | null): never {
  throw new StoreError(`Error de base de datos (${context}): ${error?.message ?? "desconocido"}`);
}

type CharacterRow = {
  id: string;
  name: string;
  appearance: string;
  age: number | null;
  portrait_path: string;
  voice_id: string | null;
  identity?: Character["identity"] | null;
  created_at: string;
  active?: boolean;
  last_used_at?: string;
};
const CHARACTER_COLUMNS = "id, name, appearance, age, portrait_path, voice_id, identity, created_at, active, last_used_at";
type MessageRow = {
  id: string;
  role: ChatMessage["role"];
  kind: ChatMessage["kind"];
  content: string;
  media_path: string | null;
  status: ChatMessage["status"] | null;
  job: string | null;
  scene: string | null;
  notice: ChatMessage["notice"] | null;
  media_item_id: string | null;
  created_at: string;
};

const toCharacter = (r: CharacterRow): Character => ({
  id: r.id,
  name: r.name,
  appearance: r.appearance,
  age: r.age ?? undefined,
  portraitUrl: mediaUrl(r.portrait_path),
  voiceId: r.voice_id ?? undefined,
  identity: r.identity ?? undefined,
  createdAt: r.created_at,
});

/**
 * Audio bloqueado de xAI: su fila guarda el texto que se locutará con las etiquetas de expresión (variante 3), para
 * que al desbloquearlo suene igual que una nota incluida. Toda lectura de la app (chat, historial del modelo, memoria,
 * respuestas al navegador) recibe el texto SIN etiquetas, con las mismas palabras; solo `getLockedSpeech` lee la
 * versión con etiquetas. Mensajes sin etiquetas (anteriores o de Gemini): sin cambios.
 */
const lockedAudioRow = (r: Pick<MessageRow, "status" | "kind" | "role">) => r.status === "locked" && r.kind === "text" && r.role === "assistant";

const toMessage = (r: MessageRow): ChatMessage => ({
  id: r.id,
  role: r.role,
  kind: r.kind,
  content: lockedAudioRow(r) ? stripSpeechTags(r.content) : r.content,
  mediaUrl: r.media_path ? mediaUrl(r.media_path) : undefined,
  status: r.status ?? "ready",
  job: r.job ?? undefined,
  scene: r.scene ?? undefined,
  notice: r.notice ?? undefined,
  // Contenido protegido: siempre a través de /api/media/item, que decide vista previa u original.
  ...(r.media_item_id ? { mediaItemId: r.media_item_id, mediaUrl: `/api/media/item/${r.media_item_id}` } : {}),
  createdAt: r.created_at,
});

/**
 * Audio de la pareja aún bloqueado (mensaje de texto en estado 'locked', con su tarjeta «audio»): el texto que se
 * locutará al desbloquearlo NO se envía al navegador. El servidor lo conserva para la conversación, la memoria y la
 * síntesis. Usar en toda respuesta que lleve mensajes al navegador.
 */
export const isLockedAudio = (m: Pick<ChatMessage, "status" | "kind" | "role">) => m.status === "locked" && m.kind === "text" && m.role === "assistant";
export const forBrowser = (messages: ChatMessage[]): ChatMessage[] => messages.map((m) => (isLockedAudio(m) ? { ...m, content: "" } : m));

/** Marca qué mensajes tienen contenido bloqueado (lectura con la sesión del usuario: RLS). */
async function withLockState(session: Session, messages: ChatMessage[]): Promise<ChatMessage[]> {
  // Las dos consultas son independientes: en paralelo (una espera de red en lugar de dos).
  const [legacy, offers] = await Promise.all([withLegacyLocks(session, messages), pendingOffers(session, messages)]);
  return offers.size ? legacy.map((m) => (offers.has(m.id) ? { ...m, offer: offers.get(m.id) } : m)) : legacy;
}

/** Fotos de prueba difuminadas anteriores a 0030 (media_items.locked): siguen desbloqueándose con billing_unlock. */
async function withLegacyLocks(session: Session, messages: ChatMessage[]): Promise<ChatMessage[]> {
  const ids = messages.map((m) => m.mediaItemId).filter((id): id is string => Boolean(id));
  if (!ids.length) return messages;
  const { data } = await session.supabase.from("media_items").select("id, locked").in("id", ids);
  const locked = new Map((data ?? []).map((r: { id: string; locked: boolean }) => [r.id, r.locked]));
  return messages.map((m) => (m.mediaItemId ? { ...m, locked: locked.get(m.mediaItemId) ?? true } : m));
}

/**
 * Tarjetas pendientes (0030) de los mensajes de la pareja: se leen con la sesión del usuario (RLS: solo las suyas). Una
 * tarjeta entregada no se adjunta (el mensaje ya muestra el contenido real).
 */
async function pendingOffers(session: Session, messages: ChatMessage[]): Promise<Map<string, ContentOffer>> {
  const ids = messages.filter((m) => m.role === "assistant" && (m.status === "locked" || m.kind === "text")).map((m) => m.id);
  const offers = new Map<string, ContentOffer>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await session.supabase.from("content_offers").select("id, message_id, kind, status").in("message_id", ids.slice(i, i + 200)).neq("status", "delivered");
    if (error) return new Map(); // sin la tabla (base de datos anterior a 0030) no hay tarjetas que mostrar
    for (const r of (data ?? []) as { id: string; message_id: string; kind: OfferKind; status: ContentOffer["status"] }[]) {
      offers.set(r.message_id, { id: r.id, kind: r.kind, status: r.status });
    }
  }
  return offers;
}

const MESSAGE_COLUMNS = "id, role, kind, content, media_path, status, job, scene, notice, media_item_id, created_at";

/** memoryCursor/memoryRetryAt: estado de la memoria (0023); el contenido se sanea al usarlo (src/lib/memory). */
export type Conversation = { id: string; character: CharacterRow; memory: string[]; memoryCursor: string | null; memoryRetryAt: string | null };
const CONVERSATION_COLUMNS = `id, memory, memory_cursor, memory_retry_at, character:characters(${CHARACTER_COLUMNS})`;
type ConversationRow = { id: string; memory: unknown; memory_cursor: string | null; memory_retry_at: string | null; character: CharacterRow | CharacterRow[] };
const toConversation = (r: ConversationRow): Conversation => ({
  id: r.id,
  character: (Array.isArray(r.character) ? r.character[0] : r.character) as CharacterRow,
  memory: Array.isArray(r.memory) ? (r.memory as string[]) : [],
  memoryCursor: r.memory_cursor ?? null,
  memoryRetryAt: r.memory_retry_at ?? null,
});

/**
 * Conversación de UNA pareja concreta del usuario. Nunca «la más reciente»: siempre se indica la pareja, y la
 * consulta filtra por usuario y pareja (además de RLS). El estado activo se comprueba aparte (partnerAccess).
 */
export async function getConversation({ supabase, userId }: Session, characterId: string): Promise<Conversation | null> {
  if (!isUuid(characterId)) return null;
  const { data, error } = await supabase
    .from("conversations")
    .select(CONVERSATION_COLUMNS)
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .maybeSingle();
  if (error) fail("conversación", error);
  return data ? toConversation(data as unknown as ConversationRow) : null;
}

export async function getMessages(session: Session, conversationId: string, limit = 200): Promise<ChatMessage[]> {
  const { data, error } = await session.supabase
    .from("messages")
    .select(MESSAGE_COLUMNS)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) fail("mensajes", error);
  return withLockState(session, (data as MessageRow[]).reverse().map(toMessage));
}

export async function getCompanion(session: Session, characterId: string): Promise<CompanionState | null> {
  return (await loadCompanion(session, characterId))?.state ?? null;
}

/** Estado de la pareja y su conversación (con el estado de la memoria, para recuperar actualizaciones pendientes). */
export async function loadCompanion(session: Session, characterId: string): Promise<{ state: CompanionState; conversation: Conversation } | null> {
  // El audio ya generado se lista a la vez que se busca la conversación (solo depende de la pareja y del usuario).
  const [conv, audio] = await Promise.all([getConversation(session, characterId), isUuid(characterId) ? listMessageAudio(session, characterId) : new Map<string, "mp3" | "wav">()]);
  if (!conv) return null;
  const messages = await getMessages(session, conv.id);
  for (const m of messages) {
    const ext = audio.get(m.id);
    if (ext) m.audioUrl = mediaUrl(messageAudioPath(session, conv.character.id, m.id, ext));
  }
  return { state: { character: toCharacter(conv.character), messages, memory: conv.memory }, conversation: conv };
}

/* ------------------------------------------------- Audio de las respuestas (TTS) */

/**
 * El audio de una respuesta de la pareja vive en una ruta fija de Storage, derivada del id del
 * mensaje: no hace falta ninguna columna nueva y un audio ya generado nunca se vuelve a pagar.
 * La extensión sigue el formato real del audio: WAV (Gemini 3.8 Flash TTS) o MP3 (notas anteriores).
 */
export const messageAudioPath = (session: Session, characterId: string, messageId: string, ext: "mp3" | "wav" = "mp3") =>
  `${session.userId}/${characterId}/tts-${messageId}.${ext}`;

/** Audio ya generado por mensaje → su extensión (una sola consulta a Storage). */
export async function listMessageAudio(session: Session, characterId: string): Promise<Map<string, "mp3" | "wav">> {
  const { data } = await session.supabase.storage
    .from(MEDIA_BUCKET)
    .list(`${session.userId}/${characterId}`, { limit: 1000, search: "tts-" });
  const out = new Map<string, "mp3" | "wav">();
  for (const f of data ?? []) {
    const m = f.name.match(/^tts-(.+)\.(mp3|wav)$/);
    if (m) out.set(m[1], m[2] as "mp3" | "wav");
  }
  return out;
}

/**
 * Solo el servidor escribe en Storage (0020: el usuario ya no puede subir ni borrar en su carpeta). Se sube con la
 * clave de servicio, siempre dentro de la carpeta del propio usuario y sin sobrescribir (upsert: false).
 */
export async function uploadMedia(session: Session, path: string, bytes: Uint8Array, mime: string) {
  if (!path.startsWith(`${session.userId}/`) || path.split("/").some((p) => p === "" || p === "." || p === "..")) {
    throw new StoreError("Ruta de archivo no válida.", 400);
  }
  const { error } = await session.db.storage.from(MEDIA_BUCKET).upload(path, bytes, { contentType: mime, upsert: false });
  if (error) throw new StoreError(`No se pudo guardar el archivo en Supabase Storage: ${error.message}`);
  return path;
}

/**
 * URL firmada y temporal de Supabase Storage: el navegador descarga el archivo
 * directamente, sin pasar por la función (evita el límite de ~4,5 MB de Vercel).
 */
export async function signedMediaUrl(session: Session, path: string, expiresIn = 3600) {
  if (!path.startsWith(`${session.userId}/`)) throw new StoreError("No autorizado.", 403);
  const { data, error } = await session.supabase.storage.from(MEDIA_BUCKET).createSignedUrl(path, expiresIn);
  if (error || !data) throw new StoreError("Archivo no encontrado.", 404);
  return data.signedUrl;
}

export async function downloadMedia(session: Session, path: string) {
  if (!path.startsWith(`${session.userId}/`)) throw new StoreError("No autorizado.", 403);
  const { data, error } = await session.supabase.storage.from(MEDIA_BUCKET).download(path);
  if (error || !data) throw new StoreError("Archivo no encontrado.", 404);
  return data;
}

const extFor = (mime: string) =>
  mime.startsWith("audio/")
    ? mime.includes("mpeg") ? "mp3" : mime.includes("wav") ? "wav" : mime.includes("mp4") || mime.includes("aac") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm"
    : mime.includes("png") ? "png" : mime.includes("jpeg") ? "jpg" : mime.includes("mp4") ? "mp4" : "webp";

export async function createCharacter(
  session: Session,
  input: { name: string; appearance: string; age: number; voiceId: string; identity: NonNullable<Character["identity"]>; portrait: { bytes: Uint8Array; mime: string } },
): Promise<CompanionState> {
  // Comprobación previa (sin subir nada si no hay hueco). La definitiva es atómica en partner_create.
  const before = await rpcText(session, "partner_can_create", {});
  if (before !== "allowed") throw partnerLimitError(before);

  const characterId = crypto.randomUUID();
  const path = await uploadMedia(
    session,
    `${session.userId}/${characterId}/portrait.${extFor(input.portrait.mime)}`,
    input.portrait.bytes,
    input.portrait.mime,
  );

  let outcome: string;
  try {
    outcome = await rpcText(session, "partner_create", {
      p_id: characterId,
      p_name: input.name,
      p_appearance: input.appearance,
      p_age: input.age,
      p_portrait_path: path,
      p_voice_id: input.voiceId,
      p_identity: input.identity,
    });
  } catch (e) {
    await session.db.storage.from(MEDIA_BUCKET).remove([path]).catch(() => undefined);
    throw e;
  }
  if (outcome !== "created") {
    // Otra petición simultánea ocupó el hueco: no queda ningún archivo huérfano.
    await session.db.storage.from(MEDIA_BUCKET).remove([path]).catch(() => undefined);
    if (outcome === "invalid_identity") throw new StoreError("Elige la identidad de tu pareja.", 400);
    throw partnerLimitError(outcome);
  }
  // Procedencia del retrato (0021), en paralelo con la lectura de la pareja: sin espera añadida. El retrato llega
  // firmado por el servidor, que solo lo firma tras superar la moderación y el control de edad (companion/portrait).
  const [, { data: character, error }] = await Promise.all([
    recordProvenance(session, { characterId, source: "portrait", bucket: MEDIA_BUCKET, path, bytes: input.portrait.bytes, mime: input.portrait.mime }),
    session.supabase.from("characters").select(CHARACTER_COLUMNS).eq("id", characterId).single(),
  ]);
  if (error) fail("leer personaje", error);
  return { character: toCharacter(character as CharacterRow), messages: [], memory: [] };
}

/* ------------------------------------------------------------------------------ Varias parejas */

export const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

async function rpcText(session: Session, fn: string, args: Record<string, unknown>): Promise<string> {
  const { data, error } = await session.db.rpc(fn, { p_user: session.userId, ...args });
  if (error) {
    console.info(JSON.stringify({ event: "partners", fn, outcome: "error", code: error.code }));
    throw new StoreError("No se pudo comprobar tus parejas. Inténtalo de nuevo.", 503);
  }
  return data as string;
}

export class PartnerError extends StoreError {
  code: string;
  constructor(message: string, status: number, code: string) {
    super(message, status);
    this.code = code;
  }
}

export function partnerLimitError(outcome: string): PartnerError {
  if (outcome === "account_limit") {
    return new PartnerError("Has alcanzado el máximo de parejas de tu plan. Para crear otra, elimina una de las actuales.", 409, "account_limit");
  }
  return new PartnerError("Tu plan no permite más parejas activas. Cambia de plan para crear otra.", 409, "plan_limit");
}

export type PartnerSummary = {
  id: string;
  name: string;
  appearance: string;
  age?: number;
  voiceId?: string;
  identity?: Character["identity"];
  portraitUrl: string;
  /** Se puede conversar con ella ahora (status === "active"). */
  active: boolean;
  /**
   * active: con interacción · not_selected: conservada, sin interacción hasta cambiar la elección o el plan ·
   * selection_required: hay más parejas que las permitidas y el usuario aún no ha elegido (nunca se elige solo).
   */
  status: "active" | "not_selected" | "selection_required";
  lastUsedAt: string;
  createdAt: string;
};
export type PartnersState = {
  partners: PartnerSummary[];
  /** Parejas con interacción que permite la situación actual (plan, prueba o solo créditos). */
  planLimit: number;
  /** Parejas como máximo para poder crear otra (credits_only: no se crean). */
  accountMax: number;
  canCreate: "allowed" | "account_limit" | "plan_limit";
  /** Situación de la cuenta (0025). */
  state: "plan" | "trial" | "credits_only";
  /** Nombre del plan vigente (tabla plans, p. ej. «Premium») cuando state es "plan"; si no, null. */
  planName: string | null;
  held: number;
  activeCount: number;
  /** Hay más parejas que las permitidas y el usuario debe elegir con cuáles seguir. */
  selectionRequired: boolean;
};

/**
 * Parejas del usuario y con cuáles puede interactuar (0025). Nunca se bloquea, borra ni elige ninguna automáticamente:
 * si tiene más de las permitidas, conserva todas y elige él mismo (partner_selection).
 */
export async function listPartners(session: Session): Promise<PartnersState> {
  // Todas las lecturas a la vez (una sola espera de red): estado, situación, elección, nombres de planes y parejas.
  const [st, ent, sel, plans, chars] = await Promise.all([
    session.db.rpc("partners_state", { p_user: session.userId }),
    session.db.rpc("account_entitlement", { p_user: session.userId }),
    session.db.rpc("partners_selected", { p_user: session.userId }),
    session.db.from("plans").select("id, name"),
    session.supabase.from("characters").select(CHARACTER_COLUMNS).eq("user_id", session.userId).order("last_used_at", { ascending: false }),
  ]);
  if (st.error) fail("estado de parejas", st.error);
  if (ent.error) fail("situación de la cuenta", ent.error);
  if (sel.error) fail("parejas elegidas", sel.error);
  const s = (Array.isArray(st.data) ? st.data[0] : st.data) as { plan_limit: number; account_max: number; held: number; active_count: number };
  const e = (Array.isArray(ent.data) ? ent.data[0] : ent.data) as { state: PartnersState["state"]; plan_id?: string | null } | null;
  const state = e?.state ?? "trial";
  // Nombre del plan que da acceso ahora (account_entitlement ya aplica las reglas vigentes: cancelado hasta fin de
  // periodo, impago, etc.). Si no se puede leer, no se inventa: la pantalla muestra solo el contador.
  const planName =
    state === "plan" && e?.plan_id ? (((plans.data ?? []) as { id: string; name?: string }[]).find((p) => p.id === e.plan_id)?.name ?? null) : null;
  const selected = new Set(Array.isArray(sel.data) ? (sel.data as string[]) : []);
  const { data, error } = chars;
  if (error) fail("parejas", error);
  const over = s.held > s.plan_limit;
  const statusOf = (id: string): PartnerSummary["status"] => (!over ? "active" : selected.size === 0 ? "selection_required" : selected.has(id) ? "active" : "not_selected");
  const partners = (data as CharacterRow[]).map((r) => ({
    id: r.id,
    name: r.name,
    appearance: r.appearance,
    age: r.age ?? undefined,
    voiceId: r.voice_id ?? undefined,
    identity: r.identity ?? undefined,
    portraitUrl: mediaUrl(r.portrait_path),
    active: statusOf(r.id) === "active",
    status: statusOf(r.id),
    lastUsedAt: r.last_used_at ?? r.created_at,
    createdAt: r.created_at,
  }));
  // Las activas primero (la elegida en credits_only, por ejemplo), después por uso reciente.
  partners.sort((a, b) => Number(b.active) - Number(a.active));
  // Sin plan (prueba o solo créditos) la salida es contratar uno: plan_limit. Con plan, el máximo de la cuenta.
  const full = s.held >= s.account_max;
  const canCreate = state === "credits_only" || (state === "trial" && full) ? "plan_limit" : full ? "account_limit" : "allowed";
  return {
    partners,
    planLimit: s.plan_limit,
    accountMax: s.account_max,
    canCreate,
    state,
    planName,
    held: s.held,
    activeCount: partners.filter((p) => p.active).length,
    selectionRequired: over && selected.size === 0,
  };
}

/**
 * Comprueba en la base de datos que la pareja es del usuario y está ACTIVA. Se llama antes de moderar, reservar
 * créditos o llamar a cualquier proveedor. touch: la marca como usada.
 */
export async function assertPartnerActive(session: Session, characterId: unknown, touch = false): Promise<string> {
  if (!isUuid(characterId)) throw new PartnerError("Elige con qué pareja quieres hablar.", 400, "partner_required");
  const outcome = await rpcText(session, "partner_interactive", { p_character: characterId });
  if (outcome === "not_found") throw new PartnerError("Pareja no encontrada.", 404, "partner_not_found");
  if (outcome === "selection_required") {
    throw new PartnerError("Ahora puedes seguir con menos parejas de las que tienes. Todas se conservan: elige en «Mis parejas» con cuál quieres seguir hablando.", 409, "partner_selection_required");
  }
  if (outcome !== "active") {
    throw new PartnerError("Esta pareja se conserva, pero ahora no está entre las que has elegido para seguir hablando. Puedes cambiar tu elección en «Mis parejas» o ampliar tu plan.", 403, "partner_inactive");
  }
  if (touch) await session.db.from("characters").update({ last_used_at: new Date().toISOString() }).eq("id", characterId).eq("user_id", session.userId);
  return characterId;
}

/** El usuario elige con qué parejas sigue interactuando (0025). ok | too_many | not_found | empty. Nunca borra nada. */
export async function setActivePartners(session: Session, ids: string[]) {
  return rpcText(session, "partners_select", { p_ids: ids });
}

export async function updatePartner(
  session: Session,
  characterId: string,
  // Solo nombre y voz: la identidad y el aspecto se fijan al crear la pareja (null = sin cambios en la función SQL).
  patch: { name?: string; voiceId?: string },
) {
  return rpcText(session, "partner_update", {
    p_character: characterId,
    p_name: patch.name ?? null,
    p_appearance: null,
    p_voice_id: patch.voiceId ?? null,
    p_identity: null,
  });
}

/** Rutas de archivo bajo `prefix` (recorre subcarpetas). */
async function listFiles(session: Session, bucket: string, prefix: string): Promise<string[]> {
  const out: string[] = [];
  const pending = [prefix];
  while (pending.length) {
    const dir = pending.pop()!;
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await session.db.storage.from(bucket).list(dir, { limit: 1000, offset });
      if (error) throw new StoreError(`No se pudieron listar los archivos: ${error.message}`);
      for (const entry of data ?? []) {
        const path = `${dir}/${entry.name}`;
        if (entry.id === null) pending.push(path);
        else out.push(path);
      }
      if (!data || data.length < 1000) break;
    }
  }
  return out;
}

async function removeFiles(session: Session, bucket: string, paths: string[]) {
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await session.db.storage.from(bucket).remove(paths.slice(i, i + 100));
    if (error) throw new StoreError(`No se pudieron borrar los archivos de la pareja: ${error.message}`);
  }
}

/**
 * Elimina UNA pareja: primero sus archivos (retrato, fotos, vídeos, audios, originales bloqueados y vistas previas),
 * después la pareja con su conversación, mensajes, memoria y multimedia (en cascada). Si falla a mitad, se puede
 * repetir: lo que queda se vuelve a encontrar. Las demás parejas y la cuenta no se tocan.
 */
export async function deletePartner(session: Session, characterId: string) {
  if (!isUuid(characterId)) throw new PartnerError("Pareja no encontrada.", 404, "partner_not_found");
  const { data: own } = await session.supabase.from("characters").select("id").eq("id", characterId).eq("user_id", session.userId).maybeSingle();
  if (!own) throw new PartnerError("Pareja no encontrada.", 404, "partner_not_found");

  const { data: items, error: itemsError } = await session.db
    .from("media_items")
    .select("original_path, original_bucket, preview_path")
    .eq("user_id", session.userId)
    .eq("character_id", characterId);
  if (itemsError) fail("multimedia de la pareja", itemsError);
  const own_ = (p: string | null): p is string => Boolean(p) && p!.startsWith(`${session.userId}/`);
  const byBucket = new Map<string, string[]>();
  for (const it of (items ?? []) as { original_path: string; original_bucket: string | null; preview_path: string | null }[]) {
    const bucket = it.original_bucket ?? MEDIA_BUCKET;
    if (own_(it.original_path)) byBucket.set(bucket, [...(byBucket.get(bucket) ?? []), it.original_path]);
    if (own_(it.preview_path)) byBucket.set(MEDIA_BUCKET, [...(byBucket.get(MEDIA_BUCKET) ?? []), it.preview_path]);
  }
  const folder = await listFiles(session, MEDIA_BUCKET, `${session.userId}/${characterId}`);
  byBucket.set(MEDIA_BUCKET, [...(byBucket.get(MEDIA_BUCKET) ?? []), ...folder]);
  let files = 0;
  for (const [bucket, paths] of byBucket) {
    await removeFiles(session, bucket, [...new Set(paths)]);
    files += paths.length;
  }

  const outcome = await rpcText(session, "partner_delete", { p_character: characterId });
  if (outcome !== "deleted") throw new PartnerError("Pareja no encontrada.", 404, "partner_not_found");
  console.info(JSON.stringify({ event: "partners", op: "delete", outcome: "deleted", files }));
}

/** Conversación (y pareja) a la que pertenece un mensaje del usuario: para terminar un vídeo de la pareja correcta. */
export async function conversationForMessage(session: Session, messageId: string): Promise<Conversation | null> {
  if (!isUuid(messageId)) return null;
  const { data } = await session.supabase.from("messages").select("conversation_id").eq("id", messageId).maybeSingle();
  if (!data) return null;
  const { data: conv } = await session.supabase
    .from("conversations")
    .select(CONVERSATION_COLUMNS)
    .eq("id", (data as { conversation_id: string }).conversation_id)
    .eq("user_id", session.userId)
    .maybeSingle();
  return conv ? toConversation(conv as unknown as ConversationRow) : null;
}

export async function saveMediaForCharacter(session: Session, characterId: string, bytes: Uint8Array, mime: string) {
  return uploadMedia(session, `${session.userId}/${characterId}/${crypto.randomUUID()}.${extFor(mime)}`, bytes, mime);
}

/**
 * Mensaje ya guardado (reintento): devuelve el mensaje del usuario y la respuesta que lo siguió, o null si no existe.
 * Lectura con la sesión del usuario (RLS).
 */
export async function replayMessage(session: Session, conversationId: string, messageId: string): Promise<ChatMessage[] | null> {
  const { data: own } = await session.supabase
    .from("messages")
    .select(MESSAGE_COLUMNS)
    .eq("conversation_id", conversationId)
    .eq("id", messageId)
    .maybeSingle();
  if (!own) return null;
  const { data: next } = await session.supabase
    .from("messages")
    .select(MESSAGE_COLUMNS)
    .eq("conversation_id", conversationId)
    .eq("role", "assistant")
    .gt("created_at", (own as MessageRow).created_at)
    .order("created_at", { ascending: true })
    .limit(2);
  // La respuesta y, si la nota de voz falló, el aviso breve que la acompaña (guardado 1 ms después).
  const [answer, extra] = (next ?? []) as MessageRow[];
  const notice = answer && extra?.status === "failed" && extra.notice?.layer === "tts" && Date.parse(extra.created_at) - Date.parse(answer.created_at) <= 1000 ? [extra] : [];
  return withLockState(session, [own as MessageRow, ...(answer ? [answer, ...notice] : [])].map(toMessage));
}

/** Comprueba con la sesión del usuario (RLS) que la conversación es suya antes de escribir con la clave de servicio. */
async function assertOwnConversation(session: Session, conversationId: string) {
  const { data, error } = await session.supabase.from("conversations").select("id").eq("id", conversationId).eq("user_id", session.userId).maybeSingle();
  if (error) fail("comprobar conversación", error);
  if (!data) throw new StoreError("No autorizado.", 403);
}

export async function insertMessages(
  session: Session,
  conversationId: string,
  messages: (ChatMessage & { mediaPath?: string; storedContent?: string })[],
): Promise<ChatMessage[]> {
  await assertOwnConversation(session, conversationId);
  const rows = messages.map((m) => ({
    id: m.id,
    conversation_id: conversationId,
    role: m.role,
    kind: m.kind,
    // Solo audios bloqueados: el texto con etiquetas de expresión, que nunca sale del servidor (ver `toMessage`).
    content: m.storedContent !== undefined && lockedAudioRow({ status: m.status ?? "ready", kind: m.kind, role: m.role }) ? m.storedContent : m.content,
    media_path: m.mediaPath ?? null,
    status: m.status ?? "ready",
    job: m.job ?? null,
    scene: m.scene ?? null,
    notice: m.notice ?? null,
    media_item_id: m.mediaItemId ?? null,
    created_at: m.createdAt,
  }));
  const { data, error } = await session.db.from("messages").insert(rows).select(MESSAGE_COLUMNS);
  if (error) {
    // Reintento tras un corte de red: los mensajes ya se guardaron. Se devuelven sin duplicarlos.
    if (error.code === "23505") {
      const { data: existing, error: readError } = await session.supabase
        .from("messages")
        .select(MESSAGE_COLUMNS)
        .eq("conversation_id", conversationId)
        .in("id", rows.map((r) => r.id));
      if (!readError && existing && existing.length === rows.length) return (existing as MessageRow[]).map(toMessage);
      // Envío simultáneo del mismo mensaje: el del usuario ya está guardado, pero con la respuesta de la otra petición.
      if (!readError && existing?.some((r) => (r as MessageRow).id === rows[0].id)) throw new DuplicateMessageError();
    }
    fail("guardar mensajes", error);
  }
  await session.db.from("conversations").update({ updated_at: new Date().toISOString() }).eq("id", conversationId).eq("user_id", session.userId);
  return withLockState(session, (data as MessageRow[]).map(toMessage));
}

/**
 * Cierra un vídeo pendiente (listo o fallido). Solo pasa de «pending» a su estado final UNA vez: si otra consulta
 * simultánea ya lo cerró, no se toca y devuelve null (así un fallo tardío nunca sobrescribe un vídeo ya entregado ni
 * se guardan dos vídeos para el mismo mensaje).
 */
export async function updateVideoMessage(
  session: Session,
  messageId: string,
  patch: { status: "ready" | "failed" | "locked"; mediaPath?: string; content?: string },
): Promise<ChatMessage | null> {
  // El mensaje debe ser visible para el usuario (RLS) antes de modificarlo con la clave de servicio.
  const { data: own } = await session.supabase.from("messages").select("id").eq("id", messageId).maybeSingle();
  if (!own) throw new StoreError("No autorizado.", 403);
  const { data, error } = await session.db
    .from("messages")
    .update({ status: patch.status, media_path: patch.mediaPath ?? null, job: null, ...(patch.content ? { content: patch.content } : {}) })
    .eq("id", messageId)
    .eq("status", "pending")
    .select(MESSAGE_COLUMNS);
  if (error) fail("actualizar vídeo", error);
  const row = (data as MessageRow[] | null)?.[0];
  return row ? toMessage(row) : null;
}

/**
 * Sustituye una tarjeta bloqueada (0030) por su contenido, EN EL MISMO MENSAJE: foto lista o vídeo en cola. Solo pasa
 * de «locked» una vez; si otra petición ya lo hizo, devuelve null.
 */
export async function fulfillLockedMessage(
  session: Session,
  messageId: string,
  patch: { status: "ready" | "pending"; mediaPath?: string; content: string; scene?: string; job?: unknown },
): Promise<ChatMessage | null> {
  const { data: own } = await session.supabase.from("messages").select("id").eq("id", messageId).maybeSingle();
  if (!own) throw new StoreError("No autorizado.", 403);
  const { data, error } = await session.db
    .from("messages")
    .update({ status: patch.status, media_path: patch.mediaPath ?? null, content: patch.content, scene: patch.scene ?? null, job: patch.job ?? null })
    .eq("id", messageId)
    .eq("status", "locked")
    .select(MESSAGE_COLUMNS);
  if (error) fail("actualizar tarjeta", error);
  const row = (data as MessageRow[] | null)?.[0];
  return row ? toMessage(row) : null;
}

/** Borra un archivo propio de `media` que no llegó a usarse (p. ej. el vídeo de una consulta que perdió la carrera). */
export async function discardMedia(session: Session, path: string) {
  if (!path.startsWith(`${session.userId}/`)) return;
  await session.db.storage.from(MEDIA_BUCKET).remove([path]).catch(() => undefined);
}

/** Un mensaje concreto de la conversación del usuario (RLS impide leer los de otros). */
/**
 * Texto guardado de un audio aún bloqueado, tal cual (con las etiquetas de expresión de xAI si las tiene). Solo para
 * sintetizarlo al desbloquearlo: nunca se devuelve al navegador ni se usa como historial o memoria.
 */
export async function getLockedSpeech(session: Session, conversationId: string, messageId: string): Promise<string | null> {
  const { data } = await session.supabase
    .from("messages")
    .select("content, status, kind, role")
    .eq("conversation_id", conversationId)
    .eq("id", messageId)
    .maybeSingle();
  const row = data as Pick<MessageRow, "content" | "status" | "kind" | "role"> | null;
  return row && lockedAudioRow(row) ? row.content : null;
}

export async function getMessage(session: Session, conversationId: string, messageId: string): Promise<ChatMessage | null> {
  const { data, error } = await session.supabase
    .from("messages")
    .select(MESSAGE_COLUMNS)
    .eq("conversation_id", conversationId)
    .eq("id", messageId)
    .maybeSingle();
  if (error) fail("leer mensaje", error);
  return data ? ((await withLockState(session, [toMessage(data as MessageRow)]))[0] ?? null) : null;
}

export async function readPortrait(session: Session, conv: Conversation) {
  const blob = await downloadMedia(session, conv.character.portrait_path);
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type || "image/webp" };
}

/**
 * Guarda una foto bloqueada: original en el bucket privado `locked` (sin acceso para el usuario) y vista previa
 * difuminada en su carpeta de `media`. Nombres aleatorios e independientes: la ruta de la vista previa no revela la
 * del original. Devuelve el id de media_items.
 */
export async function saveLockedPhoto(
  session: Session,
  characterId: string,
  input: { original: { bytes: Uint8Array; mime: string }; preview: { bytes: Uint8Array; mime: string } },
): Promise<{ id: string; originalPath: string }> {
  const originalPath = `${session.userId}/${crypto.randomUUID()}.${extFor(input.original.mime)}`;
  const previewPath = `${session.userId}/${crypto.randomUUID()}.webp`;
  const up = await session.db.storage.from("locked").upload(originalPath, input.original.bytes, { contentType: input.original.mime, upsert: false });
  if (up.error) throw new StoreError("No se pudo guardar la foto.");
  await uploadMedia(session, previewPath, input.preview.bytes, input.preview.mime);
  const { data, error } = await session.db
    .from("media_items")
    .insert({ user_id: session.userId, character_id: characterId, kind: "photo", original_path: originalPath, original_bucket: "locked", preview_path: previewPath, locked: true })
    .select("id")
    .single();
  if (error || !data) fail("guardar foto bloqueada", error);
  return { id: (data as { id: string }).id, originalPath };
}
