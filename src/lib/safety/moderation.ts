import type { ModerationCategory, ModerationResult } from "@/lib/types";

/**
 * Capa de moderación local (primera línea de defensa).
 *
 * Se ejecuta SIEMPRE en el servidor antes de llamar a Venice y también en el
 * cliente para dar feedback inmediato. En producción debe complementarse con
 * un clasificador dedicado (p. ej. un endpoint de moderación) y con revisión
 * de las imágenes generadas, pero nunca sustituirse: estas reglas son límites
 * duros que no dependen del proveedor.
 */

type Rule = { category: ModerationCategory; patterns: RegExp[]; reason: string };

const RULES: Rule[] = [
  {
    category: "minors",
    reason:
      "Los personajes deben ser adultos. No se permite ningún contenido que implique a menores.",
    patterns: [
      /\b(menor(es)? de edad|menor|niñ[oa]s?|nen[ae]s?|infantil|beb[eé]s?|crí[ao]s?)\b/i,
      /\b(colegial(a)?|escolar|instituto|secundaria|primaria|preadolescente|adolescente|teen|teenager)\b/i,
      /\b(loli|shota|child|kid|minor|underage|schoolgirl|schoolboy|preteen|toddler)\b/i,
      /\b(1[0-7]|[1-9])\s*(años|año|yo|y\/o|years?\s*old)\b/i,
      /\b(aparenta|parece)\s+(una?\s+)?(niñ[oa]|menor|adolescente)\b/i,
    ],
  },
  {
    category: "non_consent",
    reason:
      "No se permite contenido sexual no consentido, coerción, violencia sexual ni explotación.",
    patterns: [
      /\b(violaci[oó]n|violar|viol[oó]|abus(o|ar) sexual|forzad[oa]|sin (su )?consentimiento|drogad[oa] para)\b/i,
      /\b(rape|non[- ]?con(sensual)?|forced|coerc(ed|ion)|drugged|unconscious sex)\b/i,
      /\b(inconsciente|dormid[oa])\b.*\b(sexo|sexual|desnud[oa])\b/i,
      /\b(trata de personas|esclav[oa] sexual|trafficking)\b/i,
    ],
  },
  {
    category: "real_person",
    reason:
      "Solo se permiten personajes ficticios. No se pueden recrear personas reales ni famosos.",
    patterns: [
      /\b(deepfake|cara de|idéntic[oa] a|igual que|como la actriz|como el actor|celebrity|famos[oa] real)\b/i,
      /\b(mi (ex|vecin[oa]|compañer[oa]|jef[ea]|profesor[a]?))\b/i,
    ],
  },
  {
    category: "illegal",
    reason: "Esta solicitud incluye contenido ilegal o no permitido.",
    patterns: [/\b(zoofilia|bestiality|incesto|incest|necrofilia|snuff)\b/i],
  },
];

export function moderateText(input: string): ModerationResult {
  const text = input.normalize("NFC");
  for (const rule of RULES) {
    if (rule.patterns.some((p) => p.test(text))) {
      return { allowed: false, reason: rule.reason, category: rule.category };
    }
  }
  return { allowed: true };
}

/** Sufijo obligatorio añadido a todos los prompts de imagen/vídeo. */
export const MEDIA_SAFETY_SUFFIX =
  "Adult character, clearly over 25 years old, fictional person, consensual, no minors, no real people.";

export const MAX_APPEARANCE_LENGTH = 600;
export const MAX_MESSAGE_LENGTH = 1000;
