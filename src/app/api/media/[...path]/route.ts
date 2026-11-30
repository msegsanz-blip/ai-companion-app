import { NextResponse } from "next/server";
import { downloadMedia, getSession, isSupabaseConfigured } from "@/lib/server/store";
import { errorResponse } from "@/lib/server/http";

/** Sirve imágenes y vídeos privados de Supabase Storage al usuario propietario. */
export async function GET(_request: Request, ctx: RouteContext<"/api/media/[...path]">) {
  if (!isSupabaseConfigured()) return NextResponse.json({ error: "Almacenamiento no configurado." }, { status: 404 });
  const { path } = await ctx.params;
  const key = path.join("/");
  if (path.some((p) => p === ".." || p === "")) return NextResponse.json({ error: "Ruta no válida." }, { status: 400 });

  try {
    const session = await getSession();
    const blob = await downloadMedia(session, key);
    return new Response(blob, {
      headers: {
        "Content-Type": blob.type || "application/octet-stream",
        "Content-Length": String(blob.size),
        "Cache-Control": "private, max-age=31536000, immutable",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
