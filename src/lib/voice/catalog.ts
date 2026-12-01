/**
 * Catálogo de voces de Kascai, independiente del proveedor de audio.
 *
 * Cada perfil describe cómo suena la voz; `providers` se rellenará al elegir
 * proveedor (comparativa Kokoro / Gemini pendiente de prueba). Mientras esté vacío,
 * la voz queda asignada y guardada, pero no se puede escuchar todavía.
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

export const VOICES: VoiceProfile[] = [
  { id: "f-calida", label: "Cálida", gender: "female", tone: "warm", description: "Cercana y acogedora.", providers: {} },
  { id: "f-serena", label: "Serena", gender: "female", tone: "calm", description: "Suave y de ritmo pausado.", providers: {} },
  { id: "f-alegre", label: "Alegre", gender: "female", tone: "bright", description: "Luminosa y con energía.", providers: {} },
  { id: "f-profunda", label: "Profunda", gender: "female", tone: "deep", description: "Grave, segura y envolvente.", providers: {} },
  { id: "m-calido", label: "Cálido", gender: "male", tone: "warm", description: "Cercano y acogedor.", providers: {} },
  { id: "m-sereno", label: "Sereno", gender: "male", tone: "calm", description: "Tranquilo y pausado.", providers: {} },
  { id: "m-alegre", label: "Alegre", gender: "male", tone: "bright", description: "Desenfadado y con energía.", providers: {} },
  { id: "m-grave", label: "Grave", gender: "male", tone: "deep", description: "Profundo y seguro.", providers: {} },
];

export const DEFAULT_VOICE_ID = "f-calida";

export const voiceById = (id: string | null | undefined): VoiceProfile | undefined => VOICES.find((v) => v.id === id);

export const voiceFor = (gender: VoiceGender, tone: VoiceTone): VoiceProfile =>
  VOICES.find((v) => v.gender === gender && v.tone === tone) ?? VOICES.find((v) => v.gender === gender) ?? VOICES[0];

/** Una voz se puede escuchar cuando tiene identificador en el proveedor activo. */
export const isVoicePlayable = (voice: VoiceProfile, provider: string | null) => Boolean(provider && voice.providers[provider]);

export const voiceSummary = (v: VoiceProfile) => `${v.label} · ${v.gender === "female" ? "femenina" : "masculina"}`;
