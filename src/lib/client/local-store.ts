"use client";
/**
 * Almacenamiento en el navegador (IndexedDB) para cuando Supabase no está
 * configurado. Guarda personaje, historial, memoria y los vídeos (Blob).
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
    // Los vídeos se guardan como Blob aparte; se crean URLs locales al cargar.
    for (const m of messages) {
      if (m.kind === "video" && m.status === "ready" && !m.mediaUrl) {
        const blob = await get<Blob>(MEDIA, m.id);
        if (blob) {
          m.mediaUrl = URL.createObjectURL(blob);
          objectUrls.push(m.mediaUrl);
        }
      }
    }
    return { character, messages, memory: (await get<string[]>(KV, "memory")) ?? [] };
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
      messages.map((m) => (m.mediaUrl?.startsWith("blob:") ? { ...m, mediaUrl: undefined } : m)),
    );
  },

  saveMemory: (memory: string[]) => put(KV, "memory", memory),

  async saveVideo(messageId: string, blob: Blob) {
    await put(MEDIA, messageId, blob);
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
