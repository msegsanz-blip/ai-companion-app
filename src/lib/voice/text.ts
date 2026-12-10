/**
 * Texto de las notas de voz (funciones puras, sin red).
 *
 * - `cleanTranscript`: quita las «alucinaciones» conocidas de Whisper. Con silencio o ruido al final de una grabación en
 *   español, Whisper inventa frases como «Gracias.» repetidas, «¡Gracias por ver el vídeo!» o créditos de subtítulos.
 *   Solo se quitan cuando no pueden ser habla real: créditos de subtítulos siempre, y fórmulas típicas solo si se
 *   repiten seguidas al final o si son todo lo transcrito. Un «gracias» dicho una vez se conserva.
 * - `toSpokenText`: el texto exacto que se convierte en voz y que se guarda como transcripción (sin acotaciones entre
 *   asteriscos, emojis ni formato, y sin pasar del límite de caracteres cortando una frase a medias).
 */

const CREDITS = /(?:subt[ií]tulos?|subtitulado)\s+(?:realizados?\s+)?(?:por|de)\s+(?:la\s+comunidad\s+de\s+)?amara\.org\.?|amara\.org/giu;

/** Fórmulas que Whisper inventa sobre el silencio (comparadas sin mayúsculas, signos ni tildes). */
const HALLUCINATIONS = new Set([
  "gracias",
  "muchas gracias",
  "gracias por ver",
  "gracias por ver el video",
  "gracias por vernos",
  "gracias por su atencion",
  "suscribete",
  "suscribete al canal",
  "no olvides suscribirte",
  "musica",
  "aplausos",
  "hasta la proxima",
  "adios",
]);

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Divide en frases conservando la puntuación final. */
const sentences = (s: string) => s.match(/[^.!?…]+[.!?…]*\s*/gu)?.map((x) => x.trim()).filter(Boolean) ?? [];

export function cleanTranscript(raw: string): { text: string; removed: boolean } {
  let text = raw.replace(CREDITS, " ").replace(/[[(](?:m[uú]sica|aplausos|risas)[\])]/giu, " ").replace(/\s+/g, " ").trim();
  let parts = sentences(text);
  // Todo lo transcrito son fórmulas de relleno: no se entendió nada.
  if (parts.length && parts.every((p) => HALLUCINATIONS.has(norm(p)))) return { text: "", removed: true };
  // Fórmula repetida seguida al final («… Gracias. Gracias.»): se quita la serie entera.
  const last = parts.at(-1);
  if (last && HALLUCINATIONS.has(norm(last)) && parts.length >= 2 && norm(parts.at(-2)!) === norm(last)) {
    while (parts.length && norm(parts.at(-1)!) === norm(last)) parts = parts.slice(0, -1);
  }
  // Una misma frase repetida 3 o más veces seguidas (bucle del modelo): se deja una.
  parts = parts.filter((p, i) => !(i >= 2 && norm(p) === norm(parts[i - 1]) && norm(p) === norm(parts[i - 2])));
  const out = parts.join(" ").trim();
  text = out;
  return { text, removed: text !== raw.trim() };
}

// Pictogramas, banderas y modificadores (no letras ni números).
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu;

export function toSpokenText(raw: string, maxChars: number): string {
  let t = raw
    .replace(/\*\*([^*\n]+)\*\*/g, "$1") // negrita: se lee el texto
    .replace(/\*[^*\n]{1,200}\*/g, " ") // acotaciones (*sonríe*)
    .replace(/\[[^\]\n]{1,200}\]/g, " ") // marcadores entre corchetes
    .replace(EMOJI, "")
    .replace(/[*_#`~>]/g, "")
    .replace(/\s+([,.;:!?…])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length <= maxChars) return t;
  // Demasiado largo: se corta en el último final de frase que quepa; si no hay ninguno, en la última palabra.
  const cut = t.slice(0, maxChars);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "), cut.lastIndexOf("… "));
  if (end > maxChars * 0.4) return cut.slice(0, end + 1).trim();
  const space = cut.lastIndexOf(" ");
  t = (space > 0 ? cut.slice(0, space) : cut).replace(/[,;:\s]+$/, "");
  return `${t}…`;
}

/** Aviso de la app cuando la nota de voz pedida no se pudo generar (no es un mensaje de la pareja). */
export function voiceFailureNotice(name: string, code: string): string {
  const why =
    code === "content_policy"
      ? "El proveedor de voz ha rechazado este mensaje."
      : code === "timeout"
        ? "El servicio de voz ha tardado demasiado en responder."
        : code === "empty"
          ? "La respuesta no tenía nada que leer en voz alta."
          : "El servicio de voz no ha respondido correctamente.";
  return `No se ha podido generar la nota de voz de ${name}. ${why} No se ha enviado ninguna respuesta escrita en su lugar y este mensaje no cuenta en tu uso. Puedes volver a pedírsela.`;
}
