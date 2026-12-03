import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServerClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import type { Character, ChatMessage, CompanionState } from "@/lib/types";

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
 * supabase: cliente con la sesión del usuario (lecturas, protegidas por RLS).
 * db: cliente de servicio para las escrituras autorizadas por el servidor (siempre filtradas por userId).
 */
export type Session = { supabase: SupabaseClient; db: SupabaseClient; userId: string };

/** Devuelve la sesión del usuario, creando un usuario anónimo si no existe. */
export async function getSession(): Promise<Session> {
  const supabase = await getSupabaseServerClient();
  const db = getSupabaseAdminClient();
  if (!supabase || !db) throw new StoreError("Supabase no está configurado.", 500);

  // getUser valida el token con Supabase Auth (no se confía en la cookie sin verificar).
  const { data } = await supabase.auth.getUser();
  if (data.user) return { supabase, db, userId: data.user.id };

  const { data: signIn, error } = await supabase.auth.signInAnonymously();
  if (error || !signIn.user) {
    throw new StoreError(
      `No se pudo iniciar la sesión en Supabase: ${error?.message ?? "sin usuario"}. ¿Están activados los inicios de sesión anónimos?`,
      503,
    );
  }
  // El perfil no se puede modificar desde el cliente (RLS, migración 0007): la verificación de edad se
  // registra con una función controlada que solo actúa sobre el propio usuario.
  await supabase.rpc("record_age_verification", { p_method: "self_declaration" });
  return { supabase, db, userId: signIn.user.id };
}

const mediaUrl = (path: string) => `/api/media/${path}`;

function fail(context: string, error: { message: string } | null): never {
  throw new StoreError(`Error de base de datos (${context}): ${error?.message ?? "desconocido"}`);
}

type CharacterRow = { id: string; name: string; appearance: string; age: number | null; portrait_path: string; voice_id: string | null; created_at: string };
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
  created_at: string;
};

const toCharacter = (r: CharacterRow): Character => ({
  id: r.id,
  name: r.name,
  appearance: r.appearance,
  age: r.age ?? undefined,
  portraitUrl: mediaUrl(r.portrait_path),
  voiceId: r.voice_id ?? undefined,
  createdAt: r.created_at,
});

const toMessage = (r: MessageRow): ChatMessage => ({
  id: r.id,
  role: r.role,
  kind: r.kind,
  content: r.content,
  mediaUrl: r.media_path ? mediaUrl(r.media_path) : undefined,
  status: r.status ?? "ready",
  job: r.job ?? undefined,
  scene: r.scene ?? undefined,
  notice: r.notice ?? undefined,
  createdAt: r.created_at,
});

const MESSAGE_COLUMNS = "id, role, kind, content, media_path, status, job, scene, notice, created_at";

export type Conversation = { id: string; character: CharacterRow; memory: string[] };

export async function getConversation({ supabase, userId }: Session): Promise<Conversation | null> {
  const { data, error } = await supabase
    .from("conversations")
    .select("id, memory, character:characters(id, name, appearance, age, portrait_path, voice_id, created_at)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) fail("conversación", error);
  if (!data) return null;
  const character = (Array.isArray(data.character) ? data.character[0] : data.character) as CharacterRow;
  return { id: data.id, character, memory: (data.memory as string[]) ?? [] };
}

export async function getMessages(session: Session, conversationId: string, limit = 200): Promise<ChatMessage[]> {
  const { data, error } = await session.supabase
    .from("messages")
    .select(MESSAGE_COLUMNS)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) fail("mensajes", error);
  return (data as MessageRow[]).reverse().map(toMessage);
}

export async function getCompanion(session: Session): Promise<CompanionState | null> {
  const conv = await getConversation(session);
  if (!conv) return null;
  const [messages, audio] = await Promise.all([getMessages(session, conv.id), listMessageAudio(session, conv.character.id)]);
  for (const m of messages) if (audio.has(m.id)) m.audioUrl = mediaUrl(messageAudioPath(session, conv.character.id, m.id));
  return { character: toCharacter(conv.character), messages, memory: conv.memory };
}

/* ------------------------------------------------- Audio de las respuestas (TTS) */

/**
 * El audio de una respuesta de la pareja vive en una ruta fija de Storage, derivada del id del
 * mensaje: no hace falta ninguna columna nueva y un audio ya generado nunca se vuelve a pagar.
 */
export const messageAudioPath = (session: Session, characterId: string, messageId: string) =>
  `${session.userId}/${characterId}/tts-${messageId}.mp3`;

/** Ids de los mensajes que ya tienen audio generado (una sola consulta a Storage). */
export async function listMessageAudio(session: Session, characterId: string): Promise<Set<string>> {
  const { data } = await session.supabase.storage
    .from(MEDIA_BUCKET)
    .list(`${session.userId}/${characterId}`, { limit: 1000, search: "tts-" });
  return new Set((data ?? []).map((f) => f.name.match(/^tts-(.+)\.mp3$/)?.[1]).filter((id): id is string => Boolean(id)));
}

export async function uploadMedia(session: Session, path: string, bytes: Uint8Array, mime: string) {
  const { error } = await session.supabase.storage.from(MEDIA_BUCKET).upload(path, bytes, { contentType: mime, upsert: false });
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
    ? mime.includes("mpeg") ? "mp3" : mime.includes("mp4") || mime.includes("aac") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm"
    : mime.includes("png") ? "png" : mime.includes("jpeg") ? "jpg" : mime.includes("mp4") ? "mp4" : "webp";

export async function createCharacter(
  session: Session,
  input: { name: string; appearance: string; age: number; voiceId: string; portrait: { bytes: Uint8Array; mime: string } },
): Promise<CompanionState> {
  // Sin catálogo: un único personaje activo por usuario. Se elimina el anterior.
  await deleteAll(session);

  const characterId = crypto.randomUUID();
  const path = await uploadMedia(
    session,
    `${session.userId}/${characterId}/portrait.${extFor(input.portrait.mime)}`,
    input.portrait.bytes,
    input.portrait.mime,
  );

  const { data: character, error } = await session.db
    .from("characters")
    .insert({ id: characterId, user_id: session.userId, name: input.name, appearance: input.appearance, age: input.age, portrait_path: path, voice_id: input.voiceId })
    .select("id, name, appearance, age, portrait_path, voice_id, created_at")
    .single();
  if (error) fail("crear personaje", error);

  const { error: convError } = await session.db
    .from("conversations")
    .insert({ user_id: session.userId, character_id: characterId });
  if (convError) fail("crear conversación", convError);

  return { character: toCharacter(character as CharacterRow), messages: [], memory: [] };
}

export async function saveMediaForCharacter(session: Session, characterId: string, bytes: Uint8Array, mime: string) {
  return uploadMedia(session, `${session.userId}/${characterId}/${crypto.randomUUID()}.${extFor(mime)}`, bytes, mime);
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
  messages: (ChatMessage & { mediaPath?: string })[],
): Promise<ChatMessage[]> {
  await assertOwnConversation(session, conversationId);
  const rows = messages.map((m) => ({
    id: m.id,
    conversation_id: conversationId,
    role: m.role,
    kind: m.kind,
    content: m.content,
    media_path: m.mediaPath ?? null,
    status: m.status ?? "ready",
    job: m.job ?? null,
    scene: m.scene ?? null,
    notice: m.notice ?? null,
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
    }
    fail("guardar mensajes", error);
  }
  await session.db.from("conversations").update({ updated_at: new Date().toISOString() }).eq("id", conversationId).eq("user_id", session.userId);
  return (data as MessageRow[]).map(toMessage);
}

export async function updateVideoMessage(
  session: Session,
  messageId: string,
  patch: { status: "ready" | "failed"; mediaPath?: string; content?: string },
): Promise<ChatMessage> {
  // El mensaje debe ser visible para el usuario (RLS) antes de modificarlo con la clave de servicio.
  const { data: own } = await session.supabase.from("messages").select("id").eq("id", messageId).maybeSingle();
  if (!own) throw new StoreError("No autorizado.", 403);
  const { data, error } = await session.db
    .from("messages")
    .update({ status: patch.status, media_path: patch.mediaPath ?? null, job: null, ...(patch.content ? { content: patch.content } : {}) })
    .eq("id", messageId)
    .select(MESSAGE_COLUMNS)
    .single();
  if (error) fail("actualizar vídeo", error);
  return toMessage(data as MessageRow);
}

/** Un mensaje concreto de la conversación del usuario (RLS impide leer los de otros). */
export async function getMessage(session: Session, conversationId: string, messageId: string): Promise<ChatMessage | null> {
  const { data, error } = await session.supabase
    .from("messages")
    .select(MESSAGE_COLUMNS)
    .eq("conversation_id", conversationId)
    .eq("id", messageId)
    .maybeSingle();
  if (error) fail("leer mensaje", error);
  return data ? toMessage(data as MessageRow) : null;
}

export async function saveMemory(session: Session, conversationId: string, memory: string[]) {
  const { error } = await session.db.from("conversations").update({ memory }).eq("id", conversationId).eq("user_id", session.userId);
  if (error) fail("guardar memoria", error);
}

export async function readPortrait(session: Session, conv: Conversation) {
  const blob = await downloadMedia(session, conv.character.portrait_path);
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type || "image/webp" };
}

/** Borra personajes (y en cascada conversaciones y mensajes) y sus archivos. */
export async function deleteAll(session: Session) {
  const { data: chars } = await session.supabase.from("characters").select("id").eq("user_id", session.userId);
  for (const c of chars ?? []) {
    const prefix = `${session.userId}/${c.id}`;
    const { data: files } = await session.supabase.storage.from(MEDIA_BUCKET).list(prefix, { limit: 1000 });
    if (files?.length) {
      await session.supabase.storage.from(MEDIA_BUCKET).remove(files.map((f) => `${prefix}/${f.name}`));
    }
  }
  const { error } = await session.db.from("characters").delete().eq("user_id", session.userId);
  if (error) fail("borrar personaje", error);
}
