import { NextResponse } from "next/server";
import { getSession, isSupabaseConfigured, signedMediaUrl } from "@/lib/server/store";
import { errorResponse } from "@/lib/server/http";

const EXPIRES = 60 * 60; // 1 hora

/**
 * Imágenes y vídeos privados de Supabase Storage. Se comprueba que el archivo
 * pertenece al usuario y se redirige a una URL firmada temporal, de modo que el
 * navegador lo descarga directamente de Supabase (sin límite de tamaño de la función).
 */
export async function GET(_request: Request, ctx: RouteContext<"/api/media/[...path]">) {
  if (!isSupabaseConfigured()) return NextResponse.json({ error: "Almacenamiento no configurado." }, { status: 404 });
  const { path } = await ctx.params;
  if (path.some((p) => p === ".." || p === "")) return NextResponse.json({ error: "Ruta no válida." }, { status: 400 });

  try {
    const url = await signedMediaUrl(await getSession(), path.join("/"), EXPIRES);
    return NextResponse.redirect(url, {
      status: 302,
      headers: { "Cache-Control": `private, max-age=${EXPIRES - 300}` },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
