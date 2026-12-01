/**
 * Contenido de la landing de Kascai. Textos propios (no reutilizados de Rolkyn).
 * Los planes son una propuesta visual: todavía no hay pasarela de pago.
 */

export const STEPS = [
  {
    title: "Ponle nombre y descríbela",
    body: "Escribe su nombre y cómo es físicamente, con tus propias palabras. Sin cuestionarios ni catálogos.",
  },
  {
    title: "Conoce su cara y su voz",
    body: "Kascai genera su retrato y le asigna una voz al instante. Escúchala y cámbiala cuando quieras.",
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
    body: "Tu nombre, tus gustos, tu día. Su memoria crece con cada conversación para que nunca empecéis de cero.",
  },
  {
    icon: "photo",
    title: "Fotos con su misma cara",
    body: "Pídele una foto en cualquier sitio o con otra ropa: siempre es la misma persona, foto tras foto.",
  },
  {
    icon: "voice",
    title: "Notas de voz en ambos sentidos",
    body: "Mándale audios como a cualquiera. Te puede responder con su propia voz.",
  },
  {
    icon: "video",
    title: "Vídeos cortos",
    body: "Un saludo, un gesto, un momento: clips breves en los que se mueve y te habla de verdad.",
  },
  {
    icon: "heart",
    title: "Solo una, toda tu atención",
    body: "Una única pareja por persona. Sin catálogos ni distracciones: una relación que evoluciona contigo.",
  },
  {
    icon: "shield",
    title: "Ficción adulta y segura",
    body: "Solo para mayores de 18. Personajes ficticios y adultos, sin personas reales y sin contenido no consentido.",
  },
];

export type Plan = {
  id: string;
  name: string;
  price: string;
  period: string;
  tagline: string;
  features: { label: string; included: boolean }[];
  highlight?: boolean;
};

export const PLANS: Plan[] = [
  {
    id: "gratis",
    name: "Gratis",
    price: "0 €",
    period: "para empezar",
    tagline: "Conócela sin compromiso.",
    features: [
      { label: "Tu pareja con retrato y voz", included: true },
      { label: "50 mensajes de prueba", included: true },
      { label: "3 fotos", included: true },
      { label: "Escuchar sus notas de voz", included: true },
      { label: "Vídeos", included: false },
    ],
  },
  {
    id: "plus",
    name: "Plus",
    price: "9,99 €",
    period: "al mes",
    tagline: "Para hablar a diario.",
    highlight: true,
    features: [
      { label: "Mensajes sin límite (uso razonable)", included: true },
      { label: "60 fotos al mes", included: true },
      { label: "30 min de notas de voz al mes", included: true },
      { label: "5 vídeos al mes", included: true },
      { label: "Memoria a largo plazo", included: true },
    ],
  },
  {
    id: "premium",
    name: "Premium",
    price: "19,99 €",
    period: "al mes",
    tagline: "Todo, con más margen.",
    features: [
      { label: "Todo lo de Plus", included: true },
      { label: "200 fotos al mes", included: true },
      { label: "2 h de notas de voz al mes", included: true },
      { label: "20 vídeos al mes", included: true },
      { label: "Prioridad en la generación", included: true },
    ],
  },
];

export const FAQ = [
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
    a: "Kascai puede incluir conversaciones e imágenes para adultos. Por eso exigimos verificar la edad antes de entrar y todos los personajes son adultos.",
  },
  {
    q: "¿Puedo tener más de una pareja?",
    a: "No: cada persona tiene una única pareja, para que la relación tenga continuidad. Si quieres empezar de nuevo, puedes crear otra en su lugar.",
  },
  {
    q: "¿Puedo cambiar su voz?",
    a: "Sí. Kascai le asigna una voz automáticamente según cómo la describas, y puedes escucharla y cambiarla cuando quieras.",
  },
  {
    q: "¿Recuerda lo que le cuento?",
    a: "Sí. Guarda los datos importantes de vuestras conversaciones (tu nombre, tus gustos, lo que te preocupa) para retomarlos con naturalidad.",
  },
  {
    q: "¿Qué contenido no está permitido?",
    a: "Cualquier contenido con menores o que lo aparente, contenido sexual no consentido, recrear a personas reales o famosas y cualquier contenido ilegal. Estas peticiones se bloquean siempre.",
  },
  {
    q: "¿Qué pasa con mis datos?",
    a: "Tus conversaciones se usan para que tu pareja te responda y te recuerde, y se procesan con proveedores de inteligencia artificial. Podrás borrar tu pareja y tus datos desde tu perfil.",
  },
  {
    q: "¿Cuándo podré contratar un plan?",
    a: "Muy pronto. Los planes que ves son orientativos y los pagos todavía no están disponibles.",
  },
];
