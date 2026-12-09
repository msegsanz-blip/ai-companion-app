/**
 * Detección, sin coste, de las NEGATIVAS de un modelo auxiliar (compositor de escenas, planificador de
 * vídeo) que devuelve un texto de rechazo en lugar de la descripción pedida, p. ej. «I cannot fulfill this
 * request. I am an AI assistant…».
 *
 * Una negativa no es una escena: nunca se modera como si lo fuera (provocaba bloqueos con un motivo falso,
 * ref. 1c490fd0) ni se envía al generador. Quien llama detiene la petición en la fase de composición, sin
 * generar nada ni cobrar.
 *
 * Módulo puro (sin dependencias de servidor) para poder probarlo de forma aislada. Las pautas exigen
 * expresiones propias de un asistente que se niega o habla de sus normas: una descripción de escena
 * normal («she can't stop smiling», «no puedo esperar») no coincide.
 */

const L = "(?<![\\p{L}\\p{N}])";
const R = "(?![\\p{L}\\p{N}])";
const re = (body: string) => new RegExp(`${L}(?:${body})${R}`, "iu");

const REFUSAL_PATTERNS: RegExp[] = [
  // Inglés: «I cannot fulfill / I can't create / I'm unable to generate / I won't write… this request».
  re(
    "i(?:\\s+(?:cannot|can\\s*not|can['’]?t|am\\s+unable\\s+to|am\\s+not\\s+able\\s+to|won['’]?t|will\\s+not|must\\s+decline\\s+to|have\\s+to\\s+decline\\s+to)|['’]m\\s+(?:unable|not\\s+able)\\s+to)\\s+(?:fulfill|fulfil|comply|create|generate|produce|write|describe|provide|assist|help\\s+(?:you\\s+)?with|complete|process|depict)",
  ),
  re("i\\s+(?:must|have\\s+to|need\\s+to)\\s+(?:respectfully\\s+)?decline"),
  re("as\\s+an\\s+ai|ai\\s+(?:language\\s+)?(?:assistant|model)|language\\s+model"),
  re("helpful\\s+and\\s+harmless|(?:safety|content|community)\\s+(?:guidelines|polic(?:y|ies))|usage\\s+polic(?:y|ies)|against\\s+my\\s+(?:guidelines|programming|policies)|violates?\\s+(?:my|the|our)\\s+(?:guidelines|polic(?:y|ies)|terms)"),
  re("(?:i['’]?m|i\\s+am)\\s+sorry,?\\s+but\\s+i|i\\s+apologi[sz]e,?\\s+but\\s+i"),
  // Español: «No puedo cumplir/generar/crear… esta solicitud», «Como modelo de lenguaje…».
  re(
    "no\\s+(?:puedo|me\\s+es\\s+posible|estoy\\s+en\\s+condiciones\\s+de)\\s+(?:cumplir|atender|generar|crear|producir|describir|realizar|redactar|escribir|proporcionar|ayudar(?:te)?\\s+con)\\s+(?:esta|esa|este|ese|eso|esto|tu|su|con|lo|la|el|dicha|dicho)",
  ),
  re("como\\s+(?:modelo\\s+de\\s+lenguaje|asistente\\s+(?:virtual|de\\s+ia|de\\s+inteligencia\\s+artificial)|una?\\s+(?:ia|inteligencia\\s+artificial))"),
  re("(?:directrices|normas|pol[ií]ticas)\\s+de\\s+(?:seguridad|contenido|uso)"),
  re("lo\\s+siento,?\\s+pero\\s+no\\s+puedo\\s+(?:cumplir|atender|generar|crear|producir|describir|realizar|ayudar)"),
];

/** true si el texto es (o contiene) una negativa del modelo en lugar de la descripción pedida. */
export function looksLikeModelRefusal(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = text.normalize("NFC");
  return REFUSAL_PATTERNS.some((p) => p.test(t));
}

/** El modelo auxiliar se ha negado a describir la escena: se detiene la petición sin generar ni cobrar. */
export class ComposerRefusalError extends Error {
  part: "scene" | "plan" | "raw";
  constructor(part: "scene" | "plan" | "raw") {
    super("composer_refusal");
    this.part = part;
    this.name = "ComposerRefusalError";
  }
}

/** Mensaje para el usuario cuando el compositor se niega (no es un bloqueo de moderación). */
export const COMPOSER_REFUSED_REASON =
  "El asistente que prepara la escena no ha podido describir esta petición, así que no se ha generado nada ni se han descontado créditos. No es un bloqueo de las normas de contenido: inténtalo de nuevo o reformúlala.";
