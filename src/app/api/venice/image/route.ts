import { NextResponse } from "next/server";
import { generatePortrait, isDemoMode } from "@/lib/venice/client";
import { MAX_APPEARANCE_LENGTH, moderateText } from "@/lib/safety/moderation";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as
    | { name?: string; appearance?: string; extra?: string; seed?: number }
    | null;
  const name = body?.name?.trim() ?? "";
  const appearance = body?.appearance?.trim() ?? "";
  const extra = body?.extra?.trim() ?? "";

  if (!name || !appearance) return NextResponse.json({ error: "Faltan nombre o descripción." }, { status: 400 });
  if (appearance.length > MAX_APPEARANCE_LENGTH) return NextResponse.json({ error: "Descripción demasiado larga." }, { status: 400 });

  const mod = moderateText(`${name} ${appearance} ${extra}`);
  if (!mod.allowed) return NextResponse.json({ error: mod.reason, category: mod.category }, { status: 422 });

  const seed = Number.isFinite(body?.seed) ? Number(body!.seed) : Math.floor(Math.random() * 1e9);
  const result = await generatePortrait({ name, appearance: extra ? `${appearance}. ${extra}` : appearance, seed });
  return NextResponse.json({ url: result.url, seed, demo: isDemoMode() });
}
