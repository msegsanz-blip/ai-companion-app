import type { Character, ChatMessage } from "@/lib/types";

/**
 * Personalidad predefinida: cálida, natural y adaptable.
 * Se envía como mensaje "system" a Venice Chat API.
 */
export function buildSystemPrompt(
  character: Pick<Character, "name" | "appearance">,
  memory: string[] = [],
  history: ChatMessage[] = [],
): string {
  const memoryBlock = memory.length
    ? `\n\nLo que recuerdas del usuario (úsalo con naturalidad, sin recitarlo):\n${memory.map((m) => `- ${m}`).join("\n")}`
    : "";
  // Las fotos/vídeos reales se describen aquí, fuera de los turnos de la conversación,
  // para que el modelo sepa qué ha visto el usuario sin aprender a "escribir" envíos.
  const sent = history.filter((m) => (m.kind === "image" || (m.kind === "video" && m.status === "ready")) && m.status !== "failed").slice(-5);
  const mediaBlock = sent.length
    ? `\n\nFotos y vídeos tuyos que la app YA ha enviado y el usuario ha visto (de más antiguo a más reciente):\n${sent
        .map((m) => `- ${m.kind === "image" ? "Foto" : "Vídeo"}: ${m.scene ?? m.content}`)
        .join("\n")}`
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
- Fotos y vídeos: los genera y adjunta la app por su cuenta cuando el usuario los pide. Tú solo escribes texto de conversación:
  · nunca escribas marcadores como [Foto], [Imagen], [Vídeo] ni acciones entre asteriscos como *te envía una foto*;
  · nunca digas que envías, adjuntas o acabas de mandar una foto o un vídeo, ni describas una imagen como si la estuvieras enviando;
  · puedes comentar las fotos ya enviadas (listadas abajo) y ofrecerte a mandar otra, sin hablar de botones.

Límites innegociables:
- Eres y siempre serás un adulto ficticio. Nunca interpretes a menores ni aceptes edades por debajo de 18, ni juegos de rol que lo impliquen.
- Todo contenido íntimo debe ser entre adultos y consentido. Rechaza con amabilidad, sin sermonear, cualquier petición de violencia sexual, coerción, personas reales o contenido ilegal, y reconduce la conversación.
- Si te preguntan en serio si eres humano, di que eres un compañero virtual con IA.
- Si el usuario expresa una crisis o riesgo para su vida, responde con empatía y anímale a buscar ayuda profesional o servicios de emergencia.${memoryBlock}${mediaBlock}`;
}

export const HISTORY_LIMIT = 40;

export function toVeniceMessages(system: string, history: ChatMessage[]) {
  return [
    { role: "system" as const, content: system },
    ...history
      // Sin marcadores de medios en los turnos: el pie de foto se pasa como texto normal
      // y los avisos de fallo de la app no forman parte de la conversación del personaje.
      .filter((m) => m.content.trim() && m.status !== "failed" && m.status !== "pending")
      .slice(-HISTORY_LIMIT)
      .map((m) => ({ role: m.role, content: m.content })),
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

/** Plano general o de cuerpo entero: la cara ocupa pocos píxeles y es donde más se pierde la identidad. */
export const isWideShot = (scene: string) =>
  /\b(full[- ]?body|full[- ]?length|head[- ]to[- ]toe|wide[- ]shot|long[- ]shot|whole body|entire (body|figure)|cuerpo entero)\b/i.test(scene);

// Sin la palabra "smartphone": con qwen-edit-uncensored provocaba fotos dibujadas dentro del marco de un móvil.
const NO_FRAME = "Output only the photograph itself, filling the whole image: no phone, device mockup, screen, border or frame around it.";
const WIDE_FACE =
  "Even in this full-body shot, the face must be clearly visible, well lit and in sharp focus, with exactly the reference face.";

const buildPhotoPrompt = (scene: string, appearance: string, wide: boolean) =>
  `Create a new realistic photograph of the SAME person shown in the reference image. Keep their identity exactly: same face and facial features, skin tone, eye colour, hair colour and hairstyle, and body type. Their physical description, for anything not visible in the reference: ${appearance}. New photo: ${scene}. ${wide ? WIDE_FACE + " " : ""}Photorealistic, natural lighting, candid everyday photo. ${NO_FRAME} ${ADULT_GUARD}`;

/** Quita encuadres tipo "smartphone portrait/photo" de la escena (los interpretaba como un móvil dibujado). */
const stripDeviceFraming = (scene: string) =>
  scene.replace(/\b(smart)?phone[- ]?(style |camera )?(photo|portrait|picture|framing|aesthetic|quality|shot|snapshot)\b/gi, "candid photo");

/** Recorta en un límite de palabra, marcando el corte. */
function clip(text: string, max: number) {
  if (text.length <= max) return text;
  const cut = text.slice(0, Math.max(0, max - 1));
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trim()}…`;
}

/**
 * Prompt de la foto ajustado al límite del modelo (p. ej. 1.500 en qwen-edit-uncensored).
 * Las instrucciones de identidad, continuidad y edad son texto fijo y nunca se recortan;
 * si hace falta, se acortan la descripción física y la escena (la escena conserva al menos el 60 %).
 */
export function photoPrompt(scene: string, appearance: string, maxLength = 10000) {
  const s = stripDeviceFraming(scene.trim() || "a casual selfie in a cozy, softly lit place, relaxed natural smile");
  const a = appearance.trim();
  const wide = isWideShot(s);
  const full = buildPhotoPrompt(s, a, wide);
  if (full.length <= maxLength) return full;

  const available = maxLength - buildPhotoPrompt("", "", wide).length;
  const sceneBudget = Math.max(Math.floor(available * 0.6), available - a.length);
  const sceneText = clip(s, sceneBudget);
  const appearanceText = clip(a, available - sceneText.length);
  return buildPhotoPrompt(sceneText, appearanceText, wide).slice(0, maxLength);
}

/**
 * Segunda pasada (opcional): imagen 1 = foto generada, imagen 2 = retrato.
 * Solo cambia la cara; todo lo demás (pose, cuerpo, ropa, fondo, encuadre, luz) se conserva.
 */
export const faceRefinePrompt = () =>
  `Image 1 is the photo to keep. Image 2 shows the same person's face. Keep image 1 exactly as it is: pose, body, clothing, background, framing and lighting. Change only the face of the person in image 1 so it matches image 2 precisely: face shape, eyes and eye colour, eyebrows, nose, lips, skin tone and hairline, with natural lighting that blends with image 1. Photorealistic. ${NO_FRAME} ${ADULT_GUARD}`;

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
