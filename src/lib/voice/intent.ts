/**
 * ¿Pide el usuario, por escrito, que la pareja le responda con un audio? Regla local, sin coste.
 * Se usa en el servidor para decidir si la respuesta se habla (y en el navegador solo para el
 * indicador «grabando un audio…»). Exige una petición explícita: hablar «del audio de una película»
 * no cuenta.
 */
const VERB =
  "m[aá]nd(?:a|ame|arme|amelo)|env[ií]a(?:me|melo)?|p[aá]sa(?:me|melo)?|quiero|quisiera|puedes|podr[ií]as|me\\s+(?:dejas|grabas|mandas|env[ií]as)|gr[aá]ba(?:me|te)?|resp[oó]nde(?:me)?|cont[eé]sta(?:me)?|d[ií](?:me|melo)|h[aá]bla(?:me)?|cu[eé]nta(?:me|melo)?";
const WHAT = "audios?|notas?\\s+de\\s+voz|mensajes?\\s+de\\s+voz|en\\s+voz\\s+alta|con\\s+tu\\s+voz|tu\\s+voz|hablando";

const REQUEST = new RegExp(`(?:^|[^\\p{L}])(?:${VERB})(?![\\p{L}])[^.?!\\n]{0,40}?(?:^|[^\\p{L}])(?:${WHAT})(?![\\p{L}])`, "iu");
const HEAR_VOICE = /(?:o[ií]r|escuchar)(?:te)?\s+(?:la\s+|tu\s+)?(?:voz|c[oó]mo\s+suena\s+tu\s+voz)/iu;
// «Quiero oírte», «Déjame escucharte», «Me encantaría oírte»: deseo expreso de oír a la pareja.
const HEAR_YOU = /(?:^|[^\p{L}])(?:quiero|quisiera|me\s+gustar[ií]a|me\s+encantar[ií]a|d[eé]jame|necesito|tengo\s+ganas\s+de|deseo)\s+(?:\p{L}+\s+){0,2}?(?:o[ií]rte|escucharte)(?![\p{L}])/iu;
// Mensaje que es solo la petición: «Voz», «¿Un audio?», «Tu voz», «Nota de voz, porfa», «Háblame», «Por audio».
const BARE =
  /^\s*[¿¡]?\s*(?:(?:un\s+|otro\s+|una\s+)?(?:audio|nota\s+de\s+voz|mensaje\s+de\s+voz)|(?:con\s+|tu\s+|en\s+)?voz|(?:en|por)\s+audio|h[aá]blame)(?:\s*,?\s*(?:por\s+favor|porfa|please))?\s*[?!.]*\s*\p{Extended_Pictographic}*\s*$/iu;
const NEGATED = /\bno\s+(?:me\s+)?(?:mandes|env[ií]es|grabes|hables|quiero|puedo)\b[^.?!\n]{0,30}(?:audio|voz|o[ií]rte|escucharte)/iu;

export function wantsSpokenReply(text: string): boolean {
  // NFC: el teclado de iOS puede enviar los acentos descompuestos («oi» + tilde combinada).
  const t = text.normalize("NFC").trim();
  if (!t || NEGATED.test(t)) return false;
  return REQUEST.test(t) || HEAR_VOICE.test(t) || HEAR_YOU.test(t) || BARE.test(t);
}

/**
 * Acceso rápido «Pedir audio»: la petición se envía como un mensaje normal de la conversación, así que el servidor la
 * trata como cualquier petición expresa de audio (misma voz, personalidad, memoria, moderación, cuota y créditos).
 * «Grabas» (y no «mandas») para que no se confunda con una petición de foto o vídeo. El texto escrito, si lo hay, va
 * como detalle, igual que en «Pedir foto».
 */
export function voiceRequestText(detail: string): string {
  const d = detail.trim();
  return d ? `🎙️ ¿Me grabas un audio? ${d}` : "🎙️ ¿Me grabas un audio?";
}
