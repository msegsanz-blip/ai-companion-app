import { NextResponse } from "next/server";
import { getSession, isSupabaseConfigured } from "@/lib/server/store";
import { errorResponse } from "@/lib/server/http";

const EXPIRES = 60 * 10; // 10 minutos

/**
 * Contenido protegido de un mensaje. Comprueba el derecho de acceso en el servidor:
 * - bloqueado → solo la vista previa difuminada (bucket `media` del usuario);
 * - desbloqueado → el original exacto (bucket `locked`, firmado con la clave de servicio).
 * El original nunca se firma ni se entrega mientras está bloqueado.
 */
export async function GET(_request: Request, ctx: RouteContext<"/api/media/item/[id]">) {
  if (!isSupabaseConfigured()) return NextResponse.json({ error: "No disponible." }, { status: 404 });
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "No válido." }, { status: 400 });
  try {
    const session = await getSession();
    // RLS: solo devuelve el elemento si es del usuario de la sesión.
    const { data: item } = await session.supabase
      .from("media_items")
      .select("id, locked, original_path, original_bucket, preview_path")
      .eq("id", id)
      .maybeSingle();
    if (!item) return NextResponse.json({ error: "No encontrado." }, { status: 404 });
    const signed = item.locked
      ? await session.supabase.storage.from("media").createSignedUrl(item.preview_path, EXPIRES)
      : await session.db.storage.from(item.original_bucket).createSignedUrl(item.original_path, EXPIRES);
    if (signed.error || !signed.data) return NextResponse.json({ error: "No encontrado." }, { status: 404 });
    return NextResponse.redirect(signed.data.signedUrl, { status: 302, headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
