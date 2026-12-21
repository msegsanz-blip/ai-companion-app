import "server-only";
import { NextResponse } from "next/server";
import { VeniceError } from "@/lib/venice/config";
import { StoreError, insertMessages } from "@/lib/server/store";
import { suggestAlternative, type MediaKind } from "@/lib/media-intent";
import type { ChatContext } from "@/lib/server/context";
import type { ChatMessage, MediaStage, ModerationCategory, SafetySystem } from "@/lib/types";
import { logSafety } from "@/lib/safety/log";
import { publicText, statusMessage } from "@/lib/kascai/errors";

/** Error con la fase exacta del flujo en la que se produjo. */
export class MediaStageError extends Error {
  constructor(
    public stage: MediaStage,
    message: string,
    public status = 422,
    public category?: ModerationCategory,
    /** Sistema de seguridad que lo ha decidido y su regla (para el registro y el aviso). */
    public layer?: SafetySystem,
    public rule?: string,
  ) {
    super(message);
  }
}

export const STAGE_LABEL: Record<MediaStage, string> = {
  context: "contexto",
  detection: "detección",
  composition: "composición de la escena",
  moderation: "moderación",
  generation: "generación",
  provider_filter: "filtro de contenido",
  age_check: "control de edad de la imagen",
  identity_check: "control de identidad de la imagen",
  storage: "almacenamiento",
};

/** Mensaje común cuando el proveedor de generación rechaza la petición (sin nombrarlo: UX-014/UX-015). */
export const PROVIDER_REJECTED = "Esta petición no ha superado los filtros de contenido.";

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
  let reason = statusMessage(500);
  let category: ModerationCategory | undefined;
  let code = "internal";
  let layer: SafetySystem | undefined;
  let rule: string | undefined;

  if (error instanceof MediaStageError) {
    stage = error.stage;
    status = error.status;
    reason = publicText(error.message, error.status);
    category = error.category;
    code = stage;
    layer = error.layer ?? (stage === "age_check" ? "vision_age" : stage === "provider_filter" ? "provider" : undefined);
    rule = error.rule;
  } else if (error instanceof VeniceError) {
    status = error.status;
    // Sin nombres de proveedores ni datos internos (UX-014): el texto original queda en el registro por su código.
    reason = publicText(error.message, error.status);
    code = error.code;
    if (error.code === "content_policy" && stage === "generation") {
      stage = "provider_filter";
      reason = PROVIDER_REJECTED;
    }
    if (stage === "provider_filter") {
      layer = "provider";
      rule = error.code;
    }
  } else if (error instanceof StoreError) {
    status = error.status;
    // Errores internos (500): el texto de Postgres o Storage solo va al registro, nunca al usuario ni al chat (S-8).
    // La referencia va aparte (código de soporte), no dentro del mensaje.
    reason = error.status === 500 ? statusMessage(500) : error.message;
    if (error.status === 500) console.error(JSON.stringify({ event: "internal_error", ref, message: error.message.slice(0, 500) }));
    code = (error as StoreError & { code?: string }).code ?? "storage";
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

  if (layer === "provider") logSafety({ ref, stage, system: "provider", rule: rule ?? code, outcome: "rejected", part: kind });
  logMedia({ ref, kind, outcome: "failed", stage, code, category, layer, rule, ms: Date.now() - opts.started, fromChat: opts.fromChat });

  let notice: ChatMessage | undefined;
  if (opts.fromChat) {
    notice = {
      id: crypto.randomUUID(),
      role: "assistant",
      kind: "text",
      status: "failed",
      content,
      notice: { stage, ref, ...(layer ? { layer } : {}) },
      createdAt: new Date().toISOString(),
    };
    const { ctx } = opts;
    if (ctx?.mode === "supabase" && ctx.session && ctx.conversation) {
      notice = (await insertMessages(ctx.session, ctx.conversation.id, [notice]).catch(() => [notice!]))[0];
    }
  }

  return NextResponse.json(
    { error: reason, message: content, code, stage, stageLabel: STAGE_LABEL[stage], ref, category, layer, rule, alternative, notice },
    { status },
  );
}
