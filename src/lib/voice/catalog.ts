/**
 * Catálogo de voces de Kascai, independiente del proveedor de audio.
 *
 * Cada perfil describe cómo suena la voz y su identificador en cada proveedor de audio. La pareja guarda SOLO el perfil
 * (`voice_id`): el proveedor activo decide con qué voz real suena. Cambiar de proveedor no toca ningún dato.
 *
 * Proveedor activo: `NEXT_PUBLIC_VOICE_TTS_PROVIDER` (`gemini` | `xai`, ambos a través de Venice, o `elevenlabs`,
 * directo a la API de ElevenLabs). Sin definir, o con otro valor, se usa Gemini. La variable es pública (no es secreta) porque el selector de voces del navegador necesita
 * saber qué muestras reproducir; el servidor lee la misma, así que ambos siempre coinciden. Rollback: docs/VOICE_PROVIDER.md.
 */
export type TtsProvider = "gemini" | "xai" | "elevenlabs";
export const parseTtsProvider = (raw: string | undefined): TtsProvider => {
  const v = raw?.trim().toLowerCase();
  return v === "xai" || v === "elevenlabs" ? v : "gemini";
};
/** Proveedores cuyas notas admiten etiquetas de expresión (solo viajan al audio: ./speech-tags.ts). */
export const supportsSpeechTags = (provider: TtsProvider) => provider !== "gemini";
export const ttsProvider: TtsProvider = parseTtsProvider(process.env.NEXT_PUBLIC_VOICE_TTS_PROVIDER);
export type VoiceGender = "female" | "male";
export type VoiceTone = "warm" | "calm" | "bright" | "deep";

/**
 * Identidad de la pareja: la elige SIEMPRE el usuario (al crearla o al editarla). Nunca se deduce del nombre, la
 * descripción ni el retrato. En la interfaz se llama «Identidad» (nunca «Género»).
 */
export type PartnerIdentity = "woman" | "man" | "nonbinary";
export const IDENTITIES: { id: PartnerIdentity; label: string }[] = [
  { id: "woman", label: "Mujer" },
  { id: "man", label: "Hombre" },
  { id: "nonbinary", label: "No binario" },
];
export const isIdentity = (v: unknown): v is PartnerIdentity => v === "woman" || v === "man" || v === "nonbinary";
export const identityLabel = (v: PartnerIdentity | null | undefined) => IDENTITIES.find((i) => i.id === v)?.label ?? null;

export type VoiceProfile = {
  id: string;
  label: string;
  /** Grupo de voces en el que se ofrece (cuatro por identidad). */
  identity: PartnerIdentity;
  tone: VoiceTone;
  description: string;
  /** Identificador de la voz en cada proveedor de audio. */
  providers: { gemini: string; xai: string; elevenlabs: string };
};

/**
 * Voces de xAI TTS v1 (tts-xai-v1) aprobadas por el titular tras la prueba de 2026-12-23 (8 voces × 12 textos, 120/120
 * aceptados). `language` es exactamente el ajuste validado: es-ES en seis voces; Eve y Helios sin ajuste (así se
 * escucharon y aprobaron). `label` y `description`: adjetivo aprobado por el titular (2026-12-24), elegido por cómo
 * suena cada voz (tono, variación, brillo y ritmo medidos en 96 audios). Nunca se muestra acento ni nacionalidad.
 */
export const XAI_VOICES: Record<string, { language?: string; label: string; description: string }> = {
  carina: { language: "es-ES", label: "Dulce", description: "Suave, aguda y luminosa." },
  iris: { language: "es-ES", label: "Alegre", description: "Viva y de ritmo ágil." },
  luna: { language: "es-ES", label: "Cálida", description: "Cercana y acogedora." },
  eve: { label: "Sensual", description: "Grave, pausada y envolvente." },
  zenith: { language: "es-ES", label: "Vivaz", description: "Ágil y con energía." },
  altair: { language: "es-ES", label: "Sereno", description: "Tranquilo y pausado." },
  rigel: { language: "es-ES", label: "Cercano", description: "Expresivo y amable." },
  helios: { label: "Profundo", description: "Muy grave y seguro." },
};

/**
 * Voces de ElevenLabs v4 (biblioteca de voces, verificadas por ElevenLabs para v4 en español) aprobadas por el titular
 * el 2026-12-24 tras escuchar sus muestras. `label`: la única descripción que se muestra (sin acento, país ni
 * proveedor); `description` vacía a propósito. `latin`: acento latinoamericano. La voz inicial que Kascai asigna sola
 * (por el tono de la descripción) nunca es una de estas: solo suenan si el usuario las elige.
 */
export const ELEVENLABS_VOICES: Record<string, { label: string; latin?: true }> = {
  KDG2CWzkFgcZz4Vqbu8m: { label: "Dulce" }, // Belén - Kind and soft
  "1eHrpOW5l98cxiSRjbzJ": { label: "Alegre" }, // Raquel - Young, Bright and Cheerful
  Ir1QNHvhaJXbAGhT50w3: { label: "Sensual" }, // Sara Martin - Light, Intimate and Tender
  "9EU0h6CVtEDS6vriwwq5": { label: "Latina", latin: true }, // Veronica - Warm, Soft and Inviting
  W5JElH3dK1UYYAiHH7uh: { label: "Cercano" }, // Martin Osborne - Intimate and Warm
  "1MxuWc12WPRxDkgfT3kj": { label: "Sereno" }, // Efrayn - Breathy, Serene and Expressive
  o0SveC0zgHFuCsEO3vHR: { label: "Profundo" }, // Gabo - Deep, Evocative and Resonant
  htFfPSZGJwjBv1CL0aMD: { label: "Latino", latin: true }, // Antonio - Confident, Gentle and Clear
};
/** Orden del selector con ElevenLabs: las tres voces de España y después la latinoamericana. */
const ELEVENLABS_ORDER = ["Dulce", "Alegre", "Sensual", "Latina", "Cercano", "Sereno", "Profundo", "Latino"];

/**
 * Voces de cada perfil. Gemini TTS (tts-gemini-3-8-flash; las mismas 30 voces que el retirado tts-gemini-3-1-flash) para cada
 * perfil, según las descripciones de Google.
 * La tabla es fija: la pareja guarda su perfil (`voiceId`) y siempre suena con la misma voz.
 * No cambies una entrada de Gemini existente (es la vuelta atrás); añade perfiles nuevos si hace falta.
 * xAI: reparto por tono aprobado por el titular (2026-12-24), cuatro voces por identidad; «No binario» usa la voz
 * xAI de su perfil gemelo, igual que hace con Gemini, y conserva sus propias etiquetas.
 * `label` y `description` de cada entrada son los de Gemini; con xAI, Mujer y Hombre muestran los de su voz
 * (`XAI_VOICES`). Los identificadores (`id`) nunca cambian: son lo que guarda cada pareja.
 * «No binario» ofrece cuatro timbres que reutilizan voces ya integradas (sin identificadores nuevos del proveedor) y
 * se presentan por su timbre, sin etiqueta masculina ni femenina.
 * ElevenLabs (2026-12-24): continuidad con las etiquetas de xAI donde coinciden (Alegre, Sensual, Cercano, Sereno,
 * Profundo); Dulce va al perfil por defecto (`f-calida`) y las voces latinoamericanas a `f-serena` y `m-alegre`, para que
 * el perfil por defecto y la voz inicial automática sigan siendo de España. «No binario» reutiliza voces del catálogo.
 */
const PROFILES: VoiceProfile[] = [
  { id: "f-calida", label: "Cálida", identity: "woman", tone: "warm", description: "Cercana y acogedora.", providers: { gemini: "Sulafat", xai: "luna", elevenlabs: "KDG2CWzkFgcZz4Vqbu8m" } },
  { id: "f-serena", label: "Serena", identity: "woman", tone: "calm", description: "Suave y de ritmo pausado.", providers: { gemini: "Vindemiatrix", xai: "carina", elevenlabs: "9EU0h6CVtEDS6vriwwq5" } },
  { id: "f-alegre", label: "Alegre", identity: "woman", tone: "bright", description: "Luminosa y con energía.", providers: { gemini: "Autonoe", xai: "iris", elevenlabs: "1eHrpOW5l98cxiSRjbzJ" } },
  { id: "f-profunda", label: "Profunda", identity: "woman", tone: "deep", description: "Grave, segura y envolvente.", providers: { gemini: "Gacrux", xai: "eve", elevenlabs: "Ir1QNHvhaJXbAGhT50w3" } },
  { id: "m-calido", label: "Cálido", identity: "man", tone: "warm", description: "Cercano y acogedor.", providers: { gemini: "Achird", xai: "rigel", elevenlabs: "W5JElH3dK1UYYAiHH7uh" } },
  { id: "m-sereno", label: "Sereno", identity: "man", tone: "calm", description: "Tranquilo y pausado.", providers: { gemini: "Algieba", xai: "altair", elevenlabs: "1MxuWc12WPRxDkgfT3kj" } },
  { id: "m-alegre", label: "Alegre", identity: "man", tone: "bright", description: "Desenfadado y con energía.", providers: { gemini: "Puck", xai: "zenith", elevenlabs: "htFfPSZGJwjBv1CL0aMD" } },
  { id: "m-grave", label: "Grave", identity: "man", tone: "deep", description: "Profundo y seguro.", providers: { gemini: "Charon", xai: "helios", elevenlabs: "o0SveC0zgHFuCsEO3vHR" } },
  { id: "nb-claro", label: "Claro", identity: "nonbinary", tone: "bright", description: "Timbre luminoso y ágil.", providers: { gemini: "Autonoe", xai: "iris", elevenlabs: "1eHrpOW5l98cxiSRjbzJ" } },
  { id: "nb-suave", label: "Suave", identity: "nonbinary", tone: "calm", description: "Timbre suave y pausado.", providers: { gemini: "Vindemiatrix", xai: "carina", elevenlabs: "KDG2CWzkFgcZz4Vqbu8m" } },
  { id: "nb-cercano", label: "Cercano", identity: "nonbinary", tone: "warm", description: "Timbre amable y próximo.", providers: { gemini: "Achird", xai: "rigel", elevenlabs: "W5JElH3dK1UYYAiHH7uh" } },
  { id: "nb-sereno", label: "Sereno", identity: "nonbinary", tone: "deep", description: "Timbre tranquilo y templado.", providers: { gemini: "Algieba", xai: "altair", elevenlabs: "1MxuWc12WPRxDkgfT3kj" } },
];

/**
 * Perfil tal como se presenta con un proveedor: con xAI, Mujer y Hombre llevan el adjetivo de su voz; con ElevenLabs,
 * solo la descripción aprobada (sin texto secundario).
 */
export function presentVoice(voice: VoiceProfile, provider: TtsProvider = ttsProvider): VoiceProfile {
  if (provider === "gemini" || voice.identity === "nonbinary") return voice;
  if (provider === "elevenlabs") return { ...voice, label: ELEVENLABS_VOICES[voice.providers.elevenlabs].label, description: "" };
  const x = XAI_VOICES[voice.providers.xai];
  return { ...voice, label: x.label, description: x.description };
}

/** ¿Es, con ElevenLabs, una voz de acento latinoamericano? (nunca se asigna sola). */
export const isLatinVoice = (voice: VoiceProfile, provider: TtsProvider = ttsProvider) =>
  provider === "elevenlabs" && voice.identity !== "nonbinary" && ELEVENLABS_VOICES[voice.providers.elevenlabs]?.latin === true;

/** Perfiles de los proveedores en el orden del selector (ElevenLabs: España primero; los demás, el del catálogo). */
export function profilesFor(provider: TtsProvider): VoiceProfile[] {
  const shown = PROFILES.map((v) => presentVoice(v, provider));
  if (provider !== "elevenlabs") return shown;
  const group = (v: VoiceProfile) => PROFILES.findIndex((p) => p.identity === v.identity);
  const rank = (v: VoiceProfile) => (v.identity === "nonbinary" ? 99 : ELEVENLABS_ORDER.indexOf(v.label));
  return shown.map((v, i) => ({ v, i })).sort((a, b) => group(a.v) - group(b.v) || rank(a.v) - rank(b.v) || a.i - b.i).map((x) => x.v);
}

/** Perfiles de voz con la presentación del proveedor activo (mismos ids, tonos y voces en cualquier proveedor). */
export const VOICES: VoiceProfile[] = profilesFor(ttsProvider);

export const DEFAULT_VOICE_ID = "f-calida";

export const voiceById = (id: string | null | undefined): VoiceProfile | undefined => VOICES.find((v) => v.id === id);

/** Las cuatro voces que se ofrecen para una identidad. */
export const voicesFor = (identity: PartnerIdentity): VoiceProfile[] => VOICES.filter((v) => v.identity === identity);

/**
 * Voz de una identidad con un tono dado (o la primera de su grupo). Es la voz que Kascai asigna sola: con ElevenLabs
 * nunca es una latinoamericana (esas solo las elige el usuario); su tono cae en la primera voz del grupo.
 */
export const voiceFor = (identity: PartnerIdentity, tone?: VoiceTone): VoiceProfile =>
  VOICES.find((v) => v.identity === identity && v.tone === tone && !isLatinVoice(v)) ?? voicesFor(identity)[0];

/** ¿Pertenece la voz al grupo de esa identidad? */
export const voiceFitsIdentity = (voiceId: string | null | undefined, identity: PartnerIdentity) => voiceById(voiceId)?.identity === identity;

/** Voz de Gemini del perfil (todas las entradas del catálogo la tienen). */
export const geminiVoice = (voice: VoiceProfile) => voice.providers.gemini;

/** Voz real del perfil en un proveedor, con el ajuste de idioma que corresponda (solo xAI). */
export function providerVoice(voice: VoiceProfile, provider: TtsProvider = ttsProvider): { voice: string; language?: string } {
  if (provider === "elevenlabs") return { voice: voice.providers.elevenlabs };
  if (provider === "xai") {
    const language = XAI_VOICES[voice.providers.xai]?.language;
    return { voice: voice.providers.xai, ...(language ? { language } : {}) };
  }
  return { voice: voice.providers.gemini };
}

/**
 * Muestra pregenerada de la voz (archivo estático, la misma frase neutra para todas). Escucharla no consume créditos ni
 * llama al proveedor. Gemini: public/voices/<voz>.mp3 (se conservan para la vuelta atrás). xAI: public/voices/xai/<voz>.mp3.
 * ElevenLabs: public/voices/elevenlabs/<voz>.mp3. Los perfiles que comparten voz comparten muestra.
 */
export const voiceSample = (voice: VoiceProfile, provider: TtsProvider = ttsProvider) =>
  provider === "elevenlabs"
    ? `/voices/elevenlabs/${voice.providers.elevenlabs}.mp3`
    : provider === "xai"
      ? `/voices/xai/${voice.providers.xai}.mp3`
      : `/voices/${geminiVoice(voice).toLowerCase()}.mp3`;
/** Frase de las muestras (la misma para todas las voces, para poder compararlas). */
export const VOICE_SAMPLE_TEXT = "Hola, me alegra mucho escucharte. Cuéntame qué tal te ha ido el día.";

export const voiceSummary = (v: VoiceProfile) => (v.description ? `${v.label} · ${v.description.replace(/\.$/, "").toLowerCase()}` : v.label);
