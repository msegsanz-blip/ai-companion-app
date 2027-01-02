import { tokensCost } from "../server/costs.ts";
import { checkSceneFidelity, isFollowUp, requiredElements, type RequiredElement } from "./scene-fidelity.ts";

/**
 * Verificador independiente de fidelidad (2027-01-02). Compara la petición del usuario (y la escena de la foto anterior,
 * solo si pide continuidad) con la escena propuesta por el compositor, usando el modelo de texto que la app ya usa para
 * moderar, y clasifica cada requisito explícito como conservado, ausente o contradicho, entendiendo sinónimos y la
 * diferencia español/inglés.
 *
 * No se confía en el modelo a ciegas. El servidor comprueba, sin coste:
 * - que cada cita de la petición exista de verdad en la petición (o en la escena anterior): si no, es un requisito
 *   inventado y se descarta;
 * - que cada cita de la escena exista de verdad en la escena: un «conservado» sin evidencia real no cuenta como
 *   conservado, sino como no verificable;
 * - COBERTURA: cada palabra descriptiva de la petición debe pertenecer a algún requisito. La ausencia de errores
 *   detectados no es una confirmación: si el verificador se deja algo, la escena es «no verificable».
 */

export type SceneVerdict = "faithful" | "unfaithful" | "unverifiable";

export interface CheckedRequirement {
  source: "request" | "previous_photo";
  category: string;
  requestQuote: string;
  requirement: string;
  status: "kept" | "missing" | "contradicted" | "unverified";
  sceneQuote: string;
}

export interface SceneCheck {
  verdict: SceneVerdict;
  /** Quién decidió: el verificador, o las reglas fijas si el verificador no respondió. */
  source: "verifier" | "rules" | "none";
  requirements: CheckedRequirement[];
  /** Requisitos con cita que no existe en la petición: descartados. */
  invented: number;
  /** Palabras descriptivas de la petición que ningún requisito cubre. */
  uncovered: string[];
  /** Resultado de las reglas fijas (siempre se calcula: es gratis). */
  rules: ReturnType<typeof checkSceneFidelity>;
  rulesRequired: RequiredElement[];
  verifierError?: string;
  ms: number;
  tokens: { in: number; out: number };
  usd: number | null;
}

/* ------------------------------------------------------------------------------------------ Texto y citas */

export const normalizeText = (s: string) =>
  ` ${s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9ñ]+/g, " ")
    .trim()} `;

/** La cita existe de verdad en el texto (sin distinguir mayúsculas, tildes ni signos; por palabras completas). */
export function containsQuote(text: string, quote: string): boolean {
  const q = normalizeText(quote);
  return q.trim().length >= 2 && normalizeText(text).includes(q);
}

/**
 * Palabras que no describen la foto: artículos, preposiciones, fórmulas para pedirla, saludos, apelativos y verbos
 * auxiliares. Todo lo demás de la petición debe quedar cubierto por algún requisito.
 */
const STOPWORDS = new Set(
  `a al algo ante asi aqui ahi alli bajo cada como con contra cual de del desde donde durante e el ella ellas ello en entre
  era eres es esa ese eso esta este esto estas estos la las le les lo los me mi mis muy mas nos o os para pero por que
  se sea si sin sobre su sus te ti tu tus tuya tuyo tuyas tuyos un una unas uno unos y ya yo ahora bien tambien solo
  foto fotos fotito fotografia fotografias imagen imagenes selfie selfi pic picture photo photos image
  manda mandame mandas mandarme mandes mandeme envia enviame envias enviarme envies pasa pasame pasas dame damela
  ensename muestrame hazme hazte haz hagas sacate sacarte saca quiero queria quisiera gustaria gusta encantaria puedes
  podrias puede podria porfa porfavor favor please send me you your the an of in on with at to and or
  hola holi oye mira bueno pues venga vale eh ey cariño carino amor amorcito cielo vida corazon guapa guapo preciosa
  precioso bebe nena nene reina rey mi tu
  estar estes este estas esta estando estar sea seas ser salir salgas sales salga llevar llevando llevas lleva lleves
  tener tengas tienes ver verte vea veo otra otro otras otros igual misma mismo vez nueva nuevo`.split(/\s+/).filter(Boolean),
);

/** Palabras descriptivas de la petición (las que algún requisito debe cubrir). */
export function contentWords(request: string): string[] {
  return [...new Set(normalizeText(request.replace(/\[\[[a-z_]+\]\]/g, " ")).trim().split(" ").filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w)))];
}

/** Palabras descriptivas que no aparecen en ninguna de las citas. */
export function uncoveredWords(request: string, quotes: string[]): string[] {
  const covered = new Set(quotes.flatMap((q) => normalizeText(q).trim().split(" ")));
  return contentWords(request).filter((w) => !covered.has(w));
}

/* ------------------------------------------------------------------------------------------ Llamada al modelo */

export const VERIFY_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "scene_check",
    strict: true,
    schema: {
      type: "object",
      properties: {
        requirements: {
          type: "array",
          items: {
            type: "object",
            properties: {
              source: { type: "string", enum: ["request", "previous_photo"] },
              category: { type: "string", enum: ["place", "time_of_day", "lighting", "clothing", "colour", "activity", "people", "object", "framing", "other"] },
              request_quote: { type: "string" },
              requirement: { type: "string" },
              status: { type: "string", enum: ["kept", "missing", "contradicted"] },
              scene_quote: { type: "string" },
            },
            required: ["source", "category", "request_quote", "requirement", "status", "scene_quote"],
            additionalProperties: false,
          },
        },
      },
      required: ["requirements"],
      additionalProperties: false,
    },
  },
};

const VERIFY_SYSTEM = `You check whether a photo scene description respects what the user explicitly asked for. The user writes in Spanish (sometimes English); the scene is in English.
List EVERY explicit requirement of the user's request: place and surroundings, time of day and lighting, clothing and colours, activity or action, additional people and their number, objects, framing or angle if asked, and any other explicit detail. Every descriptive word of the request must belong to one requirement. Do not list greetings, pet names or the words used to ask for the photo. Never add requirements the user did not state.
For each requirement:
- request_quote: the user's exact words for it, copied character by character from the REQUEST (for continuity items, copied from the PREVIOUS PHOTO SCENE, with source "previous_photo").
- requirement: a short English paraphrase.
- status: "kept" if the scene expresses the same meaning (synonyms and translations count: "turquesa" = "turquoise"/"teal", "salón" can be a living room, lounge, hall or ballroom, "atardecer" = "sunset"/"dusk"); "contradicted" if the scene states something incompatible (another place, another colour, another time of day, another number of people, another action); "missing" if the scene does not state it.
- scene_quote: the exact words of the SCENE, copied character by character, that show it is kept or that contradict it; empty string if missing.
Pose, expression, camera angle, framing and secondary details are free to vary unless the user explicitly asked for them.
If there is a PREVIOUS PHOTO SCENE, the user asked for continuity: its place, time of day, clothing, activity and people are also requirements (source "previous_photo") unless the request explicitly changes them; explicit changes in the request replace them.
Respond only with JSON.`;

export type RawRequirement = { source?: string; category?: string; request_quote?: string; requirement?: string; status?: string; scene_quote?: string };
/** Llamada al modelo (la pone el servidor: `verifySceneWithModel` en media-intent). Suma el uso de tokens en `usage`. */
export type VerifierFn = (input: { request: string; previousScene?: string; scene: string }, usage: { in: number; out: number }) => Promise<RawRequirement[]>;

/** Mensajes de la llamada al verificador. */
export function verifierMessages(input: { request: string; previousScene?: string; scene: string }) {
  return [
    { role: "system" as const, content: VERIFY_SYSTEM },
    { role: "user" as const, content: `REQUEST: ${input.request}${input.previousScene ? `\n\nPREVIOUS PHOTO SCENE: ${input.previousScene}` : ""}\n\nSCENE: ${input.scene}` },
  ];
}

/** Respuesta del modelo → requisitos (lanza si no es válida). */
export function parseVerifierResponse(raw: string): RawRequirement[] {
  const json = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as { requirements?: RawRequirement[] };
  if (!Array.isArray(json.requirements)) throw new Error("invalid verifier response");
  return json.requirements;
}

/* ------------------------------------------------------------------------------------------ Comprobación */

/**
 * Comprueba una escena. Sin `verifier` (no quedan llamadas): solo reglas. Nunca lanza: si el verificador
 * falla, decide con las reglas y lo indica (`source: "rules"`, `verifierError`).
 */
export async function checkScene(opts: { request: string; previousScene?: string; scene: string; verifier?: VerifierFn; model: string }): Promise<SceneCheck> {
  const started = Date.now();
  const continuation = !!opts.previousScene && isFollowUp(opts.request);
  const previousScene = continuation ? opts.previousScene : undefined;
  const rulesRequired = requiredElements(opts.request, previousScene);
  const rules = checkSceneFidelity(opts.scene, rulesRequired);
  const tokens = { in: 0, out: 0 };
  const base = { rules, rulesRequired, tokens, invented: 0 };
  const words = contentWords(opts.request);

  // Nada explícito que verificar (petición vacía o sin palabras descriptivas, y sin continuidad): sin llamada.
  if (!words.length && !previousScene) return { ...base, verdict: "faithful", source: "none", requirements: [], uncovered: [], ms: 0, usd: 0 };

  let verifierError: string | undefined;
  if (opts.verifier) {
    try {
      const raw = await opts.verifier({ request: opts.request, previousScene, scene: opts.scene }, tokens);
      let invented = 0;
      const requirements: CheckedRequirement[] = [];
      for (const r of raw) {
        const source = r.source === "previous_photo" ? "previous_photo" : "request";
        const origin = source === "previous_photo" ? previousScene ?? "" : opts.request;
        const requestQuote = String(r.request_quote ?? "");
        if (!containsQuote(origin, requestQuote)) { invented++; continue; }
        const sceneQuote = String(r.scene_quote ?? "");
        const claimed = r.status === "kept" || r.status === "contradicted" ? r.status : "missing";
        // Evidencia inexistente: ni «conservado» ni «contradicho» se aceptan sin la cita real de la escena.
        const status = claimed !== "missing" && !containsQuote(opts.scene, sceneQuote) ? "unverified" : claimed;
        requirements.push({ source, category: String(r.category ?? "other"), requestQuote, requirement: String(r.requirement ?? ""), status, sceneQuote });
      }
      const uncovered = uncoveredWords(opts.request, requirements.filter((r) => r.source === "request").map((r) => r.requestQuote));
      const verdict: SceneVerdict = requirements.some((r) => r.status === "missing" || r.status === "contradicted")
        ? "unfaithful"
        : requirements.some((r) => r.status === "unverified") || uncovered.length
          ? "unverifiable"
          : "faithful";
      return { ...base, verdict, source: "verifier", requirements, invented, uncovered, ms: Date.now() - started, usd: tokensCost(opts.model, tokens) };
    } catch (e) {
      verifierError = e instanceof Error ? e.message.slice(0, 120) : "error";
    }
  }

  // Sin verificador: reglas fijas. Solo confirman si reconocen TODO lo descriptivo de la petición; lo que no reconocen
  // deja la escena como no verificable (no se da por buena).
  const uncovered = uncoveredWords(opts.request, rulesRequired.map((e) => e.requestText ?? ""));
  const verdict: SceneVerdict = !rules.ok ? "unfaithful" : uncovered.length ? "unverifiable" : "faithful";
  return { ...base, verdict, source: "rules", requirements: [], uncovered, verifierError, ms: Date.now() - started, usd: tokensCost(opts.model, tokens) };
}

/** Texto para la recomposición: qué requisitos faltan, cuáles se contradicen y qué falta por expresar. */
export function checkFeedback(c: SceneCheck): string {
  if (c.source === "verifier") {
    const parts = [
      ...c.requirements.filter((r) => r.status === "missing").map((r) => `missing: ${r.requirement} (user: "${r.requestQuote}")`),
      ...c.requirements.filter((r) => r.status === "contradicted").map((r) => `"${r.sceneQuote}" contradicts: ${r.requirement} (user: "${r.requestQuote}")`),
      ...c.requirements.filter((r) => r.status === "unverified").map((r) => `state clearly: ${r.requirement} (user: "${r.requestQuote}")`),
      ...(c.uncovered.length ? [`state clearly every detail the user gave, including: ${c.uncovered.join(", ")}`] : []),
    ];
    return parts.join("; ");
  }
  const parts = [
    ...c.rules.missing.map((e) => `it must be ${e.label}`),
    ...c.rules.conflicts.map((x) => `"${x.found}" contradicts the request (${x.element.label})`),
    ...(c.uncovered.length ? [`state clearly every detail the user gave, including: ${c.uncovered.join(", ")}`] : []),
  ];
  return parts.join("; ");
}

/**
 * ¿Se puede corregir la escena sin modelo y sin cambiar el significado? Solo si TODO lo que falla lo conocen las reglas
 * fijas (tienen su traducción exacta): si falla algo que solo entiende el verificador, no se inventa una corrección.
 */
export function deterministicFixAllowed(c: SceneCheck): boolean {
  const ruleWords = new Set(c.rulesRequired.flatMap((e) => normalizeText(e.requestText ?? "").trim().split(" ")).filter(Boolean));
  if (c.uncovered.some((w) => !ruleWords.has(w))) return false;
  const failing = c.requirements.filter((r) => r.status !== "kept");
  return failing.every((r) => r.source === "request" && contentWords(r.requestQuote).every((w) => ruleWords.has(w)));
}
