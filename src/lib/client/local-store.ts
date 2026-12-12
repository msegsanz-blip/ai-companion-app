"use client";
/**
 * Almacenamiento en el navegador (IndexedDB) para cuando Supabase no está
 * configurado. Guarda personaje, historial, memoria, vídeos y notas de voz (Blob).
 * IndexedDB no tiene el límite de ~5 MB de localStorage, así que admite imágenes.
 */
import type { Character, ChatMessage, CompanionState } from "@/lib/types";

const DB_NAME = "alma";
const DB_VERSION = 1;
const KV = "kv";
const MEDIA = "media";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(KV);
      req.result.createObjectStore(MEDIA);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req ? (req.result as T) : (undefined as T));
    t.onerror = () => reject(t.error);
  });
}

const get = <T>(store: string, key: string) => tx<T | undefined>(store, "readonly", (s) => s.get(key));
const put = (store: string, key: string, value: unknown) => tx(store, "readwrite", (s) => void s.put(value, key));

const objectUrls: string[] = [];

export const localStore = {
  async load(): Promise<CompanionState | null> {
    const character = await get<Character>(KV, "character");
    if (!character) return null;
    const messages = (await get<ChatMessage[]>(KV, "messages")) ?? [];
    // Vídeos y notas de voz se guardan como Blob aparte; se crean URLs locales al cargar.
    // Clave = id del mensaje (vídeo o nota del usuario) o "tts:<id>" (audio de una respuesta).
    const keys = new Set((await tx<IDBValidKey[]>(MEDIA, "readonly", (s) => s.getAllKeys())).map(String));
    const url = async (key: string) => {
      const blob = await get<Blob>(MEDIA, key);
      if (!blob) return undefined;
      const u = URL.createObjectURL(blob);
      objectUrls.push(u);
      return u;
    };
    for (const m of messages) {
      if ((m.kind === "video" || m.kind === "audio") && m.status !== "pending" && !m.mediaUrl && keys.has(m.id)) m.mediaUrl = await url(m.id);
      if (m.role === "assistant" && keys.has(`tts:${m.id}`)) m.audioUrl = await url(`tts:${m.id}`);
    }
    return { character, messages, memory: (await get<string[]>(KV, "memory")) ?? [], memoryCursor: (await get<string>(KV, "memoryCursor")) ?? null };
  },

  async saveCharacter(character: Character) {
    await this.reset();
    await put(KV, "character", character);
  },

  async saveMessages(messages: ChatMessage[]) {
    // Las URLs blob: no son persistentes: el vídeo se guarda aparte con saveVideo.
    await put(
      KV,
      "messages",
      messages.map((m) => ({
        ...m,
        mediaUrl: m.mediaUrl?.startsWith("blob:") ? undefined : m.mediaUrl,
        audioUrl: m.audioUrl?.startsWith("blob:") ? undefined : m.audioUrl,
      })),
    );
  },

  async saveMemory(memory: string[], cursor?: string) {
    await put(KV, "memory", memory);
    if (cursor) await put(KV, "memoryCursor", cursor);
  },

  saveVideo(messageId: string, blob: Blob) {
    return this.saveBlob(messageId, blob);
  },

  /** Nota de voz del usuario (clave = id del mensaje). */
  saveVoiceNote(messageId: string, blob: Blob) {
    return this.saveBlob(messageId, blob);
  },

  /** Audio generado de una respuesta de la pareja: se guarda para no volver a pagarlo. */
  saveReplyAudio(messageId: string, blob: Blob) {
    return this.saveBlob(`tts:${messageId}`, blob);
  },

  async saveBlob(key: string, blob: Blob) {
    await put(MEDIA, key, blob);
    const url = URL.createObjectURL(blob);
    objectUrls.push(url);
    return url;
  },

  async reset() {
    await tx(KV, "readwrite", (s) => void s.clear());
    await tx(MEDIA, "readwrite", (s) => void s.clear());
    objectUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  },
};
