/**
 * Catálogo de voces de Kascai, independiente del proveedor de audio.
 *
 * Cada perfil describe cómo suena la voz y su identificador en cada proveedor de audio. La pareja guarda SOLO el perfil
 * (`voice_id`): el proveedor activo decide con qué voz real suena. Cambiar de proveedor no toca ningún dato.
 *
 * Proveedor activo: `NEXT_PUBLIC_VOICE_TTS_PROVIDER` (`gemini` | `xai`, ambos a través de Venice). Sin definir, o con
 * otro valor, se usa Gemini. La variable es pública (no es secreta) porque el selector de voces del navegador necesita
 * saber qué muestras reproducir; el servidor lee la misma, así que ambos siempre coinciden. Rollback: docs/VOICE_PROVIDER.md.
 */
export type TtsProvider = "gemini" | "xai";
export const parseTtsProvider = (raw: string | undefined): TtsProvider => (raw?.trim().toLowerCase() === "xai" ? "xai" : "gemini");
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
  providers: { gemini: string; xai: string };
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
 */
const PROFILES: VoiceProfile[] = [
  { id: "f-calida", label: "Cálida", identity: "woman", tone: "warm", description: "Cercana y acogedora.", providers: { gemini: "Sulafat", xai: "luna" } },
  { id: "f-serena", label: "Serena", identity: "woman", tone: "calm", description: "Suave y de ritmo pausado.", providers: { gemini: "Vindemiatrix", xai: "carina" } },
  { id: "f-alegre", label: "Alegre", identity: "woman", tone: "bright", description: "Luminosa y con energía.", providers: { gemini: "Autonoe", xai: "iris" } },
  { id: "f-profunda", label: "Profunda", identity: "woman", tone: "deep", description: "Grave, segura y envolvente.", providers: { gemini: "Gacrux", xai: "eve" } },
  { id: "m-calido", label: "Cálido", identity: "man", tone: "warm", description: "Cercano y acogedor.", providers: { gemini: "Achird", xai: "rigel" } },
  { id: "m-sereno", label: "Sereno", identity: "man", tone: "calm", description: "Tranquilo y pausado.", providers: { gemini: "Algieba", xai: "altair" } },
  { id: "m-alegre", label: "Alegre", identity: "man", tone: "bright", description: "Desenfadado y con energía.", providers: { gemini: "Puck", xai: "zenith" } },
  { id: "m-grave", label: "Grave", identity: "man", tone: "deep", description: "Profundo y seguro.", providers: { gemini: "Charon", xai: "helios" } },
  { id: "nb-claro", label: "Claro", identity: "nonbinary", tone: "bright", description: "Timbre luminoso y ágil.", providers: { gemini: "Autonoe", xai: "iris" } },
  { id: "nb-suave", label: "Suave", identity: "nonbinary", tone: "calm", description: "Timbre suave y pausado.", providers: { gemini: "Vindemiatrix", xai: "carina" } },
  { id: "nb-cercano", label: "Cercano", identity: "nonbinary", tone: "warm", description: "Timbre amable y próximo.", providers: { gemini: "Achird", xai: "rigel" } },
  { id: "nb-sereno", label: "Sereno", identity: "nonbinary", tone: "deep", description: "Timbre tranquilo y templado.", providers: { gemini: "Algieba", xai: "altair" } },
];

/** Perfil tal como se presenta con un proveedor: con xAI, Mujer y Hombre llevan el adjetivo de su voz. */
export function presentVoice(voice: VoiceProfile, provider: TtsProvider = ttsProvider): VoiceProfile {
  if (provider !== "xai" || voice.identity === "nonbinary") return voice;
  const x = XAI_VOICES[voice.providers.xai];
  return { ...voice, label: x.label, description: x.description };
}

/** Perfiles de voz con la presentación del proveedor activo (mismos ids, tonos y voces en cualquier proveedor). */
export const VOICES: VoiceProfile[] = PROFILES.map((v) => presentVoice(v));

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
export const geminiVoice = (voice: VoiceProfile) => voice.providers.gemini;

/** Voz real del perfil en un proveedor, con el ajuste de idioma que corresponda (solo xAI). */
export function providerVoice(voice: VoiceProfile, provider: TtsProvider = ttsProvider): { voice: string; language?: string } {
  if (provider === "xai") {
    const language = XAI_VOICES[voice.providers.xai]?.language;
    return { voice: voice.providers.xai, ...(language ? { language } : {}) };
  }
  return { voice: voice.providers.gemini };
}

/**
 * Muestra pregenerada de la voz (archivo estático, la misma frase neutra para todas). Escucharla no consume créditos ni
 * llama al proveedor. Gemini: public/voices/<voz>.mp3 (se conservan para la vuelta atrás). xAI: public/voices/xai/<voz>.mp3.
 * Los perfiles que comparten voz comparten muestra.
 */
export const voiceSample = (voice: VoiceProfile, provider: TtsProvider = ttsProvider) =>
  provider === "xai" ? `/voices/xai/${voice.providers.xai}.mp3` : `/voices/${geminiVoice(voice).toLowerCase()}.mp3`;
/** Frase de las muestras (la misma para todas las voces, para poder compararlas). */
export const VOICE_SAMPLE_TEXT = "Hola, me alegra mucho escucharte. Cuéntame qué tal te ha ido el día.";

export const voiceSummary = (v: VoiceProfile) => `${v.label} · ${v.description.replace(/\.$/, "").toLowerCase()}`;
