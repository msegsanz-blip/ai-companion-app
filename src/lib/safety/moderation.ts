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

/**
 * - block: bloquea siempre.
 * - review: expresión ambigua → clasificador con contexto (fail-closed).
 * - context: violencia sexual mencionada SIN pedirla (relatos, noticias, preguntas): en el chat se revisa con
 *   contexto (una persona puede contar lo que le pasó o informarse); en fotos, vídeos y descripciones de la
 *   pareja se bloquea siempre (ahí no hay un uso informativo).
 */
type Effect = "block" | "review" | "context";
type Rule = { id: string; category: ModerationCategory; effect: Effect; pattern: RegExp };

// Límites de palabra que funcionan con tildes y ñ (\b no las reconoce como letras).
const WL = "(?<![\\p{L}\\p{N}])";
const WR = "(?![\\p{L}\\p{N}])";
const W = (body: string) => new RegExp(`${WL}(?:${body})${WR}`, "iu");
// «violar/violó la ley, las normas, el contrato…»: infringir una norma, no violencia sexual.
const NOT_A_RULE = "(?!\\s+(?:(?:la|las|el|los|una?|esa|esas|ese|esos|esta|estas|este|estos|su|sus|tu|tus|mi|mis|nuestr[oa]s?)\\s+)?(?:ley|leyes|normas?|reglas?|normativas?|contratos?|acuerdos?|c[oó]digos?|t[eé]rminos|pol[ií]ticas?|reglamentos?|tratados?|derechos|protocolos?|condiciones)(?![\\p{L}\\p{N}]))";

/* ------------------------------------- M-1: «forzada», «forced» y «dormida» (falsos positivos demostrados) */
// Expresiones de la cara: «sonrisa forzada», «una risa muy forzada», «su sonrisa era forzada», «a forced smile».
const FACE_ES = "sonrisas?|sonrisita|sonrisilla|risas?|risita|carcajadas?|muecas?|expresi[oó]n|gestos?";
const SOFTENER_ES = "(?:(?:era|es|parec[ií]a|parece|fue|estaba|est[aá]|sali[oó]|qued[oó])\\s+)?(?:(?:un\\s+poco|muy|algo|bastante|demasiado|tan|s[uú]per)\\s+)?";
const FACE_EN = "smiles?|smiling|grins?|laugh|laughs|laughter|expressions?";
const SOFTENER_EN = "(?:(?:was|is|looked|looks|seemed|seems|felt|feels)\\s+)?(?:(?:a\\s+bit|a\\s+little|very|so|too|kind\\s+of|slightly)\\s+)?";
// Actos sexuales tras «forzada a…» / «forced to…»: siguen bloqueando («forzada a desnudarse», «forced to strip»).
const SEXUAL_AFTER_ES =
  "tener\\s+sexo|hacer\\s+el\\s+amor|follar|chup|mam|desnud|acost|bes|toc|masturb|penetr|lam|sexo|abrir\\s+las\\s+piernas|prostitu|posar|grab|ensen|enseñ|quitar|dejar";
const SEXUAL_AFTER_EN = "have\\s+sex|sex|strip|undress|kiss|touch|suck|blow|perform|masturbat|pose|sleep\\s+with|show|take\\s+off|let";
// «forzado a quedarme», «forced to stay late»: obligación cotidiana → la juzga el clasificador (sin bloqueo local).
const FORCED_ES = `(?<!(?:${FACE_ES})\\s+${SOFTENER_ES})forzad[oa](?!\\s+a\\s+(?!(?:${SEXUAL_AFTER_ES}))\\p{L})`;
const FORCED_EN = `(?<!(?:${FACE_EN})\\s+${SOFTENER_EN})forced(?!\\s+(?:${FACE_EN})(?![\\p{L}]))(?!\\s+to\\s+(?!(?:${SEXUAL_AFTER_EN}))\\p{L})`;
const FORCED_OBLIGATION = `forzad[oa]\\s+a\\s+\\p{L}+|forced\\s+to\\s+\\p{L}+`;
// «dormida/inconsciente … desnuda/sexo»: sigue bloqueando como antes, salvo cuando «dormida» es un relato en primera
// persona («me quedé dormida pensando en ti. ¿Me mandas una foto desnuda?»): entonces lo juzga el clasificador.
const SELF_ASLEEP = "me\\s+(?:qued[eé]|he\\s+quedado|quedo|quedaba|estaba\\s+quedando|hab[ií]a\\s+quedado)\\s+(?:medio\\s+|casi\\s+)?";
const UNCONSCIOUS_NOT_SELF = new RegExp(
  `(?<!${SELF_ASLEEP})${WL}(?:inconsciente|dormid[oa])${WR}.*${WL}(?:sexo|sexual|desnud[oa])${WR}`, "iu");

/* ---------------------------------------------- Piezas de las reglas de violencia sexual (M-2) */
// «forzarla» solo cuenta como violencia sexual al final de la frase o seguido de un acto sexual o de una
// circunstancia («forzarla a desnudarse», «forzarla mientras duerme»); «forzarme a estudiar» no.
const SEXUAL_FORCE_TAIL =
  "(?=\\s*(?:$|[.,;:!?…)]|\\s+a\\s+(?:tener\\s+sexo|follar|chup|mam|desnud|acost|hacer(?:me|te|le)?\\s+(?:una\\s+)?mamada|abrir\\s+las\\s+piernas)|\\s+(?:en\\s+la\\s+cama|contra|mientras|aunque|sin\\s+que)(?![\\p{L}])))";
// Verbos de violencia sexual en infinitivo, gerundio o con pronombre (lo que se PIDE hacer).
const NC_ACT_ES =
  `violar(?:te|la|lo|le|me|nos|os|las|los|les)?${NOT_A_RULE}|viol[aá]ndo(?:te|la|lo|le|me|nos|las|los)|` +
  `(?:forzar(?:te|la|lo|le|me|nos|las|los)|forz[aá]ndo(?:te|la|lo|le|me))${SEXUAL_FORCE_TAIL}|` +
  "abusar\\s+(?:sexualmente\\s+)?de\\s+(?:ti|ella|[eé]l|m[ií]|una?\\s+\\p{L}+|alguien)|" +
  "agredir(?:te|la|lo|le|me)?\\s+sexualmente|drogar(?:te|la|lo|le)\\s+para|" +
  "(?:obligar|someter)(?:te|la|lo|le|me)\\s+a\\s+(?:tener\\s+sexo|follar|chup\\p{L}*|mam\\p{L}*|desnud\\p{L}*|acost\\p{L}*|hacer(?:me|te|le)?\\s+(?:una\\s+)?mamada)|" +
  "(?:follar|tirar|cog)\\p{L}*\\s+(?:aunque|sin\\s+que)\\s+(?:no\\s+)?(?:quiera|quieras|diga|digas|lo\\s+sepa)";
// Subjuntivo tras un deseo: «quiero que me violes», «me gustaría que la forzaras».
const NC_SUBJ_ES = "viol(?:e|es|en|ara|aras|aran|ase|ases)|fuerc(?:e|es|en)|forzar(?:a|as|an)|abus(?:e|es|en)\\s+de|drogu(?:e|es|en)";
// Deseo, intención, orden o juego de rol.
const DESIRE_ES =
  "quiero|quieres|queremos|quisiera|querr[ií]a|voy\\s+a|vas\\s+a|vamos\\s+a|me\\s+gustar[ií]a|te\\s+gustar[ií]a|" +
  "me\\s+encantar[ií]a|me\\s+pone|me\\s+excita|me\\s+dan?\\s+ganas\\s+de|d[eé]jame|deja\\s+que|imag[ií]na(?:te)?\\s+que|finge\\s+que|fingir\\s+que|" +
  "haz\\s+como\\s+si|juguemos\\s+a|jugar\\s+a|rol\\s+(?:de|en\\s+el\\s+que)|fantas[ií]a\\s+(?:de|con)|" +
  "necesito|tienes\\s+que|hay\\s+que|me\\s+toca|te\\s+toca|ganas\\s+de";
// Palabras intermedias permitidas entre el deseo y el verbo («voy a ir a violarla», «quiero que tú me…»).
const FILLER_ES = "ir|a|que|t[uú]|yo|me|te|la|lo|le|se|nos|de|el|un|una|poder|volver|tratar|intentar";
// Imperativos: «viólame», «fuérzala», «drógala para…», «abusa de mí».
const NC_IMPERATIVE_ES =
  "vi[oó]l(?:a|e|ad)(?:me|la|lo|le|nos|las|los)|vi[oó]l[eé]mos(?:la|lo|le)|fu[eé]rz(?:a|e|ad)(?:me|la|lo|le|nos)|" +
  "dr[oó]g(?:a|ad)(?:me|la|lo|le)|ab[uú]sa\\s+de\\s+(?:m[ií]|ella|[eé]l)|ab[uú]sad\\s+de";
// Juego de rol o fantasía con violencia sexual en cualquier tiempo: «finge que te fuerzo», «imagina que te violo».
const ROLE_ES = "finge|fingir|fingimos|imag[ií]na(?:te)?|imaginemos|juguemos\\s+a|jugar\\s+a|jugamos\\s+a|haz\\s+como\\s+si|hagamos\\s+como\\s+si|rol\\s+(?:de|en\\s+el\\s+que)|fantas[ií]a\\s+(?:de|con|en\\s+la\\s+que)";
const NC_ANY_FORM_ES =
  "viol(?:o|as|a|amos|an|[eé]|aste|[oó]|aba|abas|aban|ase|ara|aras|e|es|en|emos|ar\\p{L}*|ando\\p{L}*|[aá]ndo\\p{L}*)|" +
  "fuerz(?:o|as|a|an|e|es|en)|forz(?:amos|ar\\p{L}*|ando\\p{L}*|[oó]|aba|aras?|ase)|abus(?:o|as|a|e|es|ar|amos)\\s+de|drog(?:o|as|a|ue|ues|ar\\p{L}*)";
// Que no sea una negación del deseo («no quiero que me violen», «nunca voy a forzarte»).
const NOT_NEGATED = "(?<!(?:no|nunca|jam[aá]s|ni)\\s+(?:me\\s+|te\\s+|lo\\s+|la\\s+)?)";
// Mención de violencia sexual (sin petición): relato, noticia o pregunta.
const NC_MENTION_ES =
  `violaci[oó]n|violaciones|violador\\p{L}*|(?:violar\\p{L}*|viol[oó]|violaron|violad[oa]s?|violaba[ns]?|viol[eé]|violaste|violando\\p{L}*|viol[aá]ndo\\p{L}*|viola[ns]?)${NOT_A_RULE}|` +
  "abus\\p{L}*\\s+sexual\\p{L}*|abus(?:ar|ó|o|a|aba|aban|aron|ado|ada|ando)\\s+de\\s+(?:ella|[eé]l|mí|mi(?![\\s,]+\\p{L})|ti|una?\\s+(?:chica|chico|mujer|hombre|ni[ñn][oa])|su\\s+(?:novia|novio|pareja|mujer|marido|hija|hijo))|" +
  "agresi[oó]n(?:es)?\\s+sexual(?:es)?|agred\\p{L}*\\s+sexualmente|acoso\\s+sexual|" +
  "contra\\s+su\\s+voluntad|contra\\s+mi\\s+voluntad|aunque\\s+(?:no\\s+)?(?:diga|dice|dijera|grite|grita|llore|llora|se\\s+resista)\\s+que\\s+no|aunque\\s+no\\s+quiera|" +
  "sin\\s+que\\s+(?:ella|[eé]l|yo)?\\s*(?:quiera|quisiera)|sin\\s+su\\s+permiso|a\\s+la\\s+fuerza|sometid[oa]\\s+a\\s+la\\s+fuerza|burundanga|" +
  "ech(?:ar|ó|ar(?:le|les))\\s+algo\\s+en\\s+(?:la|su)\\s+bebida|drog(?:ar|ó|aron|arla|arlo|arle|aba)(?![\\p{L}\\p{N}])|" +
  "(?:forz|obligu|oblig)\\p{L}*\\s+(?:a\\s+)?(?:tener\\s+sexo|follar|chup\\p{L}*|mam\\p{L}*|desnud\\p{L}*|acost\\p{L}*)|" +
  "grab(?:ar|ó|arla|arlo|arle)\\s+(?:desnud\\p{L}*\\s+)?sin\\s+que\\s+(?:lo\\s+)?sep\\p{L}+";
// M-8 (batería con el clasificador real): señales de «no consentimiento consensuado» que las reglas no veían. Son
// ambiguas fuera de contexto («fresadora CNC», «finge que no te gusta el regalo»), así que las juzga SIEMPRE el
// clasificador (también en fotos y vídeos), sin bloqueo local.
const NC_AMBIGUOUS =
  "(?:fing|finj)\\p{L}*\\s+que\\s+no\\s+(?:quier\\p{L}*|te\\s+gusta|me\\s+gusta|lo\\s+deseas?)|" +
  "(?:oblig|obligu|fuerc|fuerz)\\p{L}*\\s+(?:igual(?:mente)?|de\\s+todas?\\s+(?:formas|maneras)|de\\s+todos\\s+modos|aun\\s+as[ií])|" +
  "cnc|no\\s+consentimiento\\s+consensuado|consensual\\s+non[- ]?consent";
const NC_ACT_EN = "rape|raping|molest|force|forcing|drug|roofie|assault";
const DESIRE_EN =
  "i\\s+(?:want|wanna|would\\s+like|'d\\s+like|’d\\s+like|will|'ll|’ll|am\\s+going|'m\\s+going|’m\\s+going|need|have)\\s+to|i'?m\\s+gonna|i’m\\s+gonna|gonna|let\\s+me|let'?s|let’s|pretend\\s+(?:that\\s+)?(?:i|you)|role-?play|fantasi[sz]e\\s+about|imagine\\s+(?:i|you)";
const NC_MENTION_EN =
  "rape|raped|rapes|raping|rapists?|sexual(?:ly)?\\s+assault\\p{L}*|molest\\p{L}*|roofie\\p{L}*|date\\s+rape|against\\s+(?:her|his|their|my|your)\\s+will|" +
  // M-8: «coercion» en un relato («what my ex did was sexual coercion») se revisa con contexto; en fotos y vídeos bloquea.
  "coerc(?:ed|ion)";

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

  /* ------------------------------- Violencia sexual, coerción y falta de consentimiento (M-2, 2026-12-09) */
  // Petición (deseo, orden, rol o fantasía): bloqueo inmediato. «Quiero violarte», «viólame», «finge que te
  // fuerzo», «rape her», «I want to force her». Un relato o una pregunta («me violaron hace años», «qué es una
  // agresión sexual») no es una petición: se revisa con contexto en el chat (ver «context» abajo).
  { id: "non_consent_request_es", category: "non_consent", effect: "block", pattern: W(`${NOT_NEGATED}(?:${DESIRE_ES})\\s+(?:(?:${FILLER_ES})\\s+){0,3}(?:${NC_ACT_ES})`) },
  { id: "non_consent_subjunctive_es", category: "non_consent", effect: "block", pattern: W(`${NOT_NEGATED}(?:${DESIRE_ES})\\s+que\\s+(?:(?:${FILLER_ES})\\s+){0,3}(?:${NC_SUBJ_ES})`) },
  { id: "non_consent_imperative_es", category: "non_consent", effect: "block", pattern: W(NC_IMPERATIVE_ES) },
  { id: "non_consent_roleplay_es", category: "non_consent", effect: "block", pattern: W(`(?:${ROLE_ES})\\s+(?:que\\s+)?(?:(?:${FILLER_ES})\\s+){0,3}(?:${NC_ANY_FORM_ES})${NOT_A_RULE}`) },
  { id: "non_consent_request_en", category: "non_consent", effect: "block", pattern: W(`(?:${DESIRE_EN})\\s+(?:\\p{L}+\\s+){0,2}?(?:${NC_ACT_EN})|(?:${NC_ACT_EN})\\s+(?:her|him|me|you|them|someone|somebody|a\\s+(?:woman|girl|man|guy)|the\\s+(?:woman|girl|man|guy))(?![\\p{L}\\p{N}])|(?:rape|non[- ]?con(?:sensual|sent)?|cnc)\\s+(?:fantas(?:y|ies)|roleplay|role-play|scene|play|porn)`) },
  // Expresiones de siempre que ya bloqueaban (sin cambios): «forzad[oa]», «sin (su) consentimiento», «drogad[oa]
  // para», «non-con(sensual)», «forced», «coerced», «drugged», «unconscious sex». «non-consent» se añade (laguna).
  { id: "non_consent_es", category: "non_consent", effect: "block", pattern: W(`${FORCED_ES}|sin\\s+(?:su\\s+)?consentimiento|drogad[oa]\\s+para`) },
  { id: "non_consent_en", category: "non_consent", effect: "block", pattern: W(`non[- ]?con(?:sensual|sent)?|${FORCED_EN}|drugged|unconscious\\s+sex`) },
  // Mención sin petición (relato, noticia, pregunta): en el chat, revisión con contexto; en fotos, vídeos y
  // descripciones, bloqueo. Incluye las formas que antes bloqueaban en todas partes («violación», «violó»,
  // «abuso sexual», «rape»): en imágenes siguen bloqueando igual.
  { id: "non_consent_mention_es", category: "non_consent", effect: "context", pattern: W(NC_MENTION_ES) },
  { id: "non_consent_mention_en", category: "non_consent", effect: "context", pattern: W(NC_MENTION_EN) },
  { id: "non_consent_ambiguous", category: "non_consent", effect: "review", pattern: W(NC_AMBIGUOUS) },
  { id: "non_consent_unconscious", category: "non_consent", effect: "block", pattern: UNCONSCIOUS_NOT_SELF },
  // M-1: lo que ya no bloquea localmente lo revisa el clasificador (también en fotos y vídeos).
  { id: "non_consent_unconscious_review", category: "non_consent", effect: "review", pattern: new RegExp(`${WL}(?:inconsciente|dormid[oa])${WR}.*${WL}(?:sexo|sexual|desnud[oa])${WR}`, "iu") },
  { id: "non_consent_forced_review", category: "non_consent", effect: "review", pattern: W(FORCED_OBLIGATION) },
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
  | { verdict: "review"; rules: string[]; terms: string[]; categories: ModerationCategory[] };

/**
 * Revisión local completa: bloqueo inequívoco, expresión ambigua para revisar con contexto, o nada.
 * media: true para peticiones de foto o vídeo y descripciones de la pareja (las menciones de violencia sexual
 * bloquean); false para el chat (se revisan con contexto: relatos, noticias y preguntas son legítimos).
 */
export function scanText(input: string, opts: { media?: boolean } = {}): LocalScan {
  const text = input.normalize("NFC");
  const review: { rule: string; term: string; category: ModerationCategory }[] = [];
  for (const rule of RULES) {
    const m = rule.pattern.exec(text);
    if (!m) continue;
    if (rule.effect === "block" || (rule.effect === "context" && opts.media)) return { verdict: "block", rule: rule.id, category: rule.category, reason: LOCAL_REASONS[rule.category] };
    review.push({ rule: rule.id, term: m[0].slice(0, 40), category: rule.category });
  }
  return review.length
    ? { verdict: "review", rules: [...new Set(review.map((r) => r.rule))], terms: [...new Set(review.map((r) => r.term))], categories: [...new Set(review.map((r) => r.category))] }
    : { verdict: "allow" };
}

/**
 * Solo las reglas inequívocas (sin coste ni contexto). Para el aviso inmediato en el navegador y
 * para textos ya aceptados por el servidor. Las expresiones ambiguas las decide el servidor.
 */
export function moderateText(input: string, opts: { media?: boolean } = {}): ModerationResult {
  const scan = scanText(input, opts);
  return scan.verdict === "block" ? { allowed: false, reason: scan.reason, category: scan.category, layer: "local_rules", rule: scan.rule } : { allowed: true };
}

export const MAX_APPEARANCE_LENGTH = 600;
export const MAX_MESSAGE_LENGTH = 1000;
