export type Character = {
  id: string;
  name: string;
  appearance: string;
  /** Edad elegida al crearla (18-80). Contexto permanente en chat, fotos y vídeos. */
  age?: number;
  /** Imagen principal. Modo Supabase: `/api/media/...`; modo local: data URL. */
  portraitUrl: string;
  /** Modo local: firma del servidor que prueba que el retrato lo generó Venice. */
  portraitToken?: string;
  /** Voz de la pareja (id del catálogo de src/lib/voice/catalog.ts). */
  voiceId?: string;
  /** Identidad elegida por el usuario (Mujer, Hombre, No binario). Sin indicar en parejas anteriores a 0024. */
  identity?: "woman" | "man" | "nonbinary";
  createdAt: string;
};

export type MessageRole = "user" | "assistant";
/** "audio": nota de voz del usuario (mediaUrl = grabación, content = transcripción). */
export type MessageKind = "text" | "image" | "video" | "audio";
/** «locked»: tarjeta de foto o vídeo pendiente de desbloquear (0030); no tiene contenido generado. */
export type MessageStatus = "ready" | "pending" | "failed" | "locked";
/** Contenido ofrecido en una tarjeta (0030): foto, vídeo de 5 s o la nota de voz de un mensaje ya escrito. */
export type OfferKind = "photo" | "video_5s" | "audio";
export type ContentOffer = { id: string; kind: OfferKind; status: "open" | "processing" | "delivered" };

export type ChatMessage = {
  id: string;
  role: MessageRole;
  kind: MessageKind;
  content: string;
  mediaUrl?: string;
  /**
   * Modo local: firma del servidor que prueba que esta foto de la pareja la generó la app. Sin ella,
   * la foto no puede usarse como primer fotograma de un vídeo.
   */
  mediaToken?: string;
  /** Contenido protegido (Supabase): id del elemento y si está bloqueado (vista previa difuminada). */
  mediaItemId?: string;
  locked?: boolean;
  /**
   * Respuestas de la pareja convertidas en voz a petición del usuario. El texto se conserva en
   * `content`; el audio se genera una sola vez y se reutiliza.
   */
  audioUrl?: string;
  /** Solo vídeos: "pending" mientras Venice lo genera. */
  status?: MessageStatus;
  /** Solo vídeos pendientes: token firmado del trabajo en Venice. */
  job?: string;
  /** Fotos/vídeos: escena realmente generada (para peticiones encadenadas como «ahora de perfil»). */
  scene?: string;
  /**
   * Avisos de la app cuando una foto, un vídeo o una nota de voz no se pudo generar: fase en la que falló, referencia y,
   * en la voz, el código del fallo (p. ej. `content_policy`, `timeout`) y, si el proveedor rechaza el texto, su motivo en
   * vocabulario cerrado (`reason`, p. ej. `content_blocked+unspecified_policy`), para diagnosticarlo sin los registros en directo.
   */
  notice?: { stage: MediaStage; ref: string; layer?: SafetySystem; code?: string; reason?: string };
  /** Tarjeta pendiente asociada (0030): se desbloquea con una pulsación; el servidor decide plan o créditos. */
  offer?: ContentOffer;
  createdAt: string;
};

export type CompanionState = {
  character: Character;
  messages: ChatMessage[];
  memory: string[];
  /** Solo modo local: último mensaje ya incorporado a la memoria (con Supabase lo guarda la base, 0023). */
  memoryCursor?: string | null;
};

export type StorageMode = "supabase" | "local";

/** Fases del flujo de generación de fotos/vídeos, para saber exactamente dónde falla. */
export type MediaStage =
  | "context"
  | "detection"
  | "composition"
  | "moderation"
  | "generation"
  | "provider_filter"
  | "age_check"
  | "identity_check"
  | "storage";

export type ModerationResult =
  | { allowed: true }
  | { allowed: false; reason: string; category: ModerationCategory; layer?: SafetySystem; rule?: string };

/** Sistema que ha tomado una decisión de seguridad (para los registros y los avisos). */
export type SafetySystem = "local_rules" | "ai_text" | "vision_age" | "provider" | "tts";

export type ModerationCategory = "minors" | "non_consent" | "real_person" | "illegal";
