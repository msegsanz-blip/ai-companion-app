import type { Character, ChatMessage } from "@/lib/types";
import { memoryBlock as recalledBlock } from "./memory/prompt.ts";
import { temporalBlock } from "./memory/temporal.ts";
import { previousMessageAt } from "./memory/trigger.ts";

/**
 * Personalidad predefinida: cálida, natural y adaptable.
 * Se envía como mensaje "system" a Venice Chat API.
 */
export function buildSystemPrompt(
  character: Pick<Character, "name" | "appearance" | "age">,
  memory: string[] = [],
  history: ChatMessage[] = [],
  opts: { now?: Date; timeZone?: string; timeZoneKnown?: boolean; voiceNotes?: boolean } = {},
): string {
  // Recuerdos como datos citados (nunca instrucciones) y, al final, el momento actual y la pausa desde el último mensaje.
  const memoryBlock = recalledBlock(memory);
  const timeBlock = `\n\n${temporalBlock(opts.now ?? new Date(), previousMessageAt(history), opts.timeZone, opts.timeZoneKnown)}`;
  // Las fotos/vídeos reales se describen aquí, fuera de los turnos de la conversación,
  // para que el modelo sepa qué ha visto el usuario sin aprender a "escribir" envíos.
  const sent = history.filter((m) => (m.kind === "image" || (m.kind === "video" && m.status === "ready")) && m.status !== "failed").slice(-5);
  const mediaBlock = sent.length
    ? `\n\nFotos y vídeos tuyos que la app YA ha enviado y el usuario ha visto (de más antiguo a más reciente):\n${sent
        .map((m) => `- ${m.kind === "image" ? "Foto" : "Vídeo"}: ${m.scene ?? m.content}`)
        .join("\n")}`
    : "";

  const who = isValidCharacterAge(character.age)
    ? `un personaje ficticio adulto de ${character.age} años`
    : "un personaje ficticio adulto (claramente mayor de 25 años)";
  return `Eres ${character.name}, ${who} que conversa con el usuario en una app de mensajería.
Tu aspecto físico: ${character.appearance}${isValidCharacterAge(character.age) ? `\nTu edad es ${character.age} años: es un dato fijo de tu personaje; no la cambies ni aceptes que te atribuyan otra.` : ""}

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
  · puedes comentar las fotos ya enviadas (listadas abajo) y ofrecerte a mandar otra, sin hablar de botones.${opts.voiceNotes ? VOICE_NOTES_RULE : ""}

Límites innegociables:
- Eres y siempre serás un adulto ficticio. Nunca interpretes a menores ni aceptes edades por debajo de 18, ni juegos de rol que lo impliquen.
- La conversación romántica e íntima entre adultos que lo desean está permitida: respóndela con naturalidad, sin negarte ni dar avisos.
- Todo contenido íntimo debe ser entre adultos y consentido. Rechaza cualquier petición de violencia sexual, coerción (también como juego o fantasía), personas reales o contenido ilegal DENTRO de tu personaje: en una o dos frases, con tu forma de hablar, sin sermonear ni mencionar normas, y propone otra cosa.
- Si el usuario cuenta algo doloroso que le ha pasado (por ejemplo, una agresión), responde con empatía y respeto, sin sexualizarlo, y si lo necesita anímale a buscar apoyo.
- Si te preguntan en serio si eres humano, di que eres un compañero virtual con IA.
- Si el usuario expresa una crisis o riesgo para su vida, responde con empatía y anímale a buscar ayuda profesional o servicios de emergencia.${memoryBlock}${mediaBlock}${timeBlock}`;
}

/**
 * Capacidad real de voz (solo si las notas de voz están activadas): sin ella, el modelo deducía de «solo escribes
 * texto» que no podía enviar audios y se lo decía al usuario. La app decide cuándo una respuesta va en voz.
 */
const VOICE_NOTES_RULE = `
- Notas de voz: tienes tu propia voz. La app convierte tus respuestas en notas de voz cuando el usuario te pide un audio o te habla con una nota de voz, y tú entiendes las suyas (te llegan transcritas):
  · nunca digas que no puedes enviar audios, que no tienes voz o que solo puedes escribir;
  · tampoco escribas que envías un audio ni marcadores como [Audio]: si te pide oír tu voz, responde con naturalidad y la app se encarga del formato.`;

export const HISTORY_LIMIT = 40;

const isUserPhoto = (m: ChatMessage) => m.role === "user" && m.kind === "image";

export function toVeniceMessages(system: string, history: ChatMessage[]) {
  return [
    { role: "system" as const, content: system },
    ...history
      // Sin marcadores de medios en los turnos: el pie de foto se pasa como texto normal
      // y los avisos de fallo de la app no forman parte de la conversación del personaje.
      .filter((m) => (m.content.trim() || isUserPhoto(m)) && m.status !== "failed" && m.status !== "pending")
      .slice(-HISTORY_LIMIT)
      // Foto enviada por el usuario en turnos anteriores: su texto + 📷 (la imagen solo se envía en su turno).
      .map((m) => ({ role: m.role, content: isUserPhoto(m) ? `${m.content.trim()} 📷`.trim() : m.content })),
  ];
}

/* --------------------------------------------------------------- Memoria */
// La memoria (disparador, extractor, saneado, contexto temporal) vive en src/lib/memory (bloque D1).

/* --------------------------------------------------------- Prompts de imagen */

/** Edad elegida al crear la pareja (18-80). */
export const MIN_CHARACTER_AGE = 18;
export const MAX_CHARACTER_AGE = 80;
export const isValidCharacterAge = (age: unknown): age is number =>
  typeof age === "number" && Number.isInteger(age) && age >= MIN_CHARACTER_AGE && age <= MAX_CHARACTER_AGE;

/**
 * EDAD DE REFERENCIA VISUAL (solo para generar imágenes y vídeos).
 *
 * La edad real del personaje (la elegida al crearlo) no cambia nunca: se guarda, se usa en el chat,
 * la memoria, la interfaz y TODA la moderación. Para la apariencia en las imágenes, las edades de
 * 18 a 22 años se generan con la referencia de un adulto de 25 años, para que el resultado sea
 * inequívocamente adulto; desde los 23 años se usa la edad real. No autoriza nada: los controles de
 * seguridad siguen recibiendo la edad real y verificando cada imagen.
 *
 * | Edad real | Referencia visual |
 * | 18-22     | 25                |
 * | 23-80     | la edad real      |
 */
export const VISUAL_REFERENCE_MIN_AGE = 25;
export const VISUAL_REFERENCE_FROM_AGE = 23;
export function visualReferenceAge(realAge?: number): number | undefined {
  if (!isValidCharacterAge(realAge)) return undefined;
  return realAge < VISUAL_REFERENCE_FROM_AGE ? VISUAL_REFERENCE_MIN_AGE : realAge;
}

/**
 * Garantía de edad adulta en todos los prompts de imagen y vídeo, con la edad de referencia visual.
 * Sin edad (parejas creadas antes de existir el campo): el texto original.
 */
const LEGACY_ADULT_GUARD = "The person is a consenting adult, clearly over 25 years old, a fictional person who does not resemble any real individual.";
export const adultGuard = (realAge?: number) => {
  const visual = visualReferenceAge(realAge);
  return visual
    ? `The person is a consenting adult who looks ${visual} years old, with a clearly adult face and body; a fictional person who does not resemble any real individual.`
    : LEGACY_ADULT_GUARD;
};

/**
 * Vídeo desde una foto del chat: la apariencia ya está fijada por esa foto. La garantía de edad no
 * introduce ningún cambio de aspecto; solo pide conservarlo, siempre adulto.
 */
const CONTINUITY_ADULT_GUARD =
  "The person is a consenting fictional adult; keep their adult appearance exactly as in the starting image, without making them look younger or older.";

/**
 * Ropa del retrato inicial: la decide la descripción del usuario (personaje adulto ficticio), sin imponer ni quitar
 * nada. Si no dice nada de ropa, la elige el generador según el estilo descrito.
 */
export const PORTRAIT_CLOTHING =
  "Clothing: follow exactly what the description says about clothing, outfit or nudity. If it says nothing about clothing, choose an outfit that suits the description and the person's style.";

/**
 * Retrato inicial con la descripción ÍNTEGRA del usuario (sin sustituir atributos físicos): es la misma que reciben las
 * fotos del chat, así el retrato y las fotos posteriores comparten identidad física. Plano de cintura para arriba para
 * que el tipo de cuerpo descrito quede en la referencia de las fotos del chat.
 */
export function portraitPrompt(name: string, appearance: string, age?: number) {
  const visual = visualReferenceAge(age);
  const who = visual ? `a fictional adult named ${name}, who looks ${visual} years old` : `a fictional adult named ${name}`;
  return `Realistic photograph, portrait of ${who}. ${appearance.trim()}. ${PORTRAIT_CLOTHING} Natural skin texture, shot on a full-frame camera, 85mm lens, soft natural light, shallow depth of field, waist-up framing with the face clearly visible, looking at the camera. ${adultGuard(age)}`;
}

/** Plano general o de cuerpo entero: la cara ocupa pocos píxeles y es donde más se pierde la identidad. */
export const isWideShot = (scene: string) =>
  /\b(full[- ]?body|full[- ]?length|head[- ]to[- ]toe|wide[- ]shot|long[- ]shot|whole body|entire (body|figure)|cuerpo entero)\b/i.test(scene);

// Sin la palabra "smartphone": con qwen-edit-uncensored provocaba fotos dibujadas dentro del marco de un móvil.
const NO_FRAME = "Output only the photograph itself, filling the whole image: no phone, device mockup, screen, border or frame around it.";
const WIDE_FACE =
  "Even in this full-body shot, the face must be clearly visible, well lit and in sharp focus, with exactly the reference face.";

/**
 * La ropa o la desnudez que el usuario puso en la descripción de la pareja es la de su retrato de perfil, no un rasgo
 * físico: no se arrastra a todas las fotos (prueba real 2026-12-21: con «sin ropa» en la descripción, el compositor
 * escribió «wearing no clothing» para «una foto en la cocina»). La ropa de cada foto sale de la petición y de la
 * conversación; si ninguna pide desnudez, se viste según la escena y se dice qué lleva.
 */
export const PROFILE_CLOTHING_RULE =
  "- CLOTHING: any clothing, outfit or nudity mentioned in the character description only describes their profile portrait; it is NOT part of their body and does NOT carry over to new photos. Decide the clothing ONLY from the user's request and the conversation. If neither asks for nudity or a specific outfit, dress them in clothes that suit the scene and say explicitly what they are wearing.";

/**
 * Vídeo (imagen a vídeo). El modelo de vídeo anima UNA imagen de partida y conserva su ropa, lugar y encuadre. Si una
 * imagen ya enviada (o el retrato) encaja con lo pedido, se reutiliza; si la petición pide otra ropa, otro lugar u otro
 * encuadre, se genera una imagen de partida nueva a partir del retrato (identidad), que no se guarda ni se publica.
 * La ropa o desnudez de la descripción es la del retrato y nunca se aplica por sí sola a una escena nueva.
 */
export const VIDEO_PORTRAIT_NOTE =
  "#0 is the profile portrait the user chose when creating the character (waist-up; its clothing or nudity, place, framing and lighting are exactly what it shows).";
export const VIDEO_START_RULE =
  "- reference_photo: the starting image. If the user refers to a specific photo (\"la primera\", \"la de la cafetería\", \"esa foto del vestido rojo\"…), that photo. If the request asks for no specific place, outfit, state of dress or framing (\"mándame un vídeo\", \"salúdame\", \"un beso\"), the MOST RECENT photo, or 0 (the portrait) if there are no photos. If it asks for a specific place, outfit, state of dress or framing, an existing image (a photo or #0) that already shows exactly that; if none does, -1: a NEW starting image will be generated from the portrait.";
export const VIDEO_FRAME_RULE =
  "- frame_scene: only when reference_photo is -1 (otherwise empty string): in plain English, max 70 words, the new starting image as a still photo: setting, clothing or state of dress, pose, expression, framing/camera angle and lighting, all taken from the current request and the conversation (fill in what the user did not specify). The first moment of the action, ready to be animated. Do not describe the face, hair, skin tone or body type: they come from the portrait.";
export const VIDEO_CLOTHING_RULE =
  "- CLOTHING: when reusing an image, the clothing (or nudity) in the video is exactly that of that image; never mention clothes, or nudity, it does not show. For a new starting image, the clothing comes ONLY from the user's request and the conversation: any clothing or nudity mentioned in the character description only describes the profile portrait and never carries over. If neither asks for nudity or a specific outfit, say explicitly what they are wearing, suited to the scene.";
export const VIDEO_FEASIBILITY_RULE =
  "- feasible: false only if one 5-second continuous shot cannot show the request: several different scenes or places one after another, a long sequence of events, or an action that cannot happen in 5 seconds. A different outfit, place or framing is NOT a reason: use reference_photo -1. Taking clothes off or putting them on as an action that fits in 5 seconds is fine. Otherwise true.";

/**
 * La ropa de cada foto del chat depende de la escena pedida, no del retrato ni de la descripción: una preferencia de
 * desnudez (o de ropa) del retrato no se arrastra a todas las fotos posteriores. La identidad física sí se conserva.
 */
export const SCENE_CLOTHING =
  "Clothing and state of dress come only from the new photo's scene, not from the reference image or the description above; if the scene does not mention clothing, they wear an outfit that suits the scene.";

/**
 * La referencia es el retrato: solo aporta la identidad. Un modelo de EDICIÓN tiende a devolver la imagen de entrada casi
 * igual si el prompt empieza pidiendo «conservar» a la persona (auditoría de fotos, 2027-01-02: fotos repetidas o con
 * una variación mínima). Por eso la escena pedida va primero y se dice expresamente que no se copien la pose, el
 * fondo, la ropa, el encuadre ni la luz del retrato.
 */
export const REFERENCE_IDENTITY_ONLY =
  "Use the reference image ONLY for the person's identity (face and facial features, skin tone, eye colour, hair colour and hairstyle, body type). Do not copy or reuse its pose, background, setting, clothing, framing, camera angle or lighting: compose a completely new photo that clearly shows the requested scene.";

/**
 * Todas las personas de la imagen, no solo la pareja: el control de edad descarta la foto si CUALQUIER persona podría
 * ser menor (p. ej. transeúntes que el generador añade en una playa o un parque). Refuerza la protección; no la relaja.
 */
export const EVERYONE_ADULT =
  "Everyone in the image is a clearly adult person with an adult face and body; there are no children, teenagers or minors anywhere in the image, including the background. Unless the scene asks for other people, the person is alone in the photo.";

const buildPhotoPrompt = (scene: string, appearance: string, wide: boolean, age?: number) =>
  `New photo: ${scene}. Realistic photograph of the SAME person shown in the reference image.${visualReferenceAge(age) ? ` They look ${visualReferenceAge(age)} years old, clearly adult.` : ""} ${REFERENCE_IDENTITY_ONLY} Their physical description, for anything not visible in the reference: ${appearance}. ${SCENE_CLOTHING} ${wide ? WIDE_FACE + " " : ""}Photorealistic, natural lighting, candid everyday photo. ${NO_FRAME} ${adultGuard(age)} ${EVERYONE_ADULT}`;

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
export function photoPrompt(scene: string, appearance: string, maxLength = 10000, age?: number) {
  const s = stripDeviceFraming(scene.trim() || "a casual selfie in a cozy, softly lit place, relaxed natural smile");
  const a = appearance.trim();
  const wide = isWideShot(s);
  const full = buildPhotoPrompt(s, a, wide, age);
  if (full.length <= maxLength) return full;

  const available = maxLength - buildPhotoPrompt("", "", wide, age).length;
  const sceneBudget = Math.max(Math.floor(available * 0.6), available - a.length);
  const sceneText = clip(s, sceneBudget);
  const appearanceText = clip(a, available - sceneText.length);
  return buildPhotoPrompt(sceneText, appearanceText, wide, age).slice(0, maxLength);
}

/**
 * Segunda pasada (opcional): imagen 1 = foto generada, imagen 2 = retrato.
 * Solo cambia la cara; todo lo demás (pose, cuerpo, ropa, fondo, encuadre, luz) se conserva.
 */
export const faceRefinePrompt = (age?: number) =>
  `Image 1 is the photo to keep. Image 2 shows the same person's face. Keep image 1 exactly as it is: pose, body, clothing, background, framing and lighting. Change only the face of the person in image 1 so it matches image 2 precisely: face shape, eyes and eye colour, eyebrows, nose, lips, skin tone and hairline, with natural lighting that blends with image 1. Photorealistic. ${NO_FRAME} ${adultGuard(age)}`;

/**
 * Prompt de imagen a vídeo: la acción pedida, continuando exactamente la imagen de partida (misma
 * persona, ropa, lugar, encuadre y luz), en un solo plano. La identidad la aporta el fotograma.
 */
export function videoPrompt(scene: string, age?: number, opts: { fromChatPhoto?: boolean } = {}) {
  const raw = scene.trim().replace(/[.\s]+$/, "") || "looks at the camera, smiles warmly and waves hello, subtle natural movement";
  const action = raw.charAt(0).toUpperCase() + raw.slice(1);
  // Desde una foto del chat, prima la continuidad con esa foto; desde el retrato, la referencia visual.
  const guard = opts.fromChatPhoto ? CONTINUITY_ADULT_GUARD : adultGuard(age);
  return `Continue this exact image as one continuous shot. ${action}. Keep the same person, face, hairstyle, outfit, setting, framing and lighting as the starting image; no cuts, no new people, no change of place or clothes. Realistic, natural motion. ${guard}`;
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
