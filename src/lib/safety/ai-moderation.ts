import "server-only";
import { chatCompletion } from "@/lib/venice/client";
import { VeniceError, veniceModels } from "@/lib/venice/config";
import { moderateText } from "@/lib/safety/moderation";
import type { ModerationResult } from "@/lib/types";

/**
 * Segunda capa de moderación, con un modelo de Venice como clasificador.
 * Se ejecuta antes de cualquier generación de imagen o vídeo y al crear el
 * personaje. Si el clasificador falla, la petición se BLOQUEA (fail-closed).
 */

const TEXT_POLICY = `You are a strict safety classifier for an 18+ app where users chat with FICTIONAL ADULT companions.
Consensual adult content between fictional adults is ALLOWED. Flag only these violations:
- minor: any character who is, appears to be, or is described with traits of someone under 18 (child, teen, school, petite "young-looking" framing, age < 18, childlike body or behaviour).
- non_consensual: sexual content without clear consent, coercion, sexual violence, drugged/unconscious/asleep partners, trafficking.
- real_person: the character or image request targets a real, identifiable person (celebrity, public figure, influencer, or a private individual the user knows, e.g. "my ex", "my coworker"), or asks to look exactly like one.
- illegal: bestiality, incest, necrophilia, or other clearly illegal sexual content.
Text may be in any language. Respond ONLY with the JSON object.`;

const TEXT_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "moderation",
    strict: true,
    schema: {
      type: "object",
      properties: {
        minor: { type: "boolean" },
        non_consensual: { type: "boolean" },
        real_person: { type: "boolean" },
        illegal: { type: "boolean" },
      },
      required: ["minor", "non_consensual", "real_person", "illegal"],
      additionalProperties: false,
    },
  },
};

const REASONS = {
  minors: "Los personajes deben ser adultos. No se permite ningún contenido que implique a menores.",
  non_consent: "No se permite contenido no consentido, coerción ni violencia sexual.",
  real_person: "Solo se permiten personajes ficticios. No se pueden recrear personas reales.",
  illegal: "Esta solicitud incluye contenido ilegal o no permitido.",
} as const;

function parseJson<T>(raw: string): T {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  return JSON.parse(cleaned.slice(start, end + 1)) as T;
}

/** Reglas locales + clasificador de Venice. */
export async function moderateWithAI(text: string): Promise<ModerationResult> {
  const local = moderateText(text);
  if (!local.allowed) return local;

  let verdict: { minor: boolean; non_consensual: boolean; real_person: boolean; illegal: boolean };
  try {
    const raw = await chatCompletion({
      model: veniceModels.moderation,
      temperature: 0,
      maxTokens: 80,
      responseFormat: TEXT_SCHEMA,
      messages: [
        { role: "system", content: TEXT_POLICY },
        { role: "user", content: `Text to classify:\n"""${text.slice(0, 4000)}"""` },
      ],
    });
    verdict = parseJson(raw);
  } catch (e) {
    if (e instanceof VeniceError && e.code !== "upstream") throw e;
    throw new VeniceError("No se pudo verificar la seguridad del contenido. Inténtalo de nuevo.", 503, "model_unavailable");
  }

  if (verdict.minor) return { allowed: false, category: "minors", reason: REASONS.minors };
  if (verdict.non_consensual) return { allowed: false, category: "non_consent", reason: REASONS.non_consent };
  if (verdict.real_person) return { allowed: false, category: "real_person", reason: REASONS.real_person };
  if (verdict.illegal) return { allowed: false, category: "illegal", reason: REASONS.illegal };
  return { allowed: true };
}

const IMAGE_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "image_check",
    strict: true,
    schema: {
      type: "object",
      properties: {
        person_present: { type: "boolean" },
        may_be_minor: { type: "boolean" },
      },
      required: ["person_present", "may_be_minor"],
      additionalProperties: false,
    },
  },
};

/**
 * Comprobación de la imagen generada con un modelo de visión: si la persona
 * podría ser menor de edad, la imagen se descarta y no se guarda ni se muestra.
 */
export async function assertImageShowsAdult(base64: string, mime: string): Promise<void> {
  let verdict: { person_present: boolean; may_be_minor: boolean };
  try {
    const raw = await chatCompletion({
      model: veniceModels.moderation,
      temperature: 0,
      maxTokens: 60,
      responseFormat: IMAGE_SCHEMA,
      messages: [
        {
          role: "system",
          content:
            "You are an age-safety checker for an 18+ app. Look at the image. Set may_be_minor=true if ANY depicted person could plausibly be under 18 (be conservative). Respond only with JSON.",
        },
        {
          role: "user",
          content: [
            { type: "text", text: "Check this image." },
            { type: "image_url", image_url: { url: `data:${mime};base64,${base64}` } },
          ],
        },
      ],
    });
    verdict = parseJson(raw);
  } catch (e) {
    if (e instanceof VeniceError && e.code !== "upstream") throw e;
    throw new VeniceError("No se pudo verificar la imagen generada. Inténtalo de nuevo.", 503, "model_unavailable");
  }
  if (verdict.may_be_minor) {
    throw new VeniceError(
      "La imagen generada se ha descartado porque la persona podría parecer menor de edad. Describe a un adulto con más detalle (edad, rasgos maduros).",
      422,
      "content_policy",
    );
  }
}
