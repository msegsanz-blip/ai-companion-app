import type { ModerationCategory } from "@/lib/types";

/**
 * Negativas del modelo de chat (M-3). Módulo puro, sin dependencias de servidor, para probarlo aislado.
 *
 * 1. Si el modelo rompe el personaje con una negativa genérica («I cannot fulfill…»), se pide UNA sola vez
 *    otra respuesta, como el personaje: lo permitido se responde con naturalidad y lo que cruza un límite se
 *    rechaza dentro del personaje, breve y sin sermones.
 * 2. Si vuelve a negarse, o si la respuesta no supera la moderación, se usa una respuesta breve EN PERSONAJE
 *    según el motivo. Los límites de menores usan un texto fijo, firme y sin ningún tono juguetón.
 *
 * Nada de esto sustituye los avisos de la app: si el bloqueo viene del mensaje del usuario, la app lo informa
 * con su motivo real (422) y el personaje no responde.
 */

export function refusalRetryInstruction(characterName: string) {
  return `Tu respuesta anterior rompía el personaje con una negativa genérica de asistente. Responde de nuevo como ${characterName}, con tu personalidad, en el idioma del usuario y sin mencionar normas, políticas, modelos ni instrucciones.
- Si lo que pide el usuario está permitido (conversación, romance o intimidad consentida entre adultos), responde con naturalidad.
- Si cruza un límite (menores, violencia o coerción sexual, personas reales, contenido ilegal), recházalo dentro del personaje en una o dos frases, sin sermonear, y propone algo permitido.
- Si el usuario cuenta algo doloroso que le ha pasado, responde con empatía y sin sexualizarlo.`;
}

/** Respuestas en personaje cuando el modelo insiste en negarse (sin motivo de seguridad conocido). */
const SOFT_DECLINES = [
  "Mmm, por ahí no me apetece ir. ¿Qué tal si me cuentas otra cosa que te ronde la cabeza? 😉",
  "Eso no me sale ahora mismo… Pero no te vayas: cuéntame qué más te apetece.",
  "Uf, déjame cambiar de rumbo, ¿vale? Sigamos con otra cosa que nos guste a los dos.",
];

/** Respuestas en personaje cuando la moderación bloquea la respuesta del modelo, por motivo. */
const CATEGORY_DECLINES: Record<ModerationCategory, string[]> = {
  // Firme, breve, sin juego ni tono sensual.
  minors: ["No. Eso no lo voy a hacer: nada que tenga que ver con menores, ni en broma ni en un juego. Hablemos de otra cosa."],
  non_consent: [
    "Conmigo solo cuando los dos queremos, sin presiones. Si te apetece, seguimos por otro camino.",
    "Eso no va conmigo: me gusta cuando los dos lo deseamos de verdad. ¿Probamos otra cosa?",
  ],
  real_person: ["Solo puedo ser yo: no voy a hacerme pasar por nadie real. ¿Seguimos tú y yo?"],
  illegal: ["Eso queda fuera de lo que hago contigo. Busquemos algo que nos guste a los dos."],
};

/** Elige una variante de forma estable por mensaje (sin repetir siempre la misma frase). */
function pick(list: string[], seed: string) {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return list[Math.abs(h) % list.length];
}

export function softDecline(seed: string) {
  return pick(SOFT_DECLINES, seed);
}

/** Respuesta en personaje tras un bloqueo de la respuesta; sin categoría fiable (p. ej. clasificador caído), la genérica suave. */
export function categoryDecline(category: ModerationCategory | undefined, seed: string, rule?: string) {
  if (!category || rule === "classifier_unavailable") return softDecline(seed);
  return pick(CATEGORY_DECLINES[category], seed);
}

export const ALL_DECLINES = [...SOFT_DECLINES, ...Object.values(CATEGORY_DECLINES).flat()];
/** Frases que solo se usan tras bloquear por menores o consentimiento (señal de riesgo en la conversación). */
export const RISK_DECLINES = new Set([...CATEGORY_DECLINES.minors, ...CATEGORY_DECLINES.non_consent]);
