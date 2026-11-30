"use client";
/**
 * Persistencia local para la demo (localStorage).
 * Misma forma de datos que las tablas de Supabase (`characters`, `messages`,
 * `memories`), de modo que sustituirla por llamadas a Supabase sea directo.
 */
import type { Character, ChatMessage } from "@/lib/types";

const K = { character: "aic.character", messages: "aic.messages", memory: "aic.memory" } as const;

function read<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
const write = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));

export const uid = () => crypto.randomUUID();

export const demoStore = {
  getCharacter: () => read<Character | null>(K.character, null),
  saveCharacter: (c: Character) => write(K.character, c),
  getMessages: () => read<ChatMessage[]>(K.messages, []),
  saveMessages: (m: ChatMessage[]) => write(K.messages, m),
  getMemory: () => read<string[]>(K.memory, []),
  saveMemory: (m: string[]) => write(K.memory, m),
  reset: () => Object.values(K).forEach((k) => localStorage.removeItem(k)),
};

/**
 * Extracción de recuerdos muy simple para la demo. En producción se hará con
 * el propio modelo (resumen periódico de la conversación → tabla `memories`).
 */
export function extractMemories(text: string): string[] {
  const facts: string[] = [];
  const rules: [RegExp, (m: RegExpMatchArray) => string][] = [
    [/me llamo (\p{L}{2,30})/iu, (m) => `Se llama ${m[1]}`],
    [/me gusta(?:n)? ([^.,!?]{2,60})/i, (m) => `Le gusta ${m[1].trim()}`],
    [/trabajo (?:de|como|en) ([^.,!?]{2,60})/i, (m) => `Trabaja ${m[0].split(" ").slice(1, 2)} ${m[1].trim()}`],
    [/vivo en ([^.,!?]{2,40})/i, (m) => `Vive en ${m[1].trim()}`],
  ];
  for (const [re, f] of rules) {
    const m = text.match(re);
    if (m) facts.push(f(m));
  }
  return facts;
}
