import "server-only";
import { chatCompletion } from "@/lib/venice/client";
import { veniceModels } from "@/lib/venice/config";
import { voiceFor, type PartnerIdentity, type VoiceProfile, type VoiceTone } from "./catalog";

/**
 * Voz inicial de una pareja nueva: SIEMPRE una de las cuatro de la identidad elegida por el usuario. El clasificador
 * de texto (mismo modelo que la moderación, coste mínimo; ya se usaba antes) solo propone el TONO a partir de la
 * descripción; nunca decide la identidad. Si falla, se usa una heurística local del tono. Nunca bloquea la creación.
 */
const SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "voice_tone",
    strict: true,
    schema: {
      type: "object",
      properties: { tone: { type: "string", enum: ["warm", "calm", "bright", "deep"] } },
      required: ["tone"],
      additionalProperties: false,
    },
  },
};

export async function assignVoice(
  identity: PartnerIdentity,
  appearance: string,
  age?: number,
): Promise<{ voice: VoiceProfile; source: "model" | "heuristic" }> {
  try {
    const raw = await chatCompletion({
      model: veniceModels.moderation,
      temperature: 0,
      maxTokens: 30,
      responseFormat: SCHEMA,
      messages: [
        {
          role: "system",
          content:
            "Choose the speaking tone for a fictional adult character from their physical description. tone: warm (friendly, close), calm (soft, slow), bright (young-sounding adult, energetic), deep (low, confident, mature). Respond only with JSON.",
        },
        { role: "user", content: `${age ? `Age: ${age}\n` : ""}Description: ${appearance}` },
      ],
    });
    const t = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as { tone: VoiceTone };
    return { voice: voiceFor(identity, t.tone), source: "model" };
  } catch {
    return { voice: voiceFor(identity, heuristicTone(appearance, age)), source: "heuristic" };
  }
}

/** Respaldo sin red: tono por palabras clave del español en la descripción. */
export function heuristicTone(appearance: string, age?: number): VoiceTone {
  const text = `${appearance} ${age && age >= 45 ? "madura" : ""}`.toLowerCase();
  return /\b(4\d|5\d|6\d|madur[oa]|canas|grave)\b/.test(text) ? "deep" : /\b(alegre|risueñ[oa]|energ)/.test(text) ? "bright" : "warm";
}

/**
 * Solo para parejas muy antiguas creadas antes de que existiera la voz (sin `voiceId`): mantiene el sonido que ya
 * tenían (determinista, a partir de la descripción). No asigna ni guarda ninguna identidad.
 */
export function legacyVoice(appearance: string): VoiceProfile {
  const text = appearance.toLowerCase();
  const male = /\b(hombre|chico|var[oó]n|caballero|barba|bigote|él)\b/.test(text);
  return voiceFor(male ? "man" : "woman", heuristicTone(appearance));
}
