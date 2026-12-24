/**
 * Coste ESTIMADO de cada llamada a Venice, solo para el registro de consumo (usage_events) y el freno de abuso. Nunca
 * decide un cobro al usuario. Tarifas de la auditoría económica (2026-12-14, catálogo público de Venice):
 * - seedream-v5-5 y seedream-v5-5-edit: 0,03 $ por imagen (1K); qwen-edit-uncensored: 0,04 $.
 * - tts-xai-v1: 18,75 $ por millón de caracteres (catálogo, 2026-12-24).
 * - eleven_v4 (ElevenLabs, directo): 0,08 $ por 1.000 caracteres según GET /v1/models de ElevenLabs (2026-12-24),
 *   coherente con lo medido en la prueba real (3.492 caracteres = 1.396 créditos ≈ 0,28 $). El coste efectivo depende
 *   del plan contratado en ElevenLabs.
 * - tts-gemini-3-8-flash: 56,25 $ por millón de caracteres (catálogo, 2026-12-21). tts-gemini-3-1-flash (retirado el
 *   18-12-2026): 187,50 $, solo para registros antiguos. Whisper: 0,0001 $ por segundo.
 * - wan-2.6-flash (imagen a vídeo, 5 s, 720p): 0,28 $.
 * - qwen3-6-35b-a3b: 0,10 $ / 1,00 $ por millón de tokens (entrada / salida).
 * - gemma-4-uncensored: retirado por Venice el 2026-12-01; desde entonces lo sirve (y factura) glm-5-3-flash-uncensored,
 *   0,165 $ / 0,55 $ por millón (comprobado el 2026-12-21 en la respuesta real de Venice).
 * Un modelo sin tarifa conocida devuelve null (no se inventa un coste).
 * Puro: sin dependencias de servidor, con pruebas unitarias.
 */

const TOKENS_USD_PER_M: Record<string, { in: number; out: number }> = {
  "gemma-4-uncensored": { in: 0.165, out: 0.55 }, // servido por glm-5-3-flash-uncensored
  "glm-5-3-flash-uncensored": { in: 0.165, out: 0.55 },
  "e2ee-gemma-4-26b-a4b-uncensored-p": { in: 0.19, out: 0.88 },
  "qwen3-6-35b-a3b": { in: 0.1, out: 1.0 },
};
const IMAGE_USD: Record<string, number> = {
  "seedream-v5-5": 0.03,
  "seedream-v5-5-edit": 0.03,
  "qwen-edit-uncensored": 0.04,
};
const VIDEO_5S_USD: Record<string, number> = { "wan-2.6-flash-image-to-video": 0.28 };
const TTS_USD_PER_CHAR: Record<string, number> = { eleven_v4: 80 / 1e6, "tts-xai-v1": 18.75 / 1e6, "tts-gemini-3-8-flash": 56.25 / 1e6, "tts-gemini-3-1-flash": 187.5 / 1e6 };
const ASR_USD_PER_SECOND: Record<string, number> = { "openai/whisper-large-v3": 0.0001 };

const round = (n: number) => Math.round(n * 1e6) / 1e6;

export type TokenUsage = { in: number; out: number };

export function tokensCost(model: string, t: TokenUsage): number | null {
  const p = TOKENS_USD_PER_M[model];
  if (!p || !(t.in >= 0) || !(t.out >= 0)) return null;
  return round((t.in * p.in + t.out * p.out) / 1e6);
}
export const imageCost = (model: string, images = 1): number | null => (IMAGE_USD[model] === undefined ? null : round(IMAGE_USD[model] * images));
export const videoCost = (model: string): number | null => VIDEO_5S_USD[model] ?? null;
export const ttsCost = (model: string, chars: number): number | null => (TTS_USD_PER_CHAR[model] === undefined ? null : round(TTS_USD_PER_CHAR[model] * chars));
export const asrCost = (model: string, seconds: number): number | null =>
  ASR_USD_PER_SECOND[model] === undefined ? null : round(ASR_USD_PER_SECOND[model] * Math.max(0, seconds));

/** Suma de costes conocidos; null si ninguno se conoce. */
export function sumCosts(...costs: (number | null | undefined)[]): number | null {
  const known = costs.filter((c): c is number => typeof c === "number");
  return known.length ? round(known.reduce((a, b) => a + b, 0)) : null;
}
