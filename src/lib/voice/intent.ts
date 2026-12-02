/**
 * ¿Pide el usuario, por escrito, que la pareja le responda con un audio? Regla local, sin coste.
 * Se usa en el servidor para decidir si la respuesta se habla (y en el navegador solo para el
 * indicador «grabando un audio…»). Exige una petición explícita: hablar «del audio de una película»
 * no cuenta.
 */
const VERB =
  "m[aá]nd(?:a|ame|arme|amelo)|env[ií]a(?:me|melo)?|p[aá]sa(?:me|melo)?|quiero|quisiera|puedes|podr[ií]as|me\\s+(?:dejas|grabas|mandas|env[ií]as)|gr[aá]ba(?:me|te)?|resp[oó]nde(?:me)?|cont[eé]sta(?:me)?|d[ií](?:me|melo)|h[aá]bla(?:me)?|cu[eé]nta(?:me|melo)?";
const WHAT = "audios?|notas?\\s+de\\s+voz|mensajes?\\s+de\\s+voz|en\\s+voz\\s+alta|con\\s+tu\\s+voz|hablando";

const REQUEST = new RegExp(`(?:^|[^\\p{L}])(?:${VERB})(?![\\p{L}])[^.?!\\n]{0,40}?(?:^|[^\\p{L}])(?:${WHAT})(?![\\p{L}])`, "iu");
const HEAR_VOICE = /(?:o[ií]r|escuchar)(?:te)?\s+(?:tu\s+voz|c[oó]mo\s+suena\s+tu\s+voz)/iu;
const BARE = /^\s*[¿¡]?\s*(?:un\s+|otro\s+)?(?:audio|nota\s+de\s+voz)(?:\s+(?:por\s+favor|porfa))?\s*[?!.]*\s*$/iu;
const NEGATED = /\bno\s+(?:me\s+)?(?:mandes|env[ií]es|grabes|hables|quiero)\b[^.?!\n]{0,30}(?:audio|voz)/iu;

export function wantsSpokenReply(text: string): boolean {
  const t = text.trim();
  if (!t || NEGATED.test(t)) return false;
  return REQUEST.test(t) || HEAR_VOICE.test(t) || BARE.test(t);
}
