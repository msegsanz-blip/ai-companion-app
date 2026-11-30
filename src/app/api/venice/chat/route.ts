import { NextResponse } from "next/server";
import { generateChatReply, isDemoMode } from "@/lib/venice/client";
import { buildSystemPrompt, toVeniceMessages } from "@/lib/persona";
import { MAX_MESSAGE_LENGTH, moderateText } from "@/lib/safety/moderation";
import type { ChatMessage } from "@/lib/types";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as
    | { character?: { name: string; appearance: string }; history?: ChatMessage[]; memory?: string[] }
    | null;
  if (!body?.character?.name || !Array.isArray(body.history)) {
    return NextResponse.json({ error: "Solicitud no válida." }, { status: 400 });
  }

  const last = body.history.at(-1);
  if (!last || last.role !== "user" || last.content.length > MAX_MESSAGE_LENGTH) {
    return NextResponse.json({ error: "Mensaje no válido." }, { status: 400 });
  }

  const mod = moderateText(last.content);
  if (!mod.allowed) return NextResponse.json({ error: mod.reason, category: mod.category }, { status: 422 });

  const system = buildSystemPrompt(body.character, body.memory ?? []);
  const reply = await generateChatReply({
    name: body.character.name,
    messages: toVeniceMessages(system, body.history),
  });

  // Moderación también de la salida del modelo.
  const out = moderateText(reply.content);
  const content = out.allowed ? reply.content : "Prefiero no seguir por ahí. ¿Hablamos de otra cosa? 💬";

  // TODO (Supabase): insertar mensaje del usuario y respuesta en `messages`.
  return NextResponse.json({ content, demo: isDemoMode() });
}
