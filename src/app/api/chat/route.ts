import { NextResponse } from "next/server";
import { chatCompletion } from "@/lib/venice/client";
import { veniceModels } from "@/lib/venice/config";
import {
  buildSystemPrompt,
  MEMORY_EVERY,
  MEMORY_MAX,
  MEMORY_SCHEMA,
  memoryExtractionMessages,
  toVeniceMessages,
} from "@/lib/persona";
import { MAX_MESSAGE_LENGTH, moderateText } from "@/lib/safety/moderation";
import { detectMediaIntent, mightRequestMedia } from "@/lib/media-intent";
import { logModeration, resolveChatContext, type LocalPayload } from "@/lib/server/context";
import { badRequest, errorResponse, readJson } from "@/lib/server/http";
import { insertMessages, saveMemory } from "@/lib/server/store";
import type { ChatMessage } from "@/lib/types";

export const maxDuration = 60;

const FALLBACK_REFUSAL = "Prefiero no seguir por ahí. ¿Hablamos de otra cosa? 💬";

export async function POST(request: Request) {
  const body = await readJson<LocalPayload & { message?: { id?: string; content?: string } }>(request);
  const text = body?.message?.content?.trim() ?? "";
  if (!text || text.length > MAX_MESSAGE_LENGTH) return badRequest("Mensaje no válido.");

  try {
    const ctx = await resolveChatContext(body);

    const mod = moderateText(text);
    if (!mod.allowed) {
      await logModeration(ctx, mod.category, "chat", text);
      return badRequest(mod.reason, 422, { category: mod.category });
    }

    const now = Date.now();
    const userMsg: ChatMessage = {
      id: isUuid(body?.message?.id) ? body!.message!.id! : crypto.randomUUID(),
      role: "user",
      kind: "text",
      content: text,
      createdAt: new Date(now).toISOString(),
    };
    const history = [...ctx.history, userMsg];

    // ¿Pide una foto o un vídeo? Entonces no se responde con texto: el navegador
    // muestra el indicador y genera el contenido por la misma ruta (y moderación) que los botones.
    if (mightRequestMedia(text)) {
      const kind = await detectMediaIntent(ctx.character, ctx.history, text);
      if (kind) {
        const saved =
          ctx.mode === "supabase" && ctx.session && ctx.conversation
            ? await insertMessages(ctx.session, ctx.conversation.id, [userMsg])
            : [userMsg];
        return NextResponse.json({ messages: saved, media: { kind, request: text } });
      }
    }

    const raw = await chatCompletion({ messages: toVeniceMessages(buildSystemPrompt(ctx.character, ctx.memory), history) });
    const out = moderateText(raw);
    if (!out.allowed) await logModeration(ctx, out.category, "model_output", raw);

    const reply: ChatMessage = {
      id: crypto.randomUUID(),
      role: "assistant",
      kind: "text",
      content: out.allowed ? raw : FALLBACK_REFUSAL,
      createdAt: new Date(now + 1).toISOString(),
    };

    // Memoria a largo plazo: se actualiza cada MEMORY_EVERY mensajes del usuario.
    let memory: string[] | undefined;
    const userCount = history.filter((m) => m.role === "user").length;
    if (userCount % MEMORY_EVERY === 0) {
      memory = await updateMemory(ctx.memory, [...history, reply]);
    }

    let messages: ChatMessage[] = [userMsg, reply];
    if (ctx.mode === "supabase" && ctx.session && ctx.conversation) {
      messages = await insertMessages(ctx.session, ctx.conversation.id, messages);
      if (memory) await saveMemory(ctx.session, ctx.conversation.id, memory);
    }
    return NextResponse.json({ messages, memory });
  } catch (e) {
    return errorResponse(e);
  }
}

async function updateMemory(existing: string[], history: ChatMessage[]): Promise<string[] | undefined> {
  try {
    const raw = await chatCompletion({
      model: veniceModels.moderation,
      temperature: 0.2,
      maxTokens: 600,
      responseFormat: MEMORY_SCHEMA,
      messages: memoryExtractionMessages(existing, history),
    });
    const facts = (JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as { facts: unknown }).facts;
    if (!Array.isArray(facts)) return undefined;
    return facts
      .filter((f): f is string => typeof f === "string" && f.trim().length > 0 && moderateText(f).allowed)
      .map((f) => f.trim().slice(0, 200))
      .slice(0, MEMORY_MAX);
  } catch {
    // La memoria es secundaria: si falla, la conversación sigue y se reintenta más adelante.
    return undefined;
  }
}

const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
