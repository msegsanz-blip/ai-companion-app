/**
 * Etiquetas de expresión de xAI TTS v1 en las notas de voz (funciones puras, sin red).
 *
 * Con xAI, el modelo de conversación puede marcar CÓMO se dice su respuesta hablada con unas pocas etiquetas: puntuales
 * (`[pause]`) o envolventes sobre una frase (`<soft>…</soft>`). Las etiquetas solo viajan al TTS: lo que se guarda, se
 * muestra, se transcribe y se usa como historial o memoria es siempre el texto sin ellas, con las mismas palabras.
 *
 * Lista cerrada: solo las etiquetas validadas en español a través de Venice (prueba real del 2026-12-24, 32 audios:
 * ninguna se pronunció literalmente). Cualquier otra marca entre corchetes o con forma de etiqueta se quita del texto y
 * nunca se envía. Si el texto con etiquetas no coincide EXACTAMENTE con el texto visible al quitarlas, o hay alguna
 * mal cerrada, se envía el texto visible sin etiquetas: el contenido nunca cambia.
 */

export const INLINE_TAGS = ["pause", "sigh", "chuckle", "giggle", "exhale"] as const;
export const WRAP_TAGS = ["soft", "slow", "emphasis", "lower-pitch"] as const;
/** Como mucho estas etiquetas por nota (cada par envolvente cuenta como una): pocas y solo donde mejoran la voz. */
export const MAX_SPEECH_TAGS = 4;

const INLINE = new Set<string>(INLINE_TAGS);
const WRAP = new Set<string>(WRAP_TAGS);
/** Cualquier marca con forma de etiqueta: `[palabra-palabra]` o `<palabra>` / `</palabra>` en minúsculas. */
const TAG_LIKE = /\[[a-z]+(?:-[a-z]+)*\]|<\/?[a-z]+(?:-[a-z]+)*>/g;

/** Mismo ajuste de espacios que `toSpokenText` (sin espacio antes de la puntuación, espacios simples). */
const tidy = (s: string) => s.replace(/\s+([,.;:!?…])/g, "$1").replace(/\s+/g, " ").trim();

const ANY_TAG = new RegExp(TAG_LIKE.source);

/** ¿Contiene alguna marca con forma de etiqueta? */
export const hasSpeechTags = (s: string): boolean => ANY_TAG.test(s);

/** El texto sin ninguna marca con forma de etiqueta (para guardar, mostrar, moderar y como respuesta escrita). */
export const stripSpeechTags = (s: string): string => (hasSpeechTags(s) ? tidy(s.replace(TAG_LIKE, " ")) : s);

/**
 * Texto para xAI: el texto visible (`spoken`, ya preparado y quizá recortado) con las etiquetas permitidas que el
 * modelo puso en `source`. Devuelve `spoken` tal cual si no hay etiquetas válidas, si hay más de las permitidas, si
 * alguna envolvente está mal cerrada o anidada, o si al quitarlas no queda exactamente `spoken`.
 */
export function speechMarkup(source: string, spoken: string): { text: string; tags: number } {
  const plain = { text: spoken, tags: 0 };
  if (!spoken.trim() || !hasSpeechTags(source)) return plain;
  let open: string | null = null;
  let count = 0;
  let broken = false;
  const kept = source.replace(TAG_LIKE, (tag) => {
    const name = tag.replace(/[[\]<>/]/g, "");
    if (tag.startsWith("[")) {
      if (!INLINE.has(name) || open !== null) return " ";
      count++;
      return ` ${tag} `;
    }
    if (!WRAP.has(name)) return " ";
    if (tag.startsWith("</")) {
      if (open !== name) broken = true;
      open = null;
      return `${tag} `;
    }
    if (open !== null) broken = true;
    open = name;
    count++;
    return ` ${tag}`;
  });
  if (broken || open !== null || count === 0 || count > MAX_SPEECH_TAGS) return plain;
  // Misma limpieza que el texto visible, conservando las etiquetas (acotaciones, emojis y formato fuera).
  const text = tidy(
    kept
      .replace(/\*\*([^*\n]+)\*\*/g, "$1")
      .replace(/\*[^*\n]{1,200}\*/g, " ")
      .replace(/\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu, "")
      .replace(/[*_#`~]/g, ""),
  )
    .replace(/<([a-z-]+)>\s+/g, "<$1>")
    .replace(/\s+<\/([a-z-]+)>/g, "</$1>");
  // Una etiqueta al final no aporta nada; y el contenido debe ser exactamente el visible (también si se recortó).
  const trimmed = text.replace(/(?:\s*\[[a-z-]+\])+$/, "");
  if (stripSpeechTags(trimmed) !== spoken || !hasSpeechTags(trimmed)) return plain;
  return { text: trimmed, tags: (trimmed.match(TAG_LIKE) ?? []).filter((t) => !t.startsWith("</")).length };
}
