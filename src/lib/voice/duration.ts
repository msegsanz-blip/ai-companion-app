/**
 * Duración real de una nota de voz MP3 a partir de sus bytes (sin decodificar el audio). Lee la cabecera del primer
 * fotograma MPEG (tras una posible etiqueta ID3v2) y calcula la duración con su tasa de bits, que es constante en el
 * audio de Gemini TTS vía Venice (128 kbps; verificado con ffprobe a ±0,03 s). Si el archivo no es MP3 reconocible,
 * devuelve null: quien llama decide (no se inventa una duración).
 * Puro, con pruebas unitarias.
 */

// Tasas de bits (kbps) por índice: MPEG-1 capa III y MPEG-2/2.5 capa III.
const BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

function id3Size(b: Uint8Array): number {
  if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return 0; // «ID3»
  const size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
  return 10 + size + (b[5] & 0x10 ? 10 : 0);
}

/** Segundos de audio de un MP3 de tasa constante; null si no se reconoce la cabecera. */
export function mp3DurationSeconds(bytes: Uint8Array): number | null {
  const start = id3Size(bytes);
  for (let i = start; i < Math.min(bytes.length - 4, start + 4096); i++) {
    if (bytes[i] !== 0xff || (bytes[i + 1] & 0xe0) !== 0xe0) continue;
    const version = (bytes[i + 1] >> 3) & 0x03; // 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5
    const layer = (bytes[i + 1] >> 1) & 0x03; // 1 = capa III
    const index = (bytes[i + 2] >> 4) & 0x0f;
    if (version === 1 || layer !== 1 || index === 0 || index === 15) continue;
    const kbps = (version === 3 ? BITRATES_V1_L3 : BITRATES_V2_L3)[index];
    if (!kbps) continue;
    return ((bytes.length - i) * 8) / (kbps * 1000);
  }
  return null;
}

/** Duración de una nota de voz según su tipo; null si no se puede medir. */
export function audioDurationSeconds(bytes: Uint8Array, mime: string): number | null {
  return /mpeg|mp3/i.test(mime) ? mp3DurationSeconds(bytes) : null;
}

/**
 * Texto más corto para el único reintento cuando el audio supera el máximo: se recorta proporcionalmente (con un margen
 * del 10 %) y siempre en un final de frase o, si no lo hay, de palabra. Nunca devuelve una frase cortada a medias.
 */
export function shortenForDuration(text: string, seconds: number, maxSeconds: number): string {
  if (!(seconds > maxSeconds)) return text;
  const target = Math.floor((text.length * maxSeconds * 0.9) / Math.max(seconds, maxSeconds + 0.01));
  if (target >= text.length) return text;
  const cut = text.slice(0, target);
  const sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "), cut.lastIndexOf("… "));
  if (sentence >= target * 0.4) return cut.slice(0, sentence + 1).trim();
  const word = cut.lastIndexOf(" ");
  return (word > 0 ? cut.slice(0, word) : cut).replace(/[,;:\s]+$/, "").trim() + "…";
}
