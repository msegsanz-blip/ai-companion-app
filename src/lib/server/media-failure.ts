import "server-only";
import { NextResponse } from "next/server";
import { VeniceError } from "@/lib/venice/config";
import { StoreError, insertMessages } from "@/lib/server/store";
import { suggestAlternative, type MediaKind } from "@/lib/media-intent";
import type { ChatContext } from "@/lib/server/context";
import type { ChatMessage, MediaStage, ModerationCategory } from "@/lib/types";

/** Error con la fase exacta del flujo en la que se produjo. */
export class MediaStageError extends Error {
  constructor(
    public stage: MediaStage,
    message: string,
    public status = 422,
    public category?: ModerationCategory,
  ) {
    super(message);
  }
}

export const STAGE_LABEL: Record<MediaStage, string> = {
  context: "contexto",
  detection: "detección",
  composition: "composición de la escena",
  moderation: "moderación",
  generation: "generación en Venice",
  provider_filter: "filtro de contenido de Venice",
  age_check: "control de edad de la imagen",
  storage: "almacenamiento",
};

/** Registro técnico de cada petición: sin contenido del usuario ni claves. */
export function logMedia(data: Record<string, unknown>) {
  console.info(JSON.stringify({ event: "media", ...data }));
}

/**
 * Respuesta de fallo: aviso honesto (nunca un envío simulado) con el motivo, la
 * fase y, cuando tiene sentido, una alternativa permitida. Desde el chat, el aviso
 * se añade a la conversación (y se guarda en Supabase si está configurado).
 */
export async function mediaFailure(opts: {
  error: unknown;
  stage: MediaStage;
  kind: MediaKind;
  ref: string;
  started: number;
  fromChat: boolean;
  ctx?: ChatContext;
  request: string;
  scene?: string;
}) {
  const { error, kind, ref } = opts;
  let stage = opts.stage;
  let status = 500;
  let reason = "Error inesperado.";
  let category: ModerationCategory | undefined;
  let code = "internal";

  if (error instanceof MediaStageError) {
    stage = error.stage;
    status = error.status;
    reason = error.message;
    category = error.category;
    code = stage;
  } else if (error instanceof VeniceError) {
    status = error.status;
    reason = error.message;
    code = error.code;
    if (error.code === "content_policy" && stage === "generation") stage = "provider_filter";
  } else if (error instanceof StoreError) {
    status = error.status;
    reason = error.message;
    code = "storage";
    if (stage !== "context") stage = "storage";
  } else {
    console.error(error);
  }

  // Alternativa: solo para rechazos del proveedor; nunca para bloqueos de seguridad
  // (menores, falta de consentimiento, contenido ilegal), que no tienen "versión permitida".
  let alternative: string | null = null;
  // (Solo fotos: la alternativa propone otra foto; un vídeo depende de su foto de partida.)
  if (stage === "provider_filter" && opts.scene && kind === "image") alternative = await suggestAlternative(opts.request, opts.scene);
  if (category === "real_person") alternative = "una foto mía con un estilo parecido, sin imitar a ninguna persona real";

  const what = kind === "image" ? "la foto" : "el vídeo";
  const content = `⚠️ No se ha podido generar ${what}. ${reason}${alternative ? ` ¿Quieres que te mande ${alternative}?` : ""}`;

  logMedia({ ref, kind, outcome: "failed", stage, code, category, ms: Date.now() - opts.started, fromChat: opts.fromChat });

  let notice: ChatMessage | undefined;
  if (opts.fromChat) {
    notice = {
      id: crypto.randomUUID(),
      role: "assistant",
      kind: "text",
      status: "failed",
      content,
      notice: { stage, ref },
      createdAt: new Date().toISOString(),
    };
    const { ctx } = opts;
    if (ctx?.mode === "supabase" && ctx.session && ctx.conversation) {
      notice = (await insertMessages(ctx.session, ctx.conversation.id, [notice]).catch(() => [notice!]))[0];
    }
  }

  return NextResponse.json(
    { error: reason, message: content, code, stage, stageLabel: STAGE_LABEL[stage], ref, category, alternative, notice },
    { status },
  );
}
