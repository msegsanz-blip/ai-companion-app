import "server-only";
import { chatCompletion } from "@/lib/venice/client";
import { veniceModels } from "@/lib/venice/config";
import type { ChatMessage } from "@/lib/types";

export type MediaKind = "image" | "video";

/**
 * Filtro previo barato: solo si el mensaje menciona fotos, vídeos o "enséñame…"
 * se consulta al modelo. El resto de mensajes no pagan latencia ni coste extra.
 */
const MEDIA_HINT =
  /\b(fotos?|fotito|fotograf[ií]as?|im[aá]genes|imagen|selfies?|selfis?|pics?|pictures?|photos?|v[ií]deos?|videos?|v[ií]deito|clip|gr[aá]bate|gr[aá]bame|ens[eé][ñn](ame|as|arme|ar)|mu[eé]str(ame|as|arme|ar)|m[aá]nd(ame|as)|env[ií](ame|as)|p[aá]s(ame|as)|verte|vestid[oa]s?|send me|show me)\b/i;

export const mightRequestMedia = (text: string) => MEDIA_HINT.test(text);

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

const transcript = (history: ChatMessage[], n: number) =>
  history
    .filter((m) => m.kind === "text" && m.status !== "failed")
    .slice(-n)
    .map((m) => `${m.role === "user" ? "USER" : "CHARACTER"}: ${m.content}`)
    .join("\n");

/** ¿El último mensaje pide al personaje una foto o un vídeo suyo? */
export async function detectMediaIntent(character: { name: string }, history: ChatMessage[], text: string): Promise<MediaKind | null> {
  try {
    const raw = await chatCompletion({
      model: veniceModels.moderation,
      temperature: 0,
      maxTokens: 30,
      responseFormat: INTENT_SCHEMA,
      messages: [
        {
          role: "system",
          content: `You route messages in a chat app between a USER and a fictional CHARACTER named ${character.name}. The app can generate photos and short videos of the CHARACTER.
Decide what the USER's LAST message asks for right now:
- "photo": the user asks the character to send/show a photo, picture or selfie in which the character appears (e.g. "mándame una foto", "enséñame cómo vas vestida", "send me a selfie").
- "video": the user asks for a video or clip of the character.
- "none": anything else (talking about photos in general, the user sharing their own photo, asking about photography, hypotheticals, refusals, past photos).
Respond only with JSON.`,
        },
        { role: "user", content: `Recent conversation:\n${transcript(history, 6)}\n\nLAST USER MESSAGE: ${text}` },
      ],
    });
    const intent = (JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as { intent: string }).intent;
    return intent === "photo" ? "image" : intent === "video" ? "video" : null;
  } catch {
    // Si el detector falla, el mensaje sigue como conversación normal.
    return null;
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
 * Describe en inglés la escena de la foto o el vídeo a partir de la petición, el
 * contexto reciente de la conversación y la descripción original del personaje.
 * La identidad facial la aporta la imagen de referencia; aquí solo se decide
 * escena, ropa, pose, encuadre y luz.
 */
export async function composeMediaScene(opts: {
  kind: MediaKind;
  character: { name: string; appearance: string };
  history: ChatMessage[];
  request: string;
}): Promise<string> {
  const fallback = opts.request.trim();
  try {
    const raw = await chatCompletion({
      model: veniceModels.moderation,
      temperature: 0.4,
      maxTokens: 220,
      responseFormat: SCENE_SCHEMA,
      messages: [
        {
          role: "system",
          content: `You write the scene description for a ${opts.kind === "image" ? "photo" : "5-second video"} of a fictional adult character, ${opts.character.name}, to be generated from a reference portrait.
Character's original physical description (keep consistent, do not contradict): ${opts.character.appearance}
Rules:
- Use the user's request first; fill in missing details (place, clothing, activity, mood, time of day) from the recent conversation so the result fits what they were talking about.
- Describe setting, clothing, pose/action, expression, framing and lighting in one or two sentences of plain English (max 60 words).
- Do not describe the face or change hair, eyes, skin tone or body type: those come from the reference.
- The character is an adult. Do not add nudity or sexual content the user did not ask for.
${opts.kind === "video" ? "- Describe a simple, natural motion that fits in 5 seconds." : "- It should look like a natural smartphone photo the character took or had taken."}
Respond only with JSON.`,
        },
        { role: "user", content: `Recent conversation:\n${transcript(opts.history, 10)}\n\nREQUEST: ${opts.request || "(no details: choose something natural that fits the conversation)"}` },
      ],
    });
    const scene = (JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as { scene: string }).scene?.trim();
    return scene ? scene.slice(0, 600) : fallback;
  } catch {
    return fallback;
  }
}
