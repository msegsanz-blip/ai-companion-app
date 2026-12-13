import { partnersByPlanText, plansFaqText, type Offer } from "./offer";

/**
 * Contenido de la landing de Kascai. Textos propios (no reutilizados de Rolkyn).
 * Planes, precios, límites y créditos NO se escriben aquí: salen del catálogo de la base de datos (ver offer.ts).
 */

export const STEPS = [
  {
    title: "Ponle nombre y descríbela",
    body: "Escribe su nombre y cómo es físicamente, con tus propias palabras. Sin cuestionarios ni catálogos.",
  },
  {
    title: "Conoce su cara",
    body: "Kascai genera su retrato al instante y le asigna una voz según cómo la describas. Podrás cambiarla cuando quieras.",
  },
  {
    title: "Empieza a conversar",
    body: "Escríbele, mándale fotos o notas de voz. Te contestará a su manera, y se acordará de ti.",
  },
] as const;

export type Feature = { icon: "memory" | "photo" | "voice" | "video" | "heart" | "shield"; title: string; body: string };

export const FEATURES: Feature[] = [
  {
    icon: "memory",
    title: "Recuerda lo que le cuentas",
    body: "Tu nombre, tus gustos, tu día. Su memoria crece con cada conversación, en todos los planes, para que nunca empecéis de cero.",
  },
  {
    icon: "photo",
    title: "Fotos con su misma cara",
    body: "Pídele una foto en cualquier sitio o con otra ropa: siempre es la misma persona. La primera es gratis.",
  },
  {
    icon: "voice",
    title: "Notas de voz en ambos sentidos",
    body: "Mándale audios como a cualquiera. Puede responderte con su propia voz: incluidas en Premium o con créditos.",
  },
  {
    icon: "video",
    title: "Vídeos cortos",
    body: "Dale vida a una de sus fotos: un clip de 5 segundos en el que se mueve. Incluidos en Premium o con créditos.",
  },
  {
    icon: "heart",
    title: "Hasta tres parejas, cada una con su historia",
    body: "Empieza con una y, según tu plan, ten hasta tres. Cada pareja tiene su propia cara, voz, conversación y recuerdos, sin mezclarse.",
  },
  {
    icon: "shield",
    title: "Ficción adulta y segura",
    body: "Solo para mayores de 18. Personajes ficticios y adultos, sin personas reales y sin contenido no consentido.",
  },
];

/** Preguntas frecuentes. Las respuestas sobre planes y parejas se generan con el catálogo (sin él, sin cifras). */
export function faq(offer: Offer | null) {
  return [
  {
    q: "¿Qué es Kascai?",
    a: "Una app para crear tu pareja virtual con inteligencia artificial. Describes cómo es, Kascai le da cara y voz, y a partir de ahí conversáis por texto, fotos, vídeos y notas de voz.",
  },
  {
    q: "¿Estoy hablando con una persona real?",
    a: "No. Tu pareja es un personaje ficticio generado por inteligencia artificial. Kascai siempre te lo indicará con claridad.",
  },
  {
    q: "¿Por qué solo para mayores de 18 años?",
    a: "Kascai puede incluir conversaciones e imágenes para adultos. Por eso, antes de entrar te pedimos tu fecha de nacimiento y que declares que eres mayor de edad, y todos los personajes son adultos.",
  },
  {
    q: "¿Puedo tener más de una pareja?",
    a: `Sí, según tu plan: ${offer ? partnersByPlanText(offer) : "más parejas con los planes de pago"}. Cada pareja tiene su propio aspecto, voz, conversación, recuerdos y archivos, sin mezclarse. Las fotos, notas de voz, vídeos y créditos del plan son de tu cuenta y se comparten entre todas.`,
  },
  {
    q: "¿Qué pasa con mis parejas si cambio a un plan inferior o cancelo?",
    a: "No se borra ninguna. Siguen activas las que has usado más recientemente, hasta el límite del nuevo plan, y puedes elegir cuáles en «Mis parejas». Las demás quedan bloqueadas: conservan su conversación y sus recuerdos, pero no puedes chatear con ellas hasta que las actives o vuelvas a un plan superior. Cada cuenta puede conservar hasta 3 parejas; para crear otra tendrías que eliminar una.",
  },
  {
    q: "¿Puedo cambiar su voz?",
    a: "Sí. Kascai le asigna una voz según cómo la describas. La oirás cuando te responda con una nota de voz y puedes cambiarla cuando quieras desde «Mis parejas».",
  },
  {
    q: "¿Recuerda lo que le cuento?",
    a: "Sí, en todos los planes, también en la prueba gratuita. Guarda los datos importantes de vuestras conversaciones (tu nombre, tus gustos, lo que te preocupa) para retomarlos con naturalidad.",
  },
  {
    q: "¿Qué contenido no está permitido?",
    a: "Cualquier contenido con menores o que lo aparente, contenido sexual no consentido, recrear a personas reales o famosas y cualquier contenido ilegal. Estas peticiones se bloquean siempre.",
  },
  {
    q: "¿Qué pasa con mis datos?",
    a: "Tus conversaciones se usan para que tu pareja te responda y te recuerde, y se procesan con proveedores de inteligencia artificial. Puedes eliminar cada pareja por separado desde «Mis parejas», o tu cuenta y todos tus datos desde tu perfil.",
  },
  {
    q: "¿Cómo funcionan los planes y los créditos?",
    a: offer
      ? plansFaqText(offer)
      : "Puedes empezar gratis, sin tarjeta. Cuando quieras, elige un plan o compra créditos desde «Planes», dentro de tu cuenta.",
  },
  {
    q: "¿Qué pasa cuando termina la prueba gratuita?",
    a: "Tu pareja y vuestra conversación se guardan. Para seguir hablando, elige un plan: continuaréis justo donde lo dejasteis. Los créditos sirven para fotos, notas de voz y vídeos, no para enviar más mensajes.",
  },
  ];
}
