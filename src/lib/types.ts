export type Character = {
  id: string;
  name: string;
  appearance: string;
  portraitUrl: string | null;
  /** Semilla del retrato: se reutiliza en fotos/vídeos para mantener el mismo rostro. */
  portraitSeed: number | null;
  createdAt: string;
};

export type MessageRole = "user" | "assistant";
export type MessageKind = "text" | "image" | "video";

export type ChatMessage = {
  id: string;
  role: MessageRole;
  kind: MessageKind;
  content: string;
  mediaUrl?: string;
  createdAt: string;
};

export type ModerationResult =
  | { allowed: true }
  | { allowed: false; reason: string; category: ModerationCategory };

export type ModerationCategory =
  | "minors"
  | "non_consent"
  | "real_person"
  | "illegal";
