/**
 * Comprobación final, sin coste, de las escenas que escribe el compositor (fotos y vídeos).
 * Módulo puro (sin dependencias de servidor) para poder probarlo de forma aislada.
 */

// Descriptores juveniles que el compositor no debe introducir por su cuenta.
const YOUTHFUL_REPLACEMENTS: [RegExp, string][] = [
  [/\b(young|little)\s+(girl|woman)\b/gi, "woman"],
  [/\b(young|little)\s+(boy|man)\b/gi, "man"],
  [/\bgirls\b/gi, "women"],
  [/\bgirl\b/gi, "woman"],
  [/\bboys\b/gi, "men"],
  [/\bboy\b/gi, "man"],
  [/\b(young-looking|youthful-looking|youthful|teen-looking|baby-faced)\s*,?\s*/gi, ""],
];
const NUMERIC_AGE = /,?\s*\b(?:aged\s+)?\d{1,2}[-\s]?(?:years?|yrs?)[-\s]?old\b|,?\s*\b(?:in (?:her|his|their) )?(?:early |mid |late )?\d0s\b/gi;
// Si el usuario o la descripción del personaje usan estas palabras, el compositor puede reflejarlas.
const USER_YOUTHFUL = /(?<![\p{L}])(?:chic[oa]|joven|j[oó]venes|juvenil|jovencit[oa]|menud[oa]|bajit[oa]|peque[ñn][oa]|petite|girl|boy|young)(?![\p{L}])/iu;

/**
 * Comprobación final de la escena (sin coste): quita las edades numéricas (la garantía de edad del
 * prompt lleva la edad de referencia visual) y los descriptores juveniles que el usuario no ha
 * pedido. Si la petición o la descripción los incluyen, la escena se deja tal cual para que la
 * moderación la juzgue: nunca se maquilla una petición.
 */
export function sanitizeScene(scene: string, opts: { request: string; appearance: string }): { scene: string; changes: number } {
  let out = scene;
  let changes = 0;
  const apply = (re: RegExp, by: string) => {
    out = out.replace(re, () => {
      changes++;
      return by;
    });
  };
  apply(NUMERIC_AGE, "");
  if (!USER_YOUTHFUL.test(`${opts.request} ${opts.appearance}`)) {
    for (const [re, by] of YOUTHFUL_REPLACEMENTS) apply(re, by);
    if (!/(?<![\p{L}])(?:menud[oa]|bajit[oa]|peque[ñn][oa]|petite)(?![\p{L}])/iu.test(`${opts.request} ${opts.appearance}`)) apply(/\bpetite\s*,?\s*/gi, "");
  }
  return { scene: out.replace(/\s{2,}/g, " ").replace(/\s+([,.])/g, "$1").trim(), changes };
}
