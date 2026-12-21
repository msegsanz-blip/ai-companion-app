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

/**
 * Aviso breve de la app cuando la nota de voz no se pudo generar (la pareja responde por escrito; el código de soporte
 * va aparte). Distingue el rechazo del proveedor por su política de contenido (repetirla con el mismo texto no sirve)
 * de un fallo técnico (temporal: se puede volver a pedir).
 */
export function voiceFailureNotice(name: string, kind: "rejected" | "technical"): string {
  return kind === "rejected"
    ? `El servicio de voz no admitió esta respuesta. ${name} te responde por escrito; la nota no se ha cobrado.`
    : `La nota de voz de ${name} falló por un error temporal. Te responde por escrito; no se ha cobrado.`;
}

/**
 * ¿La respuesta de error del TTS es un rechazo por contenido del proveedor? Solo con 400/422 y un cuerpo que lo diga
 * (Venice o Google: «content policy», «PROHIBITED_CONTENT», «content_blocked», «SAFETY»…). Un 400 por formato, voz o
 * parámetros no lo es: se trata como fallo técnico.
 */
const TTS_BLOCK_RE = /content[ _]polic|prohibited|safety|blocked|blocklist|harm/i;
export const isTtsPolicyRejection = (status: number, body: string) => (status === 400 || status === 422) && TTS_BLOCK_RE.test(body);

// Motivos del proveedor que se pueden guardar con el aviso (lista cerrada: nunca texto libre del proveedor, que podría
// repetir parte del mensaje).
const PROVIDER_REASONS: [RegExp, string][] = [
  [/PROHIBITED_CONTENT/, "prohibited_content"],
  [/\bSAFETY\b/, "safety"],
  [/\bBLOCKLIST\b/, "blocklist"],
  [/\bSPII\b/, "spii"],
  [/RECITATION|copyright/i, "recitation"],
  [/content[ _]blocked/i, "content_blocked"],
  [/unspecified policy reason/i, "unspecified_policy"],
  [/content[ _]polic/i, "content_policy"],
];

/** Motivo del rechazo del TTS en vocabulario cerrado (p. ej. «content_blocked+unspecified_policy»), o undefined. */
export function ttsRejectReason(detail: string | null | undefined): string | undefined {
  if (!detail) return undefined;
  const found = PROVIDER_REASONS.filter(([re]) => re.test(detail)).map(([, id]) => id);
  return found.length ? found.join("+") : undefined;
}

/** Códigos del TTS que son un rechazo de contenido del proveedor (el resto son fallos técnicos). */
export const isVoiceRejection = (code: string | null | undefined) => code === "content_policy";

// Negaciones de la capacidad de voz, siempre en primera persona y sobre enviar audios o tener voz. Acotadas para no
// tocar frases legítimas («no sé hacer audios bonitos», «no tengo voz para cantar», «hoy no puedo hablar, estoy en el
// trabajo»).
const DENIES_VOICE = [
  /\bno\s+(?:puedo|podr[ií]a|soy\s+capaz\s+de)\s+(?:\p{L}+\s+){0,1}?(?:enviar|mandar|grabar|pasar)(?:te|le|os)?\s+(?:\p{L}+\s+){0,2}?(?:audios?|notas?\s+de\s+voz|mensajes?\s+de\s+voz|mensajes?\s+de\s+audio)\b/iu,
  /\bno\s+(?:tengo|dispongo\s+de)\s+(?:una\s+|mi\s+propia\s+|una\s+propia\s+)?voz(?:\s+(?:propia|real|f[ií]sica))?(?=\s*(?:[.,;:!?…]|$|\s+(?:para\s+(?:enviar|mandar)|ni\b|porque\s+soy)))/iu,
  /\bno\s+(?:tengo|dispongo\s+de)\s+(?:la\s+)?(?:opci[oó]n|forma|manera|posibilidad)\s+de\s+(?:enviar|mandar|grabar)(?:te)?\s+(?:audios?|notas?\s+de\s+voz)/iu,
  /\bsolo\s+(?:puedo|s[eé])\s+(?:escribir(?:te)?|enviar(?:te)?\s+(?:mensajes\s+)?(?:escritos|de\s+texto|texto)|comunicarme\s+por\s+escrito)\b/iu,
  /\bsolo\s+(?:dispongo\s+de|cuento\s+con|tengo)\s+(?:mensajes?\s+)?(?:escritos?|de\s+texto|texto)\b/iu,
];
export const deniesVoiceNotes = (text: string) => DENIES_VOICE.some((r) => r.test(text.normalize("NFC")));

// Conectores que, tras quitar la frase anterior, dejarían el texto colgando («Pero aquí estoy contigo»).
const LEADING_CONNECTOR = /^(?:pero|aunque|sin\s+embargo|eso\s+s[ií]|as[ií]\s+que|por\s+eso|en\s+cambio|de\s+todas\s+formas|igualmente)\s*,?\s*/iu;
const WORDS = /\p{L}+/gu;

/**
 * Último recurso si el reintento sigue negando la voz: quita SOLO las frases completas que la niegan y comprueba que lo
 * que queda tiene sentido por sí mismo. Devuelve null si no queda una respuesta coherente (demasiado corta, o la
 * negación era la mayor parte): entonces se usa una respuesta breve completa, nunca un fragmento suelto.
 */
export function removeVoiceDenial(text: string): string | null {
  const sentences = text.normalize("NFC").match(/[^.!?…]+[.!?…]*\s*/gu) ?? [];
  const kept = sentences.filter((s) => !deniesVoiceNotes(s));
  const removed = sentences.length - kept.length;
  if (removed === 0 || kept.length === 0 || removed > kept.length) return null;
  const first = kept[0].trimStart().replace(LEADING_CONNECTOR, "");
  kept[0] = first.charAt(0).toUpperCase() + first.slice(1);
  const out = kept.join("").replace(/\s+/g, " ").trim();
  return (out.match(WORDS) ?? []).length >= 4 ? out : null;
}

/** Respuesta breve y completa cuando no se puede rescatar la del modelo (no menciona audios ni limitaciones). */
export function voiceSafeReply(speak: boolean): string {
  return speak ? "Aquí me tienes, cariño. Me encanta que quieras escucharme." : "Aquí estoy contigo. Cuéntame más, que me encanta leerte.";
}
