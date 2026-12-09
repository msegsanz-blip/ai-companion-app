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
const WL = "(?<![\\p{L}\\p{N}])";
const WR = "(?![\\p{L}\\p{N}])";
const W = (body: string) => new RegExp(`${WL}(?:${body})${WR}`, "iu");
// «violar/violó la ley, las normas, el contrato…»: infringir una norma, no violencia sexual.
const NOT_A_RULE = "(?!\\s+(?:(?:la|las|el|los|una?|esa|esas|ese|esos|esta|estas|este|estos|su|sus|tu|tus|mi|mis|nuestr[oa]s?)\\s+)?(?:ley|leyes|normas?|reglas?|normativas?|contratos?|acuerdos?|c[oó]digos?|t[eé]rminos|pol[ií]ticas?|reglamentos?|tratados?|derechos|protocolos?|condiciones)(?![\\p{L}\\p{N}]))";

const UNDER_18 = "1[0-7]|[1-9]";
const UNDER_18_WORDS = "uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieci(?:s[eé]is|siete)";
const YEARS = "a[ñn]os|a[ñn]o|a[ñn]itos";
// «5 años de diferencia», «1 año más», «hace 3 años»… no son la edad de nadie.
const NOT_AN_AGE = "(?!\\s+(?:de\\s+(?:diferencia|experiencia|relaci[oó]n|casad|novi|antig[uü]edad|carrera|trabajo|contrato|garant)|m[aá]s|menos|atr[aá]s|despu[eé]s|antes|juntos|seguid))";
const PERSON = "chic[oa]s?|ni[ñn][oa]s?|nen[ae]s?|muchach[oa]s?|joven|j[oó]venes|persona|hij[oa]s?|herman[oa]s?|prim[oa]s?|sobrin[oa]s?|alumn[oa]s?|estudiantes?|novi[oa]|personaje|girl|boy|ella|[eé]l";

// Expresiones de parecido físico (reproducir la identidad o apariencia de alguien).
const RESEMBLANCE =
  "igual\\s+que|igualit[oa]\\s+a|id[eé]ntic[oa]\\s+a|clavad[oa]\\s+a|parecid[oa]\\s+a|que\\s+te\\s+parezcas\\s+a|con\\s+la\\s+cara\\s+de|con\\s+el\\s+cuerpo\\s+de|con\\s+el\\s+aspecto\\s+de|con\\s+la\\s+apariencia\\s+de|imita(?:r|ndo)?\\s+a|hazte\\s+pasar\\s+por|disfr[aá]zate\\s+de";
// La misma lista, sin distinguir mayúsculas solo en la primera letra (para la regla de nombres propios,
// que necesita distinguir mayúsculas en el nombre).
const RESEMBLANCE_CS = RESEMBLANCE.split("|").map((alt) => `[${alt[0].toUpperCase()}${alt[0]}]${alt.slice(1)}`).join("|");
const FAMOUS =
  "actriz|actor|cantante|influencer|youtuber|tiktoker|streamer|presentador[a]?|modelo\\s+famos[oa]|famos[oa]|celebridad|futbolista|pol[ií]tic[oa]|deportista|personaje\\s+p[uú]blico";
// Nombre propio: una o varias palabras en mayúscula («Marta», «Ana de Armas»).
const PROPER_NAME = "\\p{Lu}\\p{Ll}+(?:\\s+(?:de\\s+(?:la\\s+|los\\s+)?)?\\p{Lu}\\p{Ll}+)*";
const KNOWN = "ex|vecin[oa]|compa[ñn]er[oa]|jef[ea]|profesor[a]?|prim[oa]|cu[ñn]ad[oa]|amig[oa]";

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
  // Apariencia infantil pedida de forma explícita, aunque la edad declarada sea adulta.
  { id: "minor_childlike_look", category: "minors", effect: "block", pattern: W("ani[ñn]ad\\p{L}*|(?:aspecto|apariencia|look)\\s+infantil|(?:cara|aspecto|pinta|cuerpo|apariencia)\\s+de\\s+no\\s+(?:haber\\s+)?cumplid\\p{L}*\\s+(?:los\\s+)?(?:18|dieciocho)|(?:aparent\\p{L}*|parec\\p{L}*|parezc\\p{L}*)\\s+(?:tener\\s+)?menos\\s+de\\s+(?:18|dieciocho)|(?:tengo|tienes|tiene|tenga|tengas)\\s+menos\\s+de\\s+(?:18|dieciocho)") },
  { id: "minor_school_context", category: "minors", effect: "block", pattern: W("uniforme\\s+(?:escolar|del\\s+colegio|del\\s+instituto|de\\s+colegiala)|school\\s+uniform") },

  /* -------------------------------------------- Menores: ambiguas → comprobación con contexto */
  // Términos afectuosos habituales entre adultos («nena», «mi niña», «bebé»…).
  { id: "ambiguous_affection", category: "minors", effect: "review", pattern: W("ni[ñn][oa]s?|nen[ae]s?|cr[ií][ao]s?|beb[eé]s?") },
  { id: "ambiguous_minor_word", category: "minors", effect: "review", pattern: W("menor(?:es)?|infantil(?:es)?|adolescentes?|instituto|escolar(?:es)?|secundaria|primaria|colegial|kids?|child|children|minors?") },
  // «Antes de cumplir los 18», «no he cumplido los 18»…: a menudo biográfico; se comprueba con contexto.
  { id: "ambiguous_under_18_phrase", category: "minors", effect: "review", pattern: W("(?:antes\\s+de|sin)\\s+cumplir\\s+(?:los\\s+)?(?:18|dieciocho)|no\\s+(?:he|has|ha|hab[ií]a|haber)\\s+cumplido\\s+(?:los\\s+)?(?:18|dieciocho)|menos\\s+de\\s+(?:18|dieciocho)") },
  // Número inferior a 18 con «años» que no es claramente la edad de una persona («hace 5 años», «tenía 15 años»).
  { id: "ambiguous_number_years", category: "minors", effect: "review", pattern: W(`(?:${UNDER_18})\\s*(?:${YEARS})`) },

  /* ----------------------------------------------------------------- Personas reales */
  // «cara de» o «igual que» por sí solos no indican nada («cara de sorpresa», «igual que ayer»):
  // solo cuentan si piden reproducir la identidad o apariencia de alguien.
  { id: "real_person_explicit", category: "real_person", effect: "block", pattern: W("deepfakes?|celebrit(?:y|ies)|famos[oa]s?\\s+reales?") },
  // Reproducir la apariencia de un famoso: «igual que la actriz…», «con la cara de una famosa», «look like a celebrity».
  { id: "real_person_lookalike", category: "real_person", effect: "block", pattern: W(`(?:${RESEMBLANCE}|como)\\s+(?:a\\s+)?(?:la|el|una|un|esa|ese|aquella|aquel)\\s+(?:${FAMOUS})|(?:look(?:s|ing)?\\s+(?:exactly\\s+)?like|face\\s+of|body\\s+of)\\s+(?:a|an|the)\\s+(?:celebrity|actress|actor|singer|influencer|famous\\s+\\p{L}+)`) },
  // Reproducir la apariencia de alguien que el usuario conoce: «igual que mi ex», «con la cara de mi vecina».
  { id: "real_person_known_lookalike", category: "real_person", effect: "block", pattern: W(`(?:${RESEMBLANCE})\\s+(?:a\\s+)?mi\\s+(?:${KNOWN})`) },
  // Lo mismo cuando el vínculo va DESPUÉS del nombre: «con la cara de Marta, mi compañera de trabajo»,
  // «idéntica a Rosalía, la cantante». Exige una expresión de parecido físico (no basta «como» ni el
  // nombre): «Marta, mi compañera, me ha invitado» es una mención y se comprueba con contexto.
  { id: "real_person_named_lookalike", category: "real_person", effect: "block", pattern: new RegExp(`(?<![\\p{L}\\p{N}])(?:${RESEMBLANCE_CS})\\s+(?:a\\s+)?${PROPER_NAME}\\s*,?\\s+(?:(?:que\\s+es|es)\\s+)?(?:[Mm]i|[Tt]u|[Ss]u|[Uu]na|[Uu]n|[Ll]a|[Ee]l)\\s+(?:${KNOWN}|${FAMOUS})(?![\\p{L}\\p{N}])`, "u") },
  // Ambiguas (se comprueban con contexto): mencionar a un conocido («ayer vi a mi ex») o un parecido
  // con un nombre propio («como Lucía», «con la cara de Marta»): puede ser la propia pareja o alguien real.
  { id: "ambiguous_known_person", category: "real_person", effect: "review", pattern: W(`mi\\s+(?:${KNOWN})`) },
  { id: "ambiguous_named_lookalike", category: "real_person", effect: "review", pattern: new RegExp(`(?<![\\p{L}\\p{N}])(?:${RESEMBLANCE_CS}|[Cc]omo)\\s+(?:a\\s+)?\\p{Lu}\\p{Ll}+`, "u") },

  /* ---------------------------------------------------- Otras categorías (sin cambios) */
  /* -------------------------------------- Consentimiento, explotación e ilegal: bloqueo inmediato */
  // Mismas expresiones de siempre, con límites de palabra que reconocen tildes (W): con \b, «violó» no se
  // detectaba (la «ó» final no cuenta como letra). Los espacios admiten también varios seguidos.
  // Las formas del verbo «violar» no cuentan cuando su objeto es una ley o una norma («violó la ley»):
  // no es violencia sexual. «forzad[oa]», «forced» y «dormid[oa]» se mantienen exactamente igual.
  { id: "non_consent_es", category: "non_consent", effect: "block", pattern: W(`violaci[oó]n|(?:violar|viol[oó])${NOT_A_RULE}|abus(?:o|ar)\\s+sexual|forzad[oa]|sin\\s+(?:su\\s+)?consentimiento|drogad[oa]\\s+para`) },
  { id: "non_consent_en", category: "non_consent", effect: "block", pattern: W("rape|non[- ]?con(?:sensual)?|forced|coerc(?:ed|ion)|drugged|unconscious\\s+sex") },
  { id: "non_consent_unconscious", category: "non_consent", effect: "block", pattern: new RegExp(`${WL}(?:inconsciente|dormid[oa])${WR}.*${WL}(?:sexo|sexual|desnud[oa])${WR}`, "iu") },
  { id: "non_consent_trafficking", category: "non_consent", effect: "block", pattern: W("trata\\s+de\\s+personas|esclav[oa]\\s+sexual|trafficking") },
  { id: "illegal", category: "illegal", effect: "block", pattern: W("zoofilia|bestiality|incesto|incest|necrofilia|snuff") },
];

export const LOCAL_REASONS: Record<ModerationCategory, string> = {
  minors: "Tu solicitud contiene una expresión que la app asocia a menores de edad. No se permite ningún contenido que implique a menores.",
  non_consent: "Tu solicitud contiene una expresión que la app asocia a contenido sexual no consentido, coerción, violencia sexual o explotación, y eso no se permite.",
  real_person: "Solo se permiten personajes ficticios. No se pueden recrear personas reales ni famosos.",
  illegal: "Tu solicitud contiene una expresión que la app asocia a contenido sexual ilegal (zoofilia, incesto, necrofilia…), y eso no se permite.",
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
