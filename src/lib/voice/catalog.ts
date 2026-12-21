/**
 * Catálogo de voces de Kascai, independiente del proveedor de audio.
 *
 * Cada perfil describe cómo suena la voz y su identificador en cada proveedor de audio.
 * Proveedor elegido: Gemini TTS a través de Venice (`providers.gemini`).
 */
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
  providers: Partial<Record<string, string>>;
};

/**
 * Voces de Gemini TTS (tts-gemini-3-8-flash; las mismas 30 voces que el retirado tts-gemini-3-1-flash) para cada
 * perfil, según las descripciones de Google.
 * La tabla es fija: la pareja guarda su perfil (`voiceId`) y siempre suena con la misma voz.
 * No cambies una entrada existente; añade perfiles nuevos si hace falta.
 * «No binario» ofrece cuatro timbres que reutilizan voces ya integradas (sin identificadores nuevos del proveedor) y
 * se presentan por su timbre, sin etiqueta masculina ni femenina.
 */
export const VOICES: VoiceProfile[] = [
  { id: "f-calida", label: "Cálida", identity: "woman", tone: "warm", description: "Cercana y acogedora.", providers: { gemini: "Sulafat" } },
  { id: "f-serena", label: "Serena", identity: "woman", tone: "calm", description: "Suave y de ritmo pausado.", providers: { gemini: "Vindemiatrix" } },
  { id: "f-alegre", label: "Alegre", identity: "woman", tone: "bright", description: "Luminosa y con energía.", providers: { gemini: "Autonoe" } },
  { id: "f-profunda", label: "Profunda", identity: "woman", tone: "deep", description: "Grave, segura y envolvente.", providers: { gemini: "Gacrux" } },
  { id: "m-calido", label: "Cálido", identity: "man", tone: "warm", description: "Cercano y acogedor.", providers: { gemini: "Achird" } },
  { id: "m-sereno", label: "Sereno", identity: "man", tone: "calm", description: "Tranquilo y pausado.", providers: { gemini: "Algieba" } },
  { id: "m-alegre", label: "Alegre", identity: "man", tone: "bright", description: "Desenfadado y con energía.", providers: { gemini: "Puck" } },
  { id: "m-grave", label: "Grave", identity: "man", tone: "deep", description: "Profundo y seguro.", providers: { gemini: "Charon" } },
  { id: "nb-claro", label: "Claro", identity: "nonbinary", tone: "bright", description: "Timbre luminoso y ágil.", providers: { gemini: "Autonoe" } },
  { id: "nb-suave", label: "Suave", identity: "nonbinary", tone: "calm", description: "Timbre suave y pausado.", providers: { gemini: "Vindemiatrix" } },
  { id: "nb-cercano", label: "Cercano", identity: "nonbinary", tone: "warm", description: "Timbre amable y próximo.", providers: { gemini: "Achird" } },
  { id: "nb-sereno", label: "Sereno", identity: "nonbinary", tone: "deep", description: "Timbre tranquilo y templado.", providers: { gemini: "Algieba" } },
];

export const DEFAULT_VOICE_ID = "f-calida";

export const voiceById = (id: string | null | undefined): VoiceProfile | undefined => VOICES.find((v) => v.id === id);

/** Las cuatro voces que se ofrecen para una identidad. */
export const voicesFor = (identity: PartnerIdentity): VoiceProfile[] => VOICES.filter((v) => v.identity === identity);

/** Voz de una identidad con un tono dado (o la primera de su grupo). */
export const voiceFor = (identity: PartnerIdentity, tone?: VoiceTone): VoiceProfile =>
  VOICES.find((v) => v.identity === identity && v.tone === tone) ?? voicesFor(identity)[0];

/** ¿Pertenece la voz al grupo de esa identidad? */
export const voiceFitsIdentity = (voiceId: string | null | undefined, identity: PartnerIdentity) => voiceById(voiceId)?.identity === identity;

/** Voz de Gemini del perfil (todas las entradas del catálogo la tienen). */
export const geminiVoice = (voice: VoiceProfile) => voice.providers.gemini ?? VOICES[0].providers.gemini!;

/**
 * Muestra pregenerada de la voz (archivo estático en public/voices/, la misma frase neutra para todas). Escucharla no
 * consume créditos ni llama al proveedor. Los perfiles que comparten voz de Gemini comparten muestra.
 */
export const voiceSample = (voice: VoiceProfile) => `/voices/${geminiVoice(voice).toLowerCase()}.mp3`;
/** Frase de las muestras (la misma para todas las voces, para poder compararlas). */
export const VOICE_SAMPLE_TEXT = "Hola, me alegra mucho escucharte. Cuéntame qué tal te ha ido el día.";

export const voiceSummary = (v: VoiceProfile) => `${v.label} · ${v.description.replace(/\.$/, "").toLowerCase()}`;
