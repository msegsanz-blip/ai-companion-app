import "server-only";
import { chatCompletion } from "@/lib/venice/client";
import { veniceModels } from "@/lib/venice/config";
import { voiceFor, type VoiceGender, type VoiceProfile, type VoiceTone } from "./catalog";

/**
 * Asigna automáticamente una voz coherente con la descripción física: el
 * clasificador de texto (mismo modelo que la moderación, coste mínimo) deduce
 * género y tono. Si falla, se usa una heurística local. Nunca bloquea la creación.
 */
const SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "voice_traits",
    strict: true,
    schema: {
      type: "object",
      properties: {
        gender: { type: "string", enum: ["female", "male"] },
        tone: { type: "string", enum: ["warm", "calm", "bright", "deep"] },
      },
      required: ["gender", "tone"],
      additionalProperties: false,
    },
  },
};

export async function assignVoice(name: string, appearance: string, age?: number): Promise<{ voice: VoiceProfile; source: "model" | "heuristic" }> {
  try {
    const raw = await chatCompletion({
      model: veniceModels.moderation,
      temperature: 0,
      maxTokens: 40,
      responseFormat: SCHEMA,
      messages: [
        {
          role: "system",
          content:
            "Choose a speaking voice for a fictional adult character from their name and physical description. gender: the character's apparent gender (female or male; if unclear, infer from the name). tone: warm (friendly, close), calm (soft, slow), bright (young-sounding adult, energetic), deep (low, confident, mature). Respond only with JSON.",
        },
        { role: "user", content: `Name: ${name}${age ? `\nAge: ${age}` : ""}\nDescription: ${appearance}` },
      ],
    });
    const t = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as { gender: VoiceGender; tone: VoiceTone };
    return { voice: voiceFor(t.gender, t.tone), source: "model" };
  } catch {
    return { voice: heuristicVoice(age ? `${appearance} ${age >= 45 ? "madura" : ""}` : appearance), source: "heuristic" };
  }
}

/** Respaldo sin red: palabras clave del español en la descripción. */
export function heuristicVoice(appearance: string): VoiceProfile {
  const text = appearance.toLowerCase();
  const male = /\b(hombre|chico|var[oó]n|caballero|barba|bigote|él)\b/.test(text);
  const gender: VoiceGender = male ? "male" : "female";
  const tone: VoiceTone = /\b(4\d|5\d|6\d|madur[oa]|canas|grave)\b/.test(text) ? "deep" : /\b(alegre|risueñ[oa]|energ)/.test(text) ? "bright" : "warm";
  return voiceFor(gender, tone);
}
