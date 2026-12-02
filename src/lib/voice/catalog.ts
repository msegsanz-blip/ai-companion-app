/**
 * Catálogo de voces de Kascai, independiente del proveedor de audio.
 *
 * Cada perfil describe cómo suena la voz y su identificador en cada proveedor de audio.
 * Proveedor elegido: Gemini TTS a través de Venice (`providers.gemini`).
 */
export type VoiceGender = "female" | "male";
export type VoiceTone = "warm" | "calm" | "bright" | "deep";

export type VoiceProfile = {
  id: string;
  label: string;
  gender: VoiceGender;
  tone: VoiceTone;
  description: string;
  /** Identificador de la voz en cada proveedor (p. ej. { kokoro: "..." }). Pendiente. */
  providers: Partial<Record<string, string>>;
};

/**
 * Voces de Gemini TTS (tts-gemini-3-1-flash) para cada perfil, según las descripciones de Google.
 * La tabla es fija: la pareja guarda su perfil (`voiceId`) y siempre suena con la misma voz.
 * No cambies una entrada existente; añade perfiles nuevos si hace falta.
 */
export const VOICES: VoiceProfile[] = [
  { id: "f-calida", label: "Cálida", gender: "female", tone: "warm", description: "Cercana y acogedora.", providers: { gemini: "Sulafat" } },
  { id: "f-serena", label: "Serena", gender: "female", tone: "calm", description: "Suave y de ritmo pausado.", providers: { gemini: "Vindemiatrix" } },
  { id: "f-alegre", label: "Alegre", gender: "female", tone: "bright", description: "Luminosa y con energía.", providers: { gemini: "Autonoe" } },
  { id: "f-profunda", label: "Profunda", gender: "female", tone: "deep", description: "Grave, segura y envolvente.", providers: { gemini: "Gacrux" } },
  { id: "m-calido", label: "Cálido", gender: "male", tone: "warm", description: "Cercano y acogedor.", providers: { gemini: "Achird" } },
  { id: "m-sereno", label: "Sereno", gender: "male", tone: "calm", description: "Tranquilo y pausado.", providers: { gemini: "Algieba" } },
  { id: "m-alegre", label: "Alegre", gender: "male", tone: "bright", description: "Desenfadado y con energía.", providers: { gemini: "Puck" } },
  { id: "m-grave", label: "Grave", gender: "male", tone: "deep", description: "Profundo y seguro.", providers: { gemini: "Charon" } },
];

export const DEFAULT_VOICE_ID = "f-calida";

export const voiceById = (id: string | null | undefined): VoiceProfile | undefined => VOICES.find((v) => v.id === id);

export const voiceFor = (gender: VoiceGender, tone: VoiceTone): VoiceProfile =>
  VOICES.find((v) => v.gender === gender && v.tone === tone) ?? VOICES.find((v) => v.gender === gender) ?? VOICES[0];

/** Voz de Gemini del perfil (todas las entradas del catálogo la tienen). */
export const geminiVoice = (voice: VoiceProfile) => voice.providers.gemini ?? VOICES[0].providers.gemini!;

export const voiceSummary = (v: VoiceProfile) => `${v.label} · ${v.gender === "female" ? "femenina" : "masculina"}`;
