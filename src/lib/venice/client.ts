/**
 * Cliente de Venice AI.
 *
 * MODO DEMO: mientras VENICE_API_KEY no esté definida (o VENICE_DEMO_MODE=true)
 * todas las funciones devuelven respuestas simuladas. Las firmas ya coinciden con
 * lo que necesitará la integración real (ver TODOs).
 */
import { MEDIA_SAFETY_SUFFIX } from "@/lib/safety/moderation";
import { placeholderPortrait } from "@/lib/venice/placeholder";

export const VENICE_BASE_URL = "https://api.venice.ai/api/v1";

export function isDemoMode() {
  return !process.env.VENICE_API_KEY || process.env.VENICE_DEMO_MODE === "true";
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function generatePortrait(opts: { name: string; appearance: string; seed: number }) {
  const prompt = `Portrait of ${opts.name}. ${opts.appearance}. ${MEDIA_SAFETY_SUFFIX}`;
  if (isDemoMode()) {
    await wait(900);
    return { url: placeholderPortrait(opts.name, opts.seed), prompt };
  }
  // TODO: POST `${VENICE_BASE_URL}/image/generate` con { model, prompt, seed, safe_mode }
  throw new Error("Integración con Venice Image API pendiente");
}

export async function generateChatReply(opts: {
  name: string;
  messages: { role: "system" | "user" | "assistant"; content: string }[];
}) {
  if (isDemoMode()) {
    await wait(700 + Math.random() * 600);
    const last = [...opts.messages].reverse().find((m) => m.role === "user")?.content ?? "";
    return { content: demoReply(opts.name, last, opts.messages.length) };
  }
  // TODO: POST `${VENICE_BASE_URL}/chat/completions` con { model, messages }
  throw new Error("Integración con Venice Chat API pendiente");
}

export async function generateVideo(opts: { name: string; prompt: string; seed: number }) {
  if (isDemoMode()) {
    await wait(1400);
    return { url: placeholderPortrait(opts.name, opts.seed), isPlaceholder: true };
  }
  // TODO: endpoint de vídeo de Venice (cola asíncrona + polling)
  throw new Error("Integración con Venice Video API pendiente");
}

function demoReply(name: string, text: string, turn: number): string {
  const t = text.toLowerCase();
  if (/^(hola|buenas|hey|hi)\b/.test(t))
    return `¡Hola! Qué bien que estés aquí 😊 Soy ${name}. ¿Cómo te ha ido el día?`;
  if (/(triste|mal|cansad|agobiad|estresad)/.test(t))
    return "Vaya… siento que estés así. Cuéntame qué ha pasado, aquí tienes a alguien que te escucha sin prisa.";
  if (/(bien|genial|feliz|content)/.test(t))
    return "¡Me encanta oír eso! ✨ ¿Qué ha sido lo mejor del día?";
  if (/\?$/.test(t.trim()))
    return "Buena pregunta… déjame pensarlo. Creo que depende del momento, pero contigo me apetece descubrirlo. ¿Tú qué opinas?";
  const generic = [
    "Me gusta cómo lo cuentas. Sigue, que te escucho 👀",
    "Jaja, no me lo esperaba. ¿Y luego qué pasó?",
    "Eso dice mucho de ti, ¿sabes? Me lo apunto para acordarme.",
    "Mmm, interesante. Cuéntame un poco más.",
  ];
  return `${generic[turn % generic.length]}\n\n(Respuesta de demostración: Venice Chat aún no está conectado)`;
}
