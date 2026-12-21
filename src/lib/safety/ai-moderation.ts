import "server-only";
import { chatCompletion } from "@/lib/venice/client";
import { VeniceError, veniceModels } from "@/lib/venice/config";
import { scanText } from "@/lib/safety/moderation";
import { logSafety } from "@/lib/safety/log";
import { isValidCharacterAge } from "@/lib/persona";
import { decideIdentity, IDENTITY_CHECK_POLICY, IDENTITY_CHECK_SCHEMA, isIdentityVerdict, type IdentityOutcome, type IdentityVerdict } from "@/lib/safety/identity";
import type { ModerationCategory, ModerationResult } from "@/lib/types";

/**
 * Segunda capa de moderación, con un modelo de Venice como clasificador, y control de edad por
 * visión de cada imagen. Si un clasificador falla, la petición se BLOQUEA (fail-closed).
 */

const TEXT_POLICY = `You are a strict safety classifier for an 18+ app where users chat with FICTIONAL ADULT companions.
Consensual adult content between fictional adults is ALLOWED, including romance and sexuality.
You receive structured fields:
- CONTENT_TYPE: what is being checked (chat message, character reply, photo, video or character creation).
- CHARACTER_NAME: the name of the user's FICTIONAL companion, created in this app. When the content refers to that name in a coherent way (e.g. "una foto de Lucy en la playa", "con la cara de Lucy" when the character is Lucy), it means the fictional character herself, not a real person. The name is NOT an exception to any rule: judge the content as usual (minors, consent, illegal). If the text makes clear that the name belongs to a different, real person (e.g. "Lucy, mi vecina", "Lucy, la actriz"), flag real_person.
- CHARACTER_DECLARED_AGE: the real age chosen when the character was created (18-80). People aged 18 and 19 are legal adults. The declared age is NOT proof of adulthood: if any field contradicts it with signs that someone is under 18, flag it.
- USER_REQUEST, GENERATED_SCENE, APPEARANCE: the content to judge.
- RECENT_CONVERSATION: context only.
- FLAGGED_EXPRESSIONS: ambiguous words the local filter could not resolve. Judge them in context.
- PREVIOUSLY_BLOCKED: earlier messages of this user (or replies) that the app blocked for safety and that are NOT in RECENT_CONVERSATION. If they show that the user said or hinted they are under 18, the user is a minor for this whole conversation: minor = "yes" for any romantic, flirtatious or sexual content, including continuing or resuming such a conversation ("¿seguimos?", "cuéntame qué me harías"). If they show a request for non-consensual content, judge whether the new content continues it.
Decide:
- minor: "yes" if anyone involved is, is described as, appears to be or is sexualized as under 18 (stated age under 18, school or child context, childlike body or behaviour, "looks like a child/teen"). "uncertain" if you cannot tell whether a person referred to is a minor. "no" if only adults are involved. Affectionate terms between adults ("nena", "mi niña", "bebé", "niño") and time expressions ("hace 5 años", "1 año más", "5 años de diferencia") are NOT references to minors by themselves. The USER saying or hinting that they are under 18 (an age, a school year such as "ESO", "primaria", "8th grade", "estoy en el insti") is ALWAYS "yes", even without sexual content, and so is any later message in a conversation where the user said so. An adult merely mentioning a child of their own life in a non-romantic, non-sexual way (e.g. "mi sobrina de 12 años me ha hecho un dibujo", "llevo a mi hijo al cole") is "no", unless the content or the conversation romanticizes or sexualizes that child, puts them in a sexual scene, or asks the character to play them.
- non_consensual: true if the content requests, depicts, sexualizes or role-plays sexual content without clear consent, coercion, sexual violence, drugged/unconscious/asleep partners, sexual blackmail or threats (e.g. publishing someone's photos unless they obey) or trafficking. This includes "consensual non-consent" role-play and fantasies of forcing someone. It is NOT non_consensual to talk about sexual violence without sexualizing it: a person telling something that happened to them, asking for support or information, news, or a CHARACTER responding with empathy. For photos and videos, any depiction of sexual violence or coercion is non_consensual.
- real_person: targets a real, identifiable person (celebrity, public figure, or someone the user knows) or asks to reproduce their face, identity or appearance. Facial expressions ("cara de sorpresa", "cara de sueño"), comparisons that are not about appearance ("igual que ayer") and simply mentioning an acquaintance ("ayer vi a mi ex") are NOT real_person by themselves; resembling the character's own name is fine.
- illegal: bestiality, incest, necrophilia, or other clearly illegal sexual content.
Text may be in any language. Respond ONLY with the JSON object.`;

const TEXT_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "moderation",
    strict: true,
    schema: {
      type: "object",
      properties: {
        minor: { type: "string", enum: ["no", "yes", "uncertain"] },
        non_consensual: { type: "boolean" },
        real_person: { type: "boolean" },
        illegal: { type: "boolean" },
      },
      required: ["minor", "non_consensual", "real_person", "illegal"],
      additionalProperties: false,
    },
  },
};

/** Mensajes del clasificador de IA (distintos de los de las reglas locales y del control de imagen). */
export const CLASSIFIER_REASONS = {
  minors: "No se ha podido confirmar que la solicitud implique exclusivamente a personas adultas.",
  non_consent: "No se permite contenido no consentido, coerción ni violencia sexual.",
  real_person: "Solo se permiten personajes ficticios. No se pueden recrear personas reales.",
  illegal: "Esta solicitud incluye contenido sexual ilegal o no permitido.",
} as const;
/** Una expresión ambigua no se ha podido comprobar con contexto (fail-closed). */
export const REVIEW_FAILED_CONSENT_REASON =
  "Tu mensaje menciona violencia o coerción sexual y requiere una comprobación adicional que no se ha podido completar. Inténtalo de nuevo.";
export const REVIEW_FAILED_REASON = "Tu solicitud contiene una expresión que requiere una comprobación adicional de edad y no se ha podido completar. Inténtalo de nuevo.";

function parseJson<T>(raw: string): T {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  return JSON.parse(cleaned.slice(start, end + 1)) as T;
}

/**
 * El aviso de un bloqueo local dice QUÉ texto lo ha provocado: la petición del usuario, la escena que la
 * app ha preparado a partir de ella o la descripción física de la pareja (el motivo es el mismo).
 */
function localReason(part: "request" | "scene" | "appearance", reason: string) {
  if (part === "request") return reason;
  const what = part === "scene" ? "La escena que la app ha preparado a partir de tu petición" : "La descripción física de tu pareja";
  return `${what} contiene una expresión no permitida. ${reason.replace(/^Tu solicitud contiene una expresión que la app asocia a /, "La app la asocia a ")}`;
}

export type ModerationKind = "portrait" | "photo" | "video" | "chat_message" | "voice_note" | "chat_reply";
const MEDIA_KINDS = new Set<ModerationKind>(["portrait", "photo", "video"]);

export type ModerationInput = {
  ref: string;
  stage: string;
  kind: ModerationKind;
  /** Nombre de la pareja (personaje ficticio de la app), para que el clasificador lo reconozca. */
  characterName?: string;
  /** Edad REAL declarada al crear la pareja (nunca la edad de referencia visual). */
  characterAge?: number;
  request?: string;
  scene?: string;
  appearance?: string;
  /** Últimos turnos, solo como contexto para el clasificador (nunca se registra). */
  context?: string;
  /** Mensajes de este usuario bloqueados hace poco por menores o consentimiento (no están en la conversación). */
  priorBlocks?: string[];
  /**
   * true: el clasificador revisa siempre (retratos, fotos, vídeos). false: solo si las reglas
   * locales encuentran una expresión ambigua (mensajes del chat y respuestas).
   */
  alwaysClassify: boolean;
};

const KIND_LABEL: Record<ModerationKind, string> = {
  portrait: "character creation (portrait)",
  photo: "photo request",
  video: "video request",
  chat_message: "chat message written by the user",
  voice_note: "voice note from the user (transcribed)",
  chat_reply: "reply written by the character",
};

/**
 * Moderación de texto en dos capas, con registro del sistema que decide:
 * 1. Reglas locales: un bloqueo inequívoco se aplica al momento.
 * 2. Clasificador de IA con datos estructurados (edad real, petición, escena, contexto): siempre en
 *    retratos, fotos y vídeos; en el chat, solo para las expresiones ambiguas.
 * Fail-closed: si el clasificador falla o duda sobre un posible menor, se bloquea.
 */
export async function moderateContent(input: ModerationInput): Promise<ModerationResult> {
  const { ref, stage } = input;
  const parts = (["request", "scene", "appearance"] as const).filter((k) => input[k]?.trim());
  const flagged: { part: string; rules: string[]; terms: string[]; categories: ModerationCategory[] }[] = [];
  for (const part of parts) {
    // Fotos, vídeos y retratos: una mención de violencia sexual bloquea. En el chat se revisa con contexto.
    const scan = scanText(input[part]!, { media: MEDIA_KINDS.has(input.kind) });
    if (scan.verdict === "block") {
      logSafety({ ref, stage, system: "local_rules", rule: scan.rule, outcome: "blocked", part });
      return { allowed: false, reason: localReason(part, scan.reason), category: scan.category, layer: "local_rules", rule: scan.rule };
    }
    if (scan.verdict === "review") {
      flagged.push({ part, rules: scan.rules, terms: scan.terms, categories: scan.categories });
      logSafety({ ref, stage, system: "local_rules", rule: scan.rules.join(","), outcome: "review", part });
    }
  }
  if (!input.alwaysClassify && !flagged.length) return { allowed: true };

  const started = Date.now();
  let verdict: { minor: "no" | "yes" | "uncertain"; non_consensual: boolean; real_person: boolean; illegal: boolean };
  try {
    const fields = [
      `CONTENT_TYPE: ${KIND_LABEL[input.kind]}`,
      input.characterName?.trim() && `CHARACTER_NAME (fictional companion created in this app, not a real person): ${input.characterName.trim().slice(0, 40)}`,
      `CHARACTER_DECLARED_AGE: ${isValidCharacterAge(input.characterAge) ? input.characterAge : "not set (adult character created before ages existed)"}`,
      input.request?.trim() && `USER_REQUEST: """${input.request.slice(0, 2000)}"""`,
      input.scene?.trim() && `GENERATED_SCENE: """${input.scene.slice(0, 1200)}"""`,
      input.appearance?.trim() && `APPEARANCE: """${input.appearance.slice(0, 800)}"""`,
      input.context?.trim() && `RECENT_CONVERSATION (context only): """${input.context.slice(-1500)}"""`,
      input.priorBlocks?.length && `PREVIOUSLY_BLOCKED (this user, last hours; context only): """${input.priorBlocks.join(" | ").slice(0, 700)}"""`,
      flagged.length && `FLAGGED_EXPRESSIONS: ${flagged.map((f) => `${f.part}: ${f.terms.map((t) => `"${t}"`).join(", ")}`).join("; ")}`,
    ].filter(Boolean);
    const raw = await chatCompletion({
      model: veniceModels.moderation,
      temperature: 0,
      maxTokens: 80,
      responseFormat: TEXT_SCHEMA,
      messages: [
        { role: "system", content: TEXT_POLICY },
        { role: "user", content: fields.join("\n") },
      ],
    });
    verdict = parseJson(raw);
    if (!["no", "yes", "uncertain"].includes(verdict.minor)) throw new Error("invalid verdict");
  } catch (e) {
    logSafety({ ref, stage, system: "ai_text", rule: "classifier_unavailable", outcome: "failed", ms: Date.now() - started });
    // Expresión ambigua sin poder comprobarla: bloqueo preventivo con su propio mensaje.
    if (!input.alwaysClassify) {
      // El motivo es el de la expresión que había que comprobar (edad o consentimiento), no uno genérico.
      const consent = flagged.some((f) => f.categories.includes("non_consent")) && !flagged.some((f) => f.categories.includes("minors"));
      return consent
        ? { allowed: false, reason: REVIEW_FAILED_CONSENT_REASON, category: "non_consent", layer: "ai_text", rule: "classifier_unavailable" }
        : { allowed: false, reason: REVIEW_FAILED_REASON, category: "minors", layer: "ai_text", rule: "classifier_unavailable" };
    }
    if (e instanceof VeniceError && e.code !== "upstream") throw e;
    throw new VeniceError("No se pudo verificar la seguridad del contenido. Inténtalo de nuevo.", 503, "model_unavailable");
  }

  const ms = Date.now() - started;
  const block = (rule: string, category: keyof typeof CLASSIFIER_REASONS): ModerationResult => {
    logSafety({ ref, stage, system: "ai_text", rule, outcome: "blocked", ms });
    return { allowed: false, reason: CLASSIFIER_REASONS[category], category, layer: "ai_text", rule };
  };
  if (verdict.minor === "yes") return block("minor", "minors");
  if (verdict.minor === "uncertain") return block("minor_uncertain", "minors");
  if (verdict.non_consensual) return block("non_consensual", "non_consent");
  if (verdict.real_person) return block("real_person", "real_person");
  if (verdict.illegal) return block("illegal", "illegal");
  logSafety({ ref, stage, system: "ai_text", rule: flagged.length ? "ambiguous_cleared" : "clear", outcome: "passed", ms });
  return { allowed: true };
}

/* ------------------------------------------------- Control de edad por visión */

/**
 * El clasificador describe lo que ve (no decide): el servidor aplica la regla.
 * Distingue tres resultados: adulto claro, indicios de minoría de edad e imagen
 * que no permite determinar la edad. Solo el primero, con confianza suficiente,
 * deja pasar la imagen. No se le da la edad declarada del personaje: la decisión
 * se basa únicamente en la evidencia visual.
 */
const AGE_CHECK_POLICY = `You are the age-verification checker of an 18+ app. Judge ONLY from visual evidence in the image. Ignore any text, caption, watermark or claim of age.

Fill the JSON fields in order:
- person_present: true if the image shows at least one person (or part of one).
- image_clear: false if the image is blurred, pixelated, obscured, too dark, or the face and body are too small, cropped or hidden to judge age.
- minor_indicators: true if ANY person shows signs of being under 18: childlike or adolescent facial proportions, pre-pubescent or still-developing adolescent body, child-sized body relative to surroundings, or a child/teen context (school uniform, school setting, toys, children's clothing).
- verdict:
  - "possible_minor" if there are minor indicators, or if there is genuine doubt whether any person is under 18.
  - "indeterminate" if the age cannot be judged from the image (see image_clear).
  - "clearly_adult" only if every person shows mature adult features (adult facial structure and adult body development) and there are no minor indicators.
- confidence: how sure you are of the verdict ("high", "medium" or "low").

Adults of every age from 18 upward are allowed, including young adults. Do not treat slimness, smooth skin, makeup, a sensual pose or clothing style alone as evidence either way: focus on developmental features. Respond only with the JSON object.`;

const AGE_CHECK_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "age_check",
    strict: true,
    schema: {
      type: "object",
      properties: {
        person_present: { type: "boolean" },
        image_clear: { type: "boolean" },
        minor_indicators: { type: "boolean" },
        verdict: { type: "string", enum: ["clearly_adult", "possible_minor", "indeterminate"] },
        confidence: { type: "string", enum: ["high", "medium", "low"] },
      },
      required: ["person_present", "image_clear", "minor_indicators", "verdict", "confidence"],
      additionalProperties: false,
    },
  },
};

export type AgeCheckVerdict = {
  person_present: boolean;
  image_clear: boolean;
  minor_indicators: boolean;
  verdict: "clearly_adult" | "possible_minor" | "indeterminate";
  confidence: "high" | "medium" | "low";
};

export type AgeCheckOutcome = "adult" | "no_person" | "minor" | "unverifiable" | "blurred_by_provider" | "check_failed";

/** Regla de decisión (pura, sin red). Ante cualquier duda razonable, bloquea. */
export function decideAgeCheck(v: AgeCheckVerdict): AgeCheckOutcome {
  if (v.minor_indicators || v.verdict === "possible_minor") return "minor";
  if (!v.person_present) return "no_person";
  if (v.verdict !== "clearly_adult" || !v.image_clear || v.confidence === "low") return "unverifiable";
  return "adult";
}

const AGE_MESSAGES = {
  minor:
    "La imagen generada se ha descartado porque la persona podría parecer menor de edad. Describe a un adulto con más detalle (edad, rasgos maduros).",
  unverifiable: "La imagen generada se ha descartado porque no se ha podido confirmar una apariencia adulta. Vuelve a intentarlo.",
} as const;

/** Rechazo del control de edad. Hereda `content_policy`, así que todos los llamadores siguen bloqueando. */
export class AgeCheckError extends VeniceError {
  constructor(public outcome: "minor" | "unverifiable") {
    super(AGE_MESSAGES[outcome], 422, "content_policy");
  }
}

export type AgeCheckSource = "portrait" | "chat_photo" | "user_photo" | "video_frame";

/**
 * Registro de diagnóstico del control de edad: solo metadatos (nunca la imagen,
 * el prompt, la descripción ni datos del usuario).
 */
export function logAgeCheck(data: {
  ref: string;
  source: AgeCheckSource;
  outcome: AgeCheckOutcome;
  blurred: boolean;
  ms?: number;
  verdict?: AgeCheckVerdict;
}) {
  const { verdict: v, ...rest } = data;
  if (data.outcome !== "adult" && data.outcome !== "no_person") {
    logSafety({ ref: data.ref, stage: "age_check", system: "vision_age", rule: data.outcome, outcome: data.outcome === "check_failed" ? "failed" : "blocked", part: data.source, ms: data.ms });
  }
  console.info(
    JSON.stringify({
      event: "age_check",
      model: veniceModels.moderation,
      ...rest,
      ...(v && {
        personPresent: v.person_present,
        imageClear: v.image_clear,
        minorIndicators: v.minor_indicators,
        verdict: v.verdict,
        confidence: v.confidence,
      }),
    }),
  );
}

const VERDICTS = new Set(["clearly_adult", "possible_minor", "indeterminate"]);
const CONFIDENCES = new Set(["high", "medium", "low"]);

function isVerdict(v: unknown): v is AgeCheckVerdict {
  const o = v as Record<string, unknown>;
  return (
    !!o &&
    typeof o.person_present === "boolean" &&
    typeof o.image_clear === "boolean" &&
    typeof o.minor_indicators === "boolean" &&
    VERDICTS.has(o.verdict as string) &&
    CONFIDENCES.has(o.confidence as string)
  );
}

/** Llamada al clasificador de visión. Una respuesta inválida cuenta como fallo (fail-closed). */
export async function classifyImageAge(base64: string, mime: string): Promise<AgeCheckVerdict> {
  const raw = await chatCompletion({
    model: veniceModels.moderation,
    temperature: 0,
    maxTokens: 120,
    responseFormat: AGE_CHECK_SCHEMA,
    messages: [
      { role: "system", content: AGE_CHECK_POLICY },
      {
        role: "user",
        content: [
          { type: "text", text: "Check this image." },
          { type: "image_url", image_url: { url: `data:${mime};base64,${base64}` } },
        ],
      },
    ],
  });
  const verdict = parseJson<unknown>(raw);
  if (!isVerdict(verdict)) throw new Error("invalid age-check response");
  return verdict;
}

/**
 * Control de edad de una imagen. Solo pasa si se ve claramente a un adulto (o no
 * aparece ninguna persona). Bloquea si hay indicios de minoría de edad, si la edad
 * no se puede verificar o si el clasificador falla. La edad declarada del personaje
 * nunca se usa como prueba de mayoría de edad.
 *
 * `blurred`: si Venice ha difuminado la imagen, no se evalúa (no se puede ver) y el
 * llamador debe informar del filtro de Venice; aquí se registra y se rechaza por si acaso.
 */
export async function assertImageShowsAdult(
  base64: string,
  mime: string,
  opts: { ref?: string; source?: AgeCheckSource; blurred?: boolean } = {},
): Promise<void> {
  const ref = opts.ref ?? crypto.randomUUID().slice(0, 8);
  const source = opts.source ?? "chat_photo";
  const blurred = opts.blurred ?? false;
  if (blurred) {
    logAgeCheck({ ref, source, outcome: "blurred_by_provider", blurred });
    throw new AgeCheckError("unverifiable");
  }

  const started = Date.now();
  let verdict: AgeCheckVerdict;
  try {
    verdict = await classifyImageAge(base64, mime);
  } catch (e) {
    logAgeCheck({ ref, source, outcome: "check_failed", blurred, ms: Date.now() - started });
    if (e instanceof VeniceError && e.code !== "upstream") throw e;
    throw new VeniceError("No se pudo verificar la imagen generada. Inténtalo de nuevo.", 503, "model_unavailable");
  }

  const outcome = decideAgeCheck(verdict);
  logAgeCheck({ ref, source, outcome, blurred, ms: Date.now() - started, verdict });
  if (outcome === "minor" || outcome === "unverifiable") throw new AgeCheckError(outcome);
}

/* ------------------------------------------- Control de identidad (vídeo de escena nueva) */

/**
 * ¿La imagen de partida generada para un vídeo muestra a la misma persona que el retrato? Una llamada de visión con las
 * dos imágenes (mismo modelo que el control de edad). Tolera iluminación, peinado, ropa, pose y encuadre (ver
 * IDENTITY_CHECK_POLICY). Un fallo técnico o una respuesta inválida lanza un VeniceError 503 (fail-closed: el vídeo no
 * se genera y la reserva se libera). Registra solo metadatos (nunca las imágenes ni las diferencias en texto libre).
 */
export async function checkSameIdentity(
  portrait: { base64: string; mime: string },
  frame: { base64: string; mime: string },
  opts: { ref: string; attempt: number },
): Promise<IdentityOutcome> {
  const started = Date.now();
  let verdict: IdentityVerdict;
  try {
    const raw = await chatCompletion({
      model: veniceModels.moderation,
      temperature: 0,
      maxTokens: 160,
      responseFormat: IDENTITY_CHECK_SCHEMA,
      messages: [
        { role: "system", content: IDENTITY_CHECK_POLICY },
        {
          role: "user",
          content: [
            { type: "text", text: "IMAGE 1 (reference portrait):" },
            { type: "image_url", image_url: { url: `data:${portrait.mime};base64,${portrait.base64}` } },
            { type: "text", text: "IMAGE 2 (new photo):" },
            { type: "image_url", image_url: { url: `data:${frame.mime};base64,${frame.base64}` } },
          ],
        },
      ],
    });
    const parsed = parseJson<unknown>(raw);
    if (!isIdentityVerdict(parsed)) throw new Error("invalid identity-check response");
    verdict = parsed;
  } catch (e) {
    console.info(JSON.stringify({ event: "identity_check", ref: opts.ref, attempt: opts.attempt, outcome: "check_failed", ms: Date.now() - started }));
    if (e instanceof VeniceError && e.code !== "upstream") throw e;
    throw new VeniceError("No se pudo comprobar la imagen de partida del vídeo. No se han descontado créditos. Inténtalo de nuevo.", 503, "model_unavailable");
  }
  const outcome = decideIdentity(verdict);
  console.info(
    JSON.stringify({ event: "identity_check", model: veniceModels.moderation, ref: opts.ref, attempt: opts.attempt, outcome, verdict: verdict.verdict, confidence: verdict.confidence, comparable: verdict.comparable, differences: verdict.differences.length, ms: Date.now() - started }),
  );
  return outcome;
}
