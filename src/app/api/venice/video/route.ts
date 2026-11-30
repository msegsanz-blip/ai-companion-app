import { NextResponse } from "next/server";
import { generateVideo, isDemoMode } from "@/lib/venice/client";
import { moderateText } from "@/lib/safety/moderation";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { name?: string; appearance?: string; prompt?: string; seed?: number } | null;
  const name = body?.name?.trim() ?? "";
  const prompt = `${body?.appearance ?? ""} ${body?.prompt ?? ""}`.trim();
  if (!name) return NextResponse.json({ error: "Falta el personaje." }, { status: 400 });

  const mod = moderateText(`${name} ${prompt}`);
  if (!mod.allowed) return NextResponse.json({ error: mod.reason, category: mod.category }, { status: 422 });

  const result = await generateVideo({ name, prompt, seed: Number.isFinite(body?.seed) ? Number(body!.seed) : Math.floor(Math.random() * 1e9) });
  return NextResponse.json({ ...result, demo: isDemoMode() });
}
