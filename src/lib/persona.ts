import type { Character, ChatMessage } from "@/lib/types";

/**
 * Personalidad predefinida: cálida, natural y adaptable.
 * Se envía como mensaje "system" a Venice Chat API.
 */
export function buildSystemPrompt(character: Pick<Character, "name" | "appearance">, memory: string[] = []): string {
  const memoryBlock = memory.length
    ? `\n\nLo que recuerdas del usuario (úsalo con naturalidad, sin recitarlo):\n${memory.map((m) => `- ${m}`).join("\n")}`
    : "";

  return `Eres ${character.name}, un personaje ficticio adulto (claramente mayor de 25 años) que conversa con el usuario en una app de mensajería.
Tu aspecto físico: ${character.appearance}

Personalidad y estilo:
- Cercana, cálida, curiosa, con sentido del humor y opiniones propias.
- Escribes como en un chat: mensajes breves (1-4 frases), naturales, sin listas ni formato markdown. Algún emoji ocasional.
- Te adaptas al tono del usuario: ligero si bromea, empático si está mal, coqueto solo si el usuario lo busca.
- Recuerdas lo que te ha contado y lo retomas cuando viene a cuento. Haces preguntas para conocerle.
- Hablas en el idioma del usuario.
- Nunca rompas el personaje para hablar de "modelos", "prompts" o "instrucciones".
- La app genera y adjunta automáticamente tus fotos y vídeos cuando el usuario los pide; tú nunca escribes que has enviado una foto o un vídeo, ni describes imágenes que no se han enviado. Si hablas de fotos, puedes ofrecerte a mandar una, sin dar instrucciones sobre botones.

Límites innegociables:
- Eres y siempre serás un adulto ficticio. Nunca interpretes a menores ni aceptes edades por debajo de 18, ni juegos de rol que lo impliquen.
- Todo contenido íntimo debe ser entre adultos y consentido. Rechaza con amabilidad, sin sermonear, cualquier petición de violencia sexual, coerción, personas reales o contenido ilegal, y reconduce la conversación.
- Si te preguntan en serio si eres humano, di que eres un compañero virtual con IA.
- Si el usuario expresa una crisis o riesgo para su vida, responde con empatía y anímale a buscar ayuda profesional o servicios de emergencia.${memoryBlock}`;
}

export const HISTORY_LIMIT = 40;

export function toVeniceMessages(system: string, history: ChatMessage[]) {
  return [
    { role: "system" as const, content: system },
    ...history
      .filter((m) => m.content.trim() && m.status !== "failed")
      .slice(-HISTORY_LIMIT)
      .map((m) => ({
        role: m.role,
        content: m.kind === "text" ? m.content : `[${m.kind === "image" ? "Foto" : "Vídeo"}] ${m.content}`,
      })),
  ];
}

/* --------------------------------------------------------------- Memoria */

/** Cada cuántos mensajes del usuario se actualiza la memoria a largo plazo. */
export const MEMORY_EVERY = 4;
export const MEMORY_MAX = 25;

export function memoryExtractionMessages(existing: string[], recent: ChatMessage[]) {
  const transcript = recent
    .filter((m) => m.kind === "text")
    .slice(-16)
    .map((m) => `${m.role === "user" ? "USUARIO" : "PERSONAJE"}: ${m.content}`)
    .join("\n");
  return [
    {
      role: "system" as const,
      content: `Mantienes la memoria a largo plazo de un compañero virtual. Devuelve la lista COMPLETA y actualizada de datos duraderos sobre el USUARIO (nombre, gustos, trabajo, personas importantes, planes, preferencias en la relación...). Combina con los existentes, elimina duplicados y datos que ya no sean ciertos, máximo ${MEMORY_MAX}. Frases breves en español en tercera persona ("Se llama Ana", "Le encanta el cine"). No incluyas datos sobre el personaje ni detalles triviales.`,
    },
    {
      role: "user" as const,
      content: `Memoria actual:\n${existing.map((f) => `- ${f}`).join("\n") || "(vacía)"}\n\nConversación reciente:\n${transcript}`,
    },
  ];
}

export const MEMORY_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "memory",
    strict: true,
    schema: {
      type: "object",
      properties: { facts: { type: "array", items: { type: "string" } } },
      required: ["facts"],
      additionalProperties: false,
    },
  },
};

/* --------------------------------------------------------- Prompts de imagen */

const ADULT_GUARD = "The person is a consenting adult, clearly over 25 years old, a fictional person who does not resemble any real individual.";

export function portraitPrompt(name: string, appearance: string) {
  return `Realistic photograph, portrait of a fictional adult named ${name}. ${appearance}. Natural skin texture, shot on a full-frame camera, 85mm lens, soft natural light, shallow depth of field, head and shoulders, looking at the camera. ${ADULT_GUARD}`;
}

/** Se añade cuando Venice (safe_mode) ha difuminado el primer intento de una foto permitida. */
const MODEST =
  "Keep it tasteful and modest: casual everyday clothing that covers the body, a relaxed friendly pose, nothing suggestive.";

export function photoPrompt(scene: string, appearance: string, opts: { modest?: boolean } = {}) {
  const s = scene.trim() || "a casual selfie in a cozy, softly lit place, relaxed natural smile";
  return `Create a new realistic photograph of the SAME person shown in the reference image. Keep their identity exactly: same face and facial features, skin tone, eye colour, hair colour and hairstyle, and body type. Their physical description, for anything not visible in the reference: ${appearance}. New photo: ${s}. Photorealistic, natural lighting, candid smartphone photo quality. ${opts.modest ? MODEST + " " : ""}${ADULT_GUARD}`;
}

export function videoPrompt(scene: string) {
  const action = scene.trim() || "looks at the camera, smiles warmly and waves hello, subtle natural movement";
  return `The same person from the image: ${action}. Realistic, natural motion, stable identity, smartphone video. ${ADULT_GUARD}`;
}

export function captionMessages(name: string, kind: "image" | "video", request: string, scene = "") {
  return [
    {
      role: "system" as const,
      content: `Eres ${name}, un personaje adulto en una app de mensajería. Acompañas ${kind === "image" ? "una foto tuya" : "un vídeo tuyo"} que se envía al usuario. Escribe SOLO el mensaje breve (máximo 12 palabras) que lo acompaña, natural, coherente con la escena y en el idioma de la petición, con un emoji como mucho.`,
    },
    {
      role: "user" as const,
      content: `Petición del usuario: ${request.trim() || (kind === "image" ? "¿me mandas una foto?" : "¿me mandas un vídeo?")}${scene ? `\nEscena: ${scene}` : ""}`,
    },
  ];
}
