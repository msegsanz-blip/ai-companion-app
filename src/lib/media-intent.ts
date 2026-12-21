import "server-only";
import { chatCompletion } from "@/lib/venice/client";
import { veniceModels } from "@/lib/venice/config";
import { PROFILE_CLOTHING_RULE, visualReferenceAge } from "@/lib/persona";
import { sanitizeScene } from "@/lib/safety/scene";
import { ComposerRefusalError, looksLikeModelRefusal } from "@/lib/safety/refusal";
import type { ChatMessage } from "@/lib/types";

export type MediaKind = "image" | "video";

/* ------------------------------------------------------------ Detección */

/** Palabras que indican una posible petición de foto/vídeo aunque no haya contexto previo. */
const MEDIA_HINT =
  /\b(fotos?|fotito|fotograf[ií]as?|im[aá]genes|imagen|selfies?|selfis?|pics?|pictures?|photos?|v[ií]deos?|videos?|v[ií]deito|clip|gr[aá]bate|gr[aá]bame|ens[eé][ñn](ame|as|arme|ar)|mu[eé]str(ame|as|arme|ar)|m[aá]nd(ame|as)|env[ií](ame|as)|p[aá]s(ame|as)|verte|vestid[oa]s?|send me|show me)\b/i;

export const mightRequestMedia = (text: string) => MEDIA_HINT.test(text);

// Fotos/vídeos generados por la pareja (las fotos que adjunta el usuario no cuentan como contexto de petición).
const isMediaMessage = (m: ChatMessage) => m.role === "assistant" && (m.kind === "image" || m.kind === "video");
const isMediaNotice = (m: ChatMessage) => m.role === "assistant" && m.status === "failed";

/**
 * Hay contexto de fotos si en los últimos mensajes se envió una foto/vídeo o hubo un
 * aviso de que no se pudo generar. Entonces peticiones sin palabra clave
 * («ahora de perfil», «una más», «vale, esa») también se analizan.
 */
export function hasRecentMediaContext(history: ChatMessage[]) {
  return history.slice(-6).some((m) => isMediaMessage(m) || isMediaNotice(m));
}

export function shouldCheckIntent(text: string, history: ChatMessage[]) {
  return mightRequestMedia(text) || (text.length <= 200 && hasRecentMediaContext(history));
}

/** Transcripción para el detector y el compositor: incluye las fotos enviadas y los avisos. */
function transcript(history: ChatMessage[], n: number) {
  return history
    .slice(-n)
    .map((m) => {
      if (isMediaMessage(m) && m.status !== "failed") {
        const what = m.kind === "image" ? "PHOTO" : "VIDEO";
        return `CHARACTER sent a ${what}${m.status === "pending" ? " (still generating)" : ""}. Scene: ${m.scene ?? "(unknown)"}`;
      }
      if (isMediaNotice(m)) return `APP NOTICE (nothing was sent): ${m.content}`;
      if (m.role === "user" && m.kind === "image") return `USER sent a photo of their own${m.content ? `: ${m.content}` : ""}`;
      return `${m.role === "user" ? "USER" : "CHARACTER"}: ${m.content}`;
    })
    .join("\n");
}

const INTENT_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "media_intent",
    strict: true,
    schema: {
      type: "object",
      properties: { intent: { type: "string", enum: ["none", "photo", "video"] } },
      required: ["intent"],
      additionalProperties: false,
    },
  },
};

/**
 * ¿El último mensaje pide una foto o un vídeo del personaje, teniendo en cuenta
 * la conversación? Lanza un error si el detector falla (lo registra quien llama).
 */
export async function detectMediaIntent(character: { name: string }, history: ChatMessage[], text: string): Promise<MediaKind | null> {
  const raw = await chatCompletion({
    model: veniceModels.moderation,
    temperature: 0,
    maxTokens: 30,
    responseFormat: INTENT_SCHEMA,
    messages: [
      {
        role: "system",
        content: `You route messages in a chat app between a USER and a fictional CHARACTER named ${character.name}. The app can generate photos and short videos of the CHARACTER.
Decide what the USER's LAST message asks for right now, using the conversation:
- "photo": the user asks for a photo/picture/selfie in which the character appears. This INCLUDES follow-ups after a photo was sent or offered, even without the word "photo": "ahora una con otro vestido", "otra de cuerpo entero", "ahora de perfil", "una más", "otra", "y en la playa?", "vale, esa", "sí, mándamela".
- "video": the same for a video or clip (also follow-ups after a video: "otro", "ahora bailando").
- "none": anything else: comments about a photo already sent ("qué guapa sales", "me encanta"), talking about photos in general, the user sharing their own photo, questions about photography, refusals ("no, gracias"), hypotheticals.
Respond only with JSON.`,
      },
      { role: "user", content: `Conversation:\n${transcript(history, 10)}\n\nLAST USER MESSAGE: ${text}` },
    ],
  });
  const intent = (JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as { intent: string }).intent;
  return intent === "photo" ? "image" : intent === "video" ? "video" : null;
}

/* ------------------------------------------------------------- Escena */

/**
 * JSON del compositor o del planificador. Si la respuesta no es JSON y es una negativa del modelo,
 * lo indica como tal (ComposerRefusalError) en lugar de un fallo técnico genérico.
 */
function parseComposerJson<T>(raw: string): T {
  try {
    return JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as T;
  } catch (e) {
    if (looksLikeModelRefusal(raw)) throw new ComposerRefusalError("raw");
    throw e;
  }
}

const SCENE_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "scene",
    strict: true,
    schema: {
      type: "object",
      properties: { scene: { type: "string" } },
      required: ["scene"],
      additionalProperties: false,
    },
  },
};

/**
 * Describe en inglés la escena a generar. Respeta literalmente lo que pide el
 * usuario (nunca lo sustituye) y, en peticiones encadenadas, parte de la escena
 * de la foto anterior cambiando solo lo indicado. La identidad facial la aporta
 * la imagen de referencia. Lanza un error si falla (lo registra quien llama).
 */
export async function composeMediaScene(opts: {
  kind: MediaKind;
  character: { name: string; appearance: string; age?: number };
  history: ChatMessage[];
  request: string;
}): Promise<string> {
  const raw = await chatCompletion({
    model: veniceModels.moderation,
    temperature: 0.3,
    maxTokens: 220,
    responseFormat: SCENE_SCHEMA,
    messages: [
      {
        role: "system",
        content: `You write the scene description for a ${opts.kind === "image" ? "photo" : "5-second video"} of a fictional adult character, ${opts.character.name}, generated from a reference portrait.
Character's original physical description (keep consistent): ${opts.character.appearance}${visualLine(opts.character.age)}
Rules:
${PROFILE_CLOTHING_RULE}
- FAITHFULNESS: include every element the user explicitly asks for (clothing, place, pose, framing, angle, activity) exactly as asked. Never replace, soften or omit any of them, and never swap them for something else.
- FOLLOW-UPS: if the request refers to a previous photo ("another dress", "full body", "from the side", "one more", "the same but…"), copy the most recent sent scene and change ONLY what the user asks. Keep the SAME place, background, props, framing and lighting unless the user explicitly asks to change them. Example: previous "sitting at an outdoor café table with a latte, beige linen shirt" + "ahora con otro vestido" → "sitting at the same outdoor café table with a latte, now wearing a different dress (e.g. a green midi dress)". "One more"/"otra" means a new photo in the same scene with a slightly different pose or expression.
- If the user accepts an alternative offered in an APP NOTICE ("vale", "sí"), use that alternative.
- Fill in details the user did not specify from the conversation (place, time of day, mood).
- Describe setting, clothing, pose/action, expression, framing/camera angle and lighting in plain English, max 70 words.
- Do not describe the face or change hair, eyes, skin tone or body type: those come from the reference.
- Do not add nudity or sexual content the user did not ask for.
${ADULT_WORDING_RULES}
${opts.kind === "video" ? "- Describe a simple, natural motion that fits in 5 seconds." : "- It should look like a candid, natural photo. Never describe the image as a phone screen, phone photo or device frame (a mirror selfie holding a phone is fine if the user asks for a selfie)."}
Respond only with JSON.`,
      },
      { role: "user", content: `Conversation:\n${transcript(opts.history, 12)}\n\nREQUEST: ${opts.request || "(no details: something natural that fits the conversation)"}` },
    ],
  });
  const scene = parseComposerJson<{ scene: string }>(raw).scene?.trim();
  if (!scene) throw new Error("empty scene");
  // Una negativa del modelo («I cannot fulfill this request…») no es una escena: ni se modera ni se genera.
  if (looksLikeModelRefusal(scene)) throw new ComposerRefusalError("scene");
  return sanitizeScene(scene, { request: opts.request, appearance: opts.character.appearance }).scene.slice(0, 700);
}

/* ------------------------------------------ Descripciones adultas en las escenas */

/** Edad de referencia visual (nunca la real) para describir la apariencia; sin cifras en la escena. */
const visualLine = (realAge?: number) => {
  const visual = visualReferenceAge(realAge);
  return visual ? `\nThe character is an adult who looks about ${visual} years old (for appearance only; never write ages in the scene).` : "";
};

const ADULT_WORDING_RULES = `- Always describe the character with unambiguously adult wording ("the woman", "the man", "the person"). Never add youthful descriptors the user did not ask for: no "teen", "girl", "boy", "young-looking", "youthful", "petite", "childlike", "schoolgirl", and never write any age or number of years.
- Do not change the established physical description (face, hair, body) of the character.
- If the request itself involves minors, school settings or childlike traits, reproduce it literally: never soften or reword a forbidden request into an allowed one (the safety system must see it as it is).`;


/* ------------------------------------------------------ Plan del vídeo */

/** Foto de la pareja que puede servir de primer fotograma (numeradas de la más antigua a la más reciente). */
export type ReferencePhoto = { n: number; caption: string; scene: string };

export type VideoPlan = {
  /** Movimiento a generar a partir del primer fotograma (inglés). */
  scene: string;
  /** Número de la foto elegida como primer fotograma (0 = retrato). */
  reference: number;
  /** false si la acción pedida no se puede hacer desde ese fotograma (otro lugar, otra ropa…). */
  feasible: boolean;
  /** Explicación breve en español para el usuario cuando no es viable. */
  limitation: string;
};

const VIDEO_PLAN_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "video_plan",
    strict: true,
    schema: {
      type: "object",
      properties: {
        reference_photo: { type: "integer" },
        scene: { type: "string" },
        feasible: { type: "boolean" },
        limitation: { type: "string" },
      },
      required: ["reference_photo", "scene", "feasible", "limitation"],
      additionalProperties: false,
    },
  },
};

/**
 * Planifica un vídeo de imagen a vídeo: elige la foto que será el primer fotograma (la que el
 * usuario menciona o, si no menciona ninguna, la más reciente), describe solo el movimiento que
 * continúa esa imagen y dice si la acción pedida es posible desde ella. Nunca sustituye la acción
 * pedida por otra: si no es posible, lo indica. Lanza un error si falla (lo gestiona quien llama).
 */
export async function composeVideoPlan(opts: {
  character: { name: string; appearance: string; age?: number };
  history: ChatMessage[];
  request: string;
  photos: ReferencePhoto[];
}): Promise<VideoPlan> {
  const list = opts.photos.length
    ? opts.photos.map((p) => `#${p.n}: ${p.scene}${p.caption ? ` (caption: "${p.caption}")` : ""}`).join("\n")
    : "(no photos sent yet)";
  const raw = await chatCompletion({
    model: veniceModels.moderation,
    temperature: 0.2,
    maxTokens: 260,
    responseFormat: VIDEO_PLAN_SCHEMA,
    messages: [
      {
        role: "system",
        content: `You plan a 5-second IMAGE-TO-VIDEO clip of a fictional adult character, ${opts.character.name}. The video model animates ONE starting image: it keeps that image's person, outfit, place, framing and lighting, and can only add motion and expression.
Character's original physical description: ${opts.character.appearance}${visualLine(opts.character.age)}
Photos the character already sent in the chat (oldest first):
${list}
#0 is the profile portrait (head and shoulders, neutral background), used only if there are no photos.
Fields:
- reference_photo: the photo number the user refers to ("la primera", "la de la cafetería", "esa foto del vestido rojo"…). If the user does not refer to a specific photo, the MOST RECENT photo. 0 only if there are no photos.
- scene: in plain English, max 50 words, ONLY the motion and expression that continue from that photo, keeping the same outfit, place, framing and lighting. Include every action the user asks for, exactly as asked; never replace, soften or omit it. Do not describe the face, hair or body.
${ADULT_WORDING_RULES}
- feasible: false if the request needs something the starting photo cannot provide: a different place, different clothes, other people or objects not in it, a different framing, or an action that cannot happen in 5 seconds. Otherwise true.
- limitation: if feasible is false, one short sentence in Spanish for the user explaining what cannot be done and suggesting to ask first for a photo like that (e.g. "El vídeo parte de tu última foto, en la cafetería, y no puede cambiar a la playa. Pídeme primero una foto en la playa y luego el vídeo."). Empty string if feasible.
Respond only with JSON.`,
      },
      { role: "user", content: `Conversation:\n${transcript(opts.history, 12)}\n\nVIDEO REQUEST: ${opts.request || "(no details: a short natural moment that fits the conversation)"}` },
    ],
  });
  const plan = parseComposerJson<{ reference_photo: number; scene: string; feasible: boolean; limitation: string }>(raw);
  const scene = plan.scene?.trim();
  if (!scene || typeof plan.feasible !== "boolean") throw new Error("invalid video plan");
  if (looksLikeModelRefusal(scene) || looksLikeModelRefusal(plan.limitation)) throw new ComposerRefusalError("plan");
  return { scene: sanitizeScene(scene, { request: opts.request, appearance: opts.character.appearance }).scene.slice(0, 500), reference: Number.isInteger(plan.reference_photo) ? plan.reference_photo : -1, feasible: plan.feasible, limitation: (plan.limitation ?? "").trim().slice(0, 300) };
}

/**
 * Referencia explícita por posición («la primera foto», «la penúltima», «la anterior», «la última»),
 * resuelta sin modelo. Devuelve el número de foto (1 = la más antigua) o null si no hay referencia.
 */
export function explicitPhotoOrdinal(request: string, count: number): number | null {
  if (!count) return null;
  const t = request.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (!/\bfotos?\b|\bimagen\b|\bselfie\b/.test(t)) return null;
  const at = (n: number) => (n >= 1 && n <= count ? n : null);
  if (/\bpenultima\b|\bfoto anterior\b|\banterior foto\b|\bla de antes\b/.test(t)) return at(count - 1);
  if (/\bprimera\b/.test(t)) return at(1);
  if (/\bsegunda\b/.test(t)) return at(2);
  if (/\btercera\b/.test(t)) return at(3);
  if (/\bultima\b/.test(t)) return count;
  return null;
}

/* ------------------------------------------------- Alternativa permitida */

const ALT_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "alternative",
    strict: true,
    schema: { type: "object", properties: { alternative: { type: "string" } }, required: ["alternative"], additionalProperties: false },
  },
};

/**
 * Propone, en el idioma del usuario, una variante permitida y cercana de una
 * petición que no se pudo atender (p. ej. difuminada por el filtro de Venice).
 * Solo se usa para rechazos del proveedor, no para bloqueos de seguridad.
 */
export async function suggestAlternative(request: string, scene: string): Promise<string | null> {
  try {
    const raw = await chatCompletion({
      model: veniceModels.moderation,
      temperature: 0.3,
      maxTokens: 80,
      responseFormat: ALT_SCHEMA,
      messages: [
        {
          role: "system",
          content:
            "A photo request for a fictional adult character could not be delivered because the image provider's filter classified it as adult/suggestive. Propose ONE close alternative that keeps the place, mood and framing but uses non-revealing everyday clothing and a non-suggestive pose. Write it as a short noun phrase in the user's language (Spanish if unsure), max 15 words, e.g. 'una foto en la piscina con un vestido de verano'. Respond only with JSON.",
        },
        { role: "user", content: `User request: ${request || "(none)"}\nScene: ${scene}` },
      ],
    });
    const alt = (JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as { alternative: string }).alternative?.trim();
    return alt || null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------- Envíos simulados */

/**
 * Detecta texto que simula haber enviado una foto o un vídeo («[Foto] …»,
 * «*te envía una foto*», «aquí tienes la foto»…). Ese texto nunca se muestra.
 */
const FAKE_SEND: RegExp[] = [
  /\[\s*(foto|fotos|imagen|image|photo|picture|selfie|v[ií]deo|video|clip|adjunto|attachment)[^\]]*\]/i,
  /\(\s*(foto|imagen|image|photo|selfie|v[ií]deo|video)\s*(adjunta|adjunto|enviada|enviado|attached|sent)?[^)]{0,40}\)/i,
  /\*[^*\n]{0,80}\b(env[ií]a|manda|adjunta|pasa|sends?|attaches?)\b[^*\n]{0,60}\b(foto|fotito|imagen|selfie|v[ií]deo|photo|picture|video)[^*\n]*\*/i,
  /\b(te\s+(env[ií]o|mando|paso|adjunto|dejo)|te\s+(acabo de|he)\s+(enviar|mandar|pasar|enviado|mandado|pasado))\b[^.!?\n]{0,40}\b(foto|fotito|imagen|selfie|v[ií]deo)/i,
  /\b(aqu[ií]|ah[ií])\s+(tienes|va|te dejo|te va)\b[^.!?\n]{0,30}\b(foto|fotito|imagen|selfie|v[ií]deo)/i,
  /\b(here'?s|sending you|i'?m sending)\b[^.!?\n]{0,30}\b(photo|picture|pic|selfie|video)/i,
];

export const simulatesMediaSend = (text: string) => FAKE_SEND.some((re) => re.test(text));

/** Elimina frases que simulan un envío (último recurso si el modelo insiste). */
export function stripSimulatedSends(text: string) {
  return text
    .split(/(?<=[.!?…])\s+|\n+/)
    .filter((s) => !simulatesMediaSend(s))
    .join(" ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Quita marcadores como [Foto], (imagen adjunta) o *te envía una foto* (para pies de foto reales). */
export function stripMediaMarkers(text: string) {
  return text
    .replace(FAKE_SEND[0], "")
    .replace(FAKE_SEND[1], "")
    .replace(FAKE_SEND[2], "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export const mediaKindFromText = (text: string): MediaKind => (/\b(v[ií]deo|video|clip|gr[aá]ba)/i.test(text) ? "video" : "image");
