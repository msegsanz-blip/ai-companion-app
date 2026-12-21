/**
 * Control de identidad de la imagen de partida de un vídeo de escena nueva: ¿es la misma persona que el retrato?
 * Compara solo rasgos estables (rostro, color de piel, constitución, edad aparente, rasgos distintivos visibles) y
 * tolera lo que cambia entre fotos de una misma persona: iluminación, peinado, ropa o desnudez, maquillaje, pose,
 * expresión, encuadre, ángulo y fondo. Si no se puede comparar (cara de espaldas, muy lejos), no es un cambio de
 * persona. Puro: sin red ni dependencias de servidor, con pruebas unitarias.
 */

export const IDENTITY_CHECK_POLICY = `You compare two images of a fictional adult character for a video app. IMAGE 1 is the character's reference portrait. IMAGE 2 is a new photo that must show the SAME person in a different scene.
Decide whether IMAGE 2 shows the same person as IMAGE 1, judging ONLY stable physical traits: face shape and proportions, eyes, nose, mouth, eyebrows, skin tone, natural hair colour and type, body build, apparent adult age range, and distinctive marks (tattoos, freckles, moles) when they are visible in both images.
These are NOT signs of a different person and must be ignored: lighting, colour grading or shadows; hairstyle (up, down, wet, tied, different length or styling); clothing, nudity or accessories; makeup; pose, expression or gaze; framing, crop, distance or camera angle; background and setting; a mark not visible because it is covered or out of frame.
Fields:
- comparable: false if IMAGE 2 does not show the face clearly enough to compare (from behind, very far away, face covered or out of frame, heavy blur). Otherwise true.
- verdict: "same" if the stable traits match; "different" only if there are clear differences in stable traits (another face, another skin tone, clearly another body build or age range); "unsure" otherwise.
- confidence: high, medium or low.
- differences: up to 3 short phrases naming the stable traits that differ (empty list if none).
Respond only with JSON.`;

export const IDENTITY_CHECK_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "identity_check",
    strict: true,
    schema: {
      type: "object",
      properties: {
        comparable: { type: "boolean" },
        verdict: { type: "string", enum: ["same", "different", "unsure"] },
        confidence: { type: "string", enum: ["high", "medium", "low"] },
        differences: { type: "array", items: { type: "string" } },
      },
      required: ["comparable", "verdict", "confidence", "differences"],
      additionalProperties: false,
    },
  },
};

export type IdentityVerdict = {
  comparable: boolean;
  verdict: "same" | "different" | "unsure";
  confidence: "high" | "medium" | "low";
  differences: string[];
};

/** match: misma persona; mismatch: otra persona (se repite la imagen una vez); not_comparable: no se ve la cara. */
export type IdentityOutcome = "match" | "mismatch" | "not_comparable";

/**
 * Regla de decisión. Solo un «different» con confianza media o alta cuenta como otra persona: un cambio de aspecto
 * que el modelo no sabe explicar («unsure») o una cara que no se ve no se confunden con un cambio de persona.
 */
export function decideIdentity(v: IdentityVerdict): IdentityOutcome {
  if (!v.comparable) return "not_comparable";
  if (v.verdict === "different" && v.confidence !== "low") return "mismatch";
  return "match";
}

const VERDICTS = new Set(["same", "different", "unsure"]);
const CONFIDENCES = new Set(["high", "medium", "low"]);

export function isIdentityVerdict(v: unknown): v is IdentityVerdict {
  const o = v as Record<string, unknown>;
  return (
    !!o &&
    typeof o.comparable === "boolean" &&
    VERDICTS.has(o.verdict as string) &&
    CONFIDENCES.has(o.confidence as string) &&
    Array.isArray(o.differences) &&
    o.differences.every((d) => typeof d === "string")
  );
}
