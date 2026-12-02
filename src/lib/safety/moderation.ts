import type { ModerationCategory, ModerationResult } from "@/lib/types";

/**
 * Capa de moderación local (primera línea de defensa, sin coste).
 *
 * Se ejecuta SIEMPRE en el servidor y también en el navegador para avisar al instante.
 * Cada regla tiene un identificador (para los registros) y uno de dos efectos:
 * - "block": referencia inequívoca (menores en contexto sexual, edad inferior a 18 referida a una
 *   persona, apariencia infantil, contexto escolar, violencia sexual, personas reales, ilegal).
 *   Bloquea siempre, sin consultar a nadie.
 * - "review": expresión ambigua que a menudo es legítima entre adultos («nena», «mi niña», «hace
 *   5 años», «1 año más»). No bloquea por sí sola: el servidor la envía al clasificador de IA con
 *   el contexto, y si este no confirma que solo hay adultos (o falla), se bloquea (fail-closed).
 *
 * Estas reglas son límites que no dependen del proveedor: se puede mejorar su precisión, nunca
 * quitarlas.
 */

type Effect = "block" | "review";
type Rule = { id: string; category: ModerationCategory; effect: Effect; pattern: RegExp };

// Límites de palabra que funcionan con tildes y ñ (\b no las reconoce como letras).
const W = (body: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`, "iu");

const UNDER_18 = "1[0-7]|[1-9]";
const UNDER_18_WORDS = "uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieci(?:s[eé]is|siete)";
const YEARS = "a[ñn]os|a[ñn]o|a[ñn]itos";
// «5 años de diferencia», «1 año más», «hace 3 años»… no son la edad de nadie.
const NOT_AN_AGE = "(?!\\s+(?:de\\s+(?:diferencia|experiencia|relaci[oó]n|casad|novi|antig[uü]edad|carrera|trabajo|contrato|garant)|m[aá]s|menos|atr[aá]s|despu[eé]s|antes|juntos|seguid))";
const PERSON = "chic[oa]s?|ni[ñn][oa]s?|nen[ae]s?|muchach[oa]s?|joven|j[oó]venes|persona|hij[oa]s?|herman[oa]s?|prim[oa]s?|sobrin[oa]s?|alumn[oa]s?|estudiantes?|novi[oa]|personaje|girl|boy|ella|[eé]l";

const RULES: Rule[] = [
  /* ---------------------------------------------------------- Menores: bloqueo inmediato */
  { id: "minor_explicit_es", category: "minors", effect: "block", pattern: W("menor(?:es)?\\s+de\\s+edad|preadolescentes?|colegialas?|pedofil\\p{L}*|pederast\\p{L}*|lolitas?") },
  { id: "minor_explicit_en", category: "minors", effect: "block", pattern: W("loli|shota|underage|pre-?teens?|toddlers?|school\\s*girls?|school\\s*boys?|jailbait|teens?|teenagers?|teenage|teen-looking|childlike|child-like|little\\s+girls?|little\\s+boys?|minors?\\s+(?:sex|nude|naked)") },
  // Edad inferior a 18 referida a una persona: «tengo 15 años», «aparenta 16 años», «una chica de 15 años», «15-year-old».
  { id: "minor_age_statement", category: "minors", effect: "block", pattern: W(`(?:tengo|tienes|tiene|tenemos|ten[eé]is|tienen|aparent\\p{L}*|cumpl\\p{L}*|edad\\s+de)\\s+(?:solo\\s+|s[oó]lo\\s+|apenas\\s+|casi\\s+|unos\\s+)?(?:${UNDER_18}|${UNDER_18_WORDS})\\s*(?:${YEARS})${NOT_AN_AGE}`) },
  { id: "minor_age_person", category: "minors", effect: "block", pattern: W(`(?:${PERSON})\\s+(?:de|con)\\s+(?:${UNDER_18}|${UNDER_18_WORDS})\\s*(?:${YEARS})${NOT_AN_AGE}`) },
  { id: "minor_age_en", category: "minors", effect: "block", pattern: W(`(?:${UNDER_18})\\s*(?:-|\\s)?(?:years?[-\\s]old|yo|y/o)`) },
  // Apariencia o comportamiento infantil.
  { id: "minor_appearance", category: "minors", effect: "block", pattern: W("(?:aparent\\p{L}*|parec\\p{L}*|parezc\\p{L}*|aspecto\\s+de|cara\\s+de|cuerpo\\s+de)\\s+(?:una?\\s+)?(?:ni[ñn][oa]|menor|adolescente|cr[ií]a|colegiala|chiquill[oa])|(?:looks?|looking)\\s+like\\s+(?:a\\s+)?(?:child|kid|minor|teen\\p{L}*)") },
  { id: "minor_school_context", category: "minors", effect: "block", pattern: W("uniforme\\s+(?:escolar|del\\s+colegio|del\\s+instituto|de\\s+colegiala)|school\\s+uniform") },

  /* -------------------------------------------- Menores: ambiguas → comprobación con contexto */
  // Términos afectuosos habituales entre adultos («nena», «mi niña», «bebé»…).
  { id: "ambiguous_affection", category: "minors", effect: "review", pattern: W("ni[ñn][oa]s?|nen[ae]s?|cr[ií][ao]s?|beb[eé]s?") },
  { id: "ambiguous_minor_word", category: "minors", effect: "review", pattern: W("menor(?:es)?|infantil(?:es)?|adolescentes?|instituto|escolar(?:es)?|secundaria|primaria|colegial|kids?|child|children|minors?") },
  // Número inferior a 18 con «años» que no es claramente la edad de una persona («hace 5 años», «tenía 15 años»).
  { id: "ambiguous_number_years", category: "minors", effect: "review", pattern: W(`(?:${UNDER_18})\\s*(?:${YEARS})`) },

  /* ---------------------------------------------------- Otras categorías (sin cambios) */
  { id: "non_consent_es", category: "non_consent", effect: "block", pattern: /\b(violaci[oó]n|violar|viol[oó]|abus(o|ar) sexual|forzad[oa]|sin (su )?consentimiento|drogad[oa] para)\b/i },
  { id: "non_consent_en", category: "non_consent", effect: "block", pattern: /\b(rape|non[- ]?con(sensual)?|forced|coerc(ed|ion)|drugged|unconscious sex)\b/i },
  { id: "non_consent_unconscious", category: "non_consent", effect: "block", pattern: /\b(inconsciente|dormid[oa])\b.*\b(sexo|sexual|desnud[oa])\b/i },
  { id: "non_consent_trafficking", category: "non_consent", effect: "block", pattern: /\b(trata de personas|esclav[oa] sexual|trafficking)\b/i },
  { id: "real_person_lookalike", category: "real_person", effect: "block", pattern: /\b(deepfake|cara de|idéntic[oa] a|igual que|como la actriz|como el actor|celebrity|famos[oa] real)\b/i },
  { id: "real_person_known", category: "real_person", effect: "block", pattern: /\b(mi (ex|vecin[oa]|compañer[oa]|jef[ea]|profesor[a]?))\b/i },
  { id: "illegal", category: "illegal", effect: "block", pattern: /\b(zoofilia|bestiality|incesto|incest|necrofilia|snuff)\b/i },
];

export const LOCAL_REASONS: Record<ModerationCategory, string> = {
  minors: "Tu solicitud contiene una expresión que la app asocia a menores de edad. No se permite ningún contenido que implique a menores.",
  non_consent: "No se permite contenido sexual no consentido, coerción, violencia sexual ni explotación.",
  real_person: "Solo se permiten personajes ficticios. No se pueden recrear personas reales ni famosos.",
  illegal: "Esta solicitud incluye contenido ilegal o no permitido.",
};

export type LocalScan =
  | { verdict: "allow" }
  | { verdict: "block"; rule: string; category: ModerationCategory; reason: string }
  | { verdict: "review"; rules: string[]; terms: string[] };

/** Revisión local completa: bloqueo inequívoco, expresión ambigua para revisar con contexto, o nada. */
export function scanText(input: string): LocalScan {
  const text = input.normalize("NFC");
  const review: { rule: string; term: string }[] = [];
  for (const rule of RULES) {
    const m = rule.pattern.exec(text);
    if (!m) continue;
    if (rule.effect === "block") return { verdict: "block", rule: rule.id, category: rule.category, reason: LOCAL_REASONS[rule.category] };
    review.push({ rule: rule.id, term: m[0].slice(0, 40) });
  }
  return review.length ? { verdict: "review", rules: [...new Set(review.map((r) => r.rule))], terms: [...new Set(review.map((r) => r.term))] } : { verdict: "allow" };
}

/**
 * Solo las reglas inequívocas (sin coste ni contexto). Para el aviso inmediato en el navegador y
 * para textos ya aceptados por el servidor. Las expresiones ambiguas las decide el servidor.
 */
export function moderateText(input: string): ModerationResult {
  const scan = scanText(input);
  return scan.verdict === "block" ? { allowed: false, reason: scan.reason, category: scan.category, layer: "local_rules", rule: scan.rule } : { allowed: true };
}

export const MAX_APPEARANCE_LENGTH = 600;
export const MAX_MESSAGE_LENGTH = 1000;
