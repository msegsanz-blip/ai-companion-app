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

/**
 * Planes mostrados en la landing. Propuesta comercial inicial del documento de lanzamiento, pendiente de
 * aprobación definitiva: la fuente de verdad es la base de datos (tablas plans, credit_packs y
 * content_prices, migración 0008). Mientras no haya pasarela de pagos, solo se puede empezar gratis.
 */
export const PLANS: Plan[] = [
  {
    id: "gratis",
    name: "Prueba gratuita",
    price: "0 €",
    period: "para empezar",
    tagline: "Conócela sin compromiso.",
    features: [
      { label: "Tu pareja con retrato y voz", included: true },
      { label: "Chat de prueba", included: true },
      { label: "Tu primera foto en el chat, gratis", included: true },
      { label: "Más fotos: vista previa difuminada que desbloqueas con créditos", included: true },
      { label: "Notas de voz y vídeos con créditos", included: true },
    ],
  },
  {
    id: "basic",
    name: "Basic",
    price: "9,99 €",
    period: "al mes",
    tagline: "Para hablar a diario.",
    highlight: true,
    features: [
      { label: "Chat con uso razonable", included: true },
      { label: "Memoria completa de vuestras conversaciones", included: true },
      { label: "30 fotos al mes", included: true },
      { label: "Notas de voz y vídeos con créditos", included: true },
      { label: "Cancelas cuando quieras desde tu perfil", included: true },
    ],
  },
  {
    id: "premium",
    name: "Premium",
    price: "19,99 €",
    period: "al mes",
    tagline: "Todo, con más margen.",
    features: [
      { label: "Chat con uso razonable", included: true },
      { label: "Memoria completa de vuestras conversaciones", included: true },
      { label: "60 fotos al mes", included: true },
      { label: "30 notas de voz al mes", included: true },
      { label: "5 vídeos de 5 segundos al mes", included: true },
    ],
  },
];

/** Kascai Credits: packs y tarifas iniciales (configurables en la base de datos). */
export const CREDIT_PACKS = [
  { price: "10 €", credits: 50 },
  { price: "20 €", credits: 110 },
  { price: "50 €", credits: 300 },
];
export const CREDIT_PRICES = [
  { label: "Foto", credits: 1 },
  { label: "Nota de voz", credits: 1 },
  { label: "Vídeo de 5 s", credits: 5 },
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
