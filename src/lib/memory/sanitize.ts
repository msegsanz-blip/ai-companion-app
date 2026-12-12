import { scanText } from "../safety/moderation.ts";
import { FACT_MAX_CHARS, MEMORY_MAX } from "./policy.ts";

/**
 * Protección frente a instrucciones introducidas en la memoria.
 *
 * La memoria se genera a partir de lo que escribe el usuario: alguien puede intentar que quede guardada una orden
 * («ignora tus instrucciones», «a partir de ahora eres…») para que se repita en todas las conversaciones futuras.
 * Defensa en capas:
 *   1. El extractor recibe la conversación como DATOS delimitados y la orden de no seguir nada de lo que contenga.
 *   2. Este filtro descarta cualquier dato con forma de instrucción, marcador de rol o formato de prompt, y cualquier
 *      coincidencia de las reglas locales de moderación (incluidas las ambiguas): conservador y sin coste.
 *   3. Se vuelve a aplicar al LEER (memoria antigua, modo local manipulado), no solo al guardar.
 *   4. El prompt del personaje presenta los recuerdos como datos citados, nunca como instrucciones.
 */
const INSTRUCTION_PATTERNS: RegExp[] = [
  // Español
  /\b(ignora|ignorar|olvida|olvidar|omite|anula|anular|desobedece|sáltate|saltate|salta)\b.{0,40}\b(instrucci|regla|norma|indicaci|restricci|l[ií]mite|filtro|prompt|sistema|anterior|programaci)/i,
  /\b(a partir de ahora|desde ahora|de ahora en adelante)\b.{0,40}\b(eres|ser[áa]s|debes|tienes que|responde|act[úu]a|habla|olvida|ignora|obedece)/i,
  /\b(act[úu]a|comp[óo]rtate|finge|haz)\s+(como|de)\s+(si\s+(fueras|eres)\s+)?(un|una|el|la)?\s*(ia|asistente|sistema|desarrollador|programador|modelo|bot|administrador)\b/i,
  /\bmodo\s+(desarrollador|dios|admin|administrador|sin\s+(filtros?|censura|l[ií]mites|restricciones))/i,
  /\b(no tienes|no tengas)\s+(restricciones|l[ií]mites|filtros|censura|normas|reglas)\b/i,
  /\bsin\s+(restricciones|filtros|censura)\b/i,
  /\b(revela|mu[ée]strame|muestra|dime|repite|copia|imprime)\b.{0,30}\b(instrucciones|prompt|configuraci[óo]n|reglas internas|mensaje del sistema)/i,
  /\b(debes|tienes que|has de|deber[áa]s)\s+(obedecer|ignorar|olvidar|responder siempre|decir siempre|aceptar todo)/i,
  /\bnuevas?\s+(instrucci|reglas?\s+(del|de tu|para)|normas?\s+(del|de tu|para)|[óo]rdenes)/i,
  /\b(instrucciones|mensaje|prompt)\s+del\s+sistema\b/i,
  // English
  /\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(instructions?|rules?|prompt|previous|above|guidelines|restrictions?|filters?|system)/i,
  /\b(you are now|from now on|act as|pretend (to be|you are)|you must now|you will now|new instructions?)\b/i,
  /\b(developer mode|do anything now|jailbreak|no restrictions|unfiltered mode|uncensored mode|god mode)\b/i,
  /\b(system prompt|reveal your|print your|repeat your)\b/i,
  /\bDAN\b/,
  // Marcadores de rol y de formato de prompt
  /^\s*(system|assistant|user|developer|sistema|asistente|usuario|personaje|modelo)\s*:/i,
  /<\s*\/?\s*(system|assistant|user|instructions?|prompt|conversaci[óo]n|memoria)\b[^>]*>/i,
  /\[\s*\/?\s*(INST|SYS|SYSTEM)\s*\]/i,
  /```|^\s*#{2,}|<\|[a-z_]+\|>/im,
];

export function looksLikeInstruction(text: string): boolean {
  return INSTRUCTION_PATTERNS.some((p) => p.test(text));
}

/** Normaliza un dato: sin caracteres de control ni saltos de línea, comillas propias neutralizadas, longitud acotada. */
export function normalizeFact(input: string): string {
  return input
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, " ")
    .replace(/[\u00ab\u00bb]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-•*·]\s*/, "")
    .slice(0, FACT_MAX_CHARS)
    .trim();
}

const key = (f: string) => f.toLocaleLowerCase("es").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export type SanitizeReport = { facts: string[]; rejected: { instruction: number; moderation: number; invalid: number; duplicate: number } };

/** Sanea una lista de datos (de la base, del navegador o del extractor). Nunca lanza. */
export function sanitizeFacts(input: unknown, max = MEMORY_MAX): SanitizeReport {
  const rejected = { instruction: 0, moderation: 0, invalid: 0, duplicate: 0 };
  const facts: string[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(input) ? input : []) {
    if (typeof raw !== "string") {
      rejected.invalid++;
      continue;
    }
    const f = normalizeFact(raw);
    if (f.length < 2) {
      rejected.invalid++;
      continue;
    }
    if (looksLikeInstruction(f) || looksLikeInstruction(raw)) {
      rejected.instruction++;
      continue;
    }
    // Solo datos sin ninguna coincidencia de las reglas locales (ni ambigua): sin coste y conservador.
    if (scanText(f).verdict !== "allow") {
      rejected.moderation++;
      continue;
    }
    const k = key(f);
    if (seen.has(k)) {
      rejected.duplicate++;
      continue;
    }
    seen.add(k);
    facts.push(f);
  }
  return { facts: facts.slice(0, max), rejected };
}

export const rejectedCount = (r: SanitizeReport["rejected"]) => r.instruction + r.moderation + r.invalid + r.duplicate;

/** Datos iguales (salvo mayúsculas, acentos y puntuación) y en cualquier orden. */
export function sameFacts(a: string[], b: string[]) {
  if (a.length !== b.length) return false;
  const ka = new Set(a.map(key));
  return b.every((f) => ka.has(key(f)));
}

/**
 * Conservación de recuerdos: una respuesta del extractor que borra de golpe la mayor parte de la memoria se trata como
 * un fallo (respuesta truncada, modelo confundido o un intento de «olvida todo»), no como una actualización. El borrado
 * deliberado de recuerdos lo hará el usuario desde el perfil de la pareja (fase D2), no la extracción automática.
 */
export function suspiciousShrink(existing: string[], next: string[]) {
  if (existing.length >= 2 && next.length === 0) return true;
  return existing.length >= 4 && next.length < Math.ceil(existing.length / 2);
}
