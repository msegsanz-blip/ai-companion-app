import { NextResponse } from "next/server";
import { isIdentity, voiceById, voiceFitsIdentity } from "@/lib/voice/catalog";
import { moderateContent } from "@/lib/safety/ai-moderation";
import { MAX_APPEARANCE_LENGTH } from "@/lib/safety/moderation";
import { badRequest, errorResponse, readJson, sameOrigin } from "@/lib/server/http";
import { deletePartner, getSession, isSupabaseConfigured, isUuid, listPartners, updatePartner } from "@/lib/server/store";

/**
 * Configuración de una pareja: nombre, descripción física, identidad y voz. Se modera igual que al crearla.
 * La voz guardada debe pertenecer al grupo de la identidad: al cambiar la identidad hay que elegir una voz de su grupo
 * (si la actual no lo es). Las parejas anteriores sin identidad conservan su voz hasta que el usuario la complete.
 * El retrato no cambia (para otro aspecto, se crea otra pareja). Una pareja bloqueada también se puede editar
 * (no genera costes de generación de contenido).
 */
export async function PATCH(request: Request, ctx: RouteContext<"/api/partners/[id]">) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  if (!sameOrigin(request)) return badRequest("Origen no permitido.", 403);
  const { id } = await ctx.params;
  if (!isUuid(id)) return badRequest("Pareja no encontrada.", 404);
  const body = await readJson<{ name?: string; appearance?: string; voiceId?: string; identity?: string }>(request);
  const name = body?.name?.trim();
  const appearance = body?.appearance?.trim();
  if (name !== undefined && (!name || name.length > 40)) return badRequest("Escribe un nombre (máximo 40 caracteres).");
  if (appearance !== undefined && (appearance.length < 10 || appearance.length > MAX_APPEARANCE_LENGTH)) {
    return badRequest(`Describe la apariencia (entre 10 y ${MAX_APPEARANCE_LENGTH} caracteres).`);
  }
  if (body?.voiceId !== undefined && !voiceById(body.voiceId)) return badRequest("Voz no válida.");
  if (body?.identity !== undefined && !isIdentity(body.identity)) return badRequest("Identidad no válida.");
  const identity = body?.identity as Parameters<typeof voiceFitsIdentity>[1] | undefined;
  try {
    const session = await getSession();
    const { data: current } = await session.supabase.from("characters").select("name, appearance, age, voice_id, identity").eq("id", id).eq("user_id", session.userId).maybeSingle();
    if (!current) return badRequest("Pareja no encontrada.", 404, { code: "partner_not_found" });
    // La voz que quedará guardada debe ser del grupo de la identidad que quedará guardada.
    const finalIdentity = identity ?? (isIdentity(current.identity) ? current.identity : undefined);
    const finalVoice = body?.voiceId ?? (current.voice_id as string | null);
    if (finalIdentity && (body?.voiceId !== undefined || identity !== undefined) && !voiceFitsIdentity(finalVoice, finalIdentity)) {
      return badRequest("Elige una de las cuatro voces de esta identidad antes de guardar.", 400, { code: "voice_identity_mismatch" });
    }
    if (name !== undefined || appearance !== undefined) {
      const ref = crypto.randomUUID().slice(0, 8);
      const finalName = name ?? (current.name as string);
      const mod = await moderateContent({
        ref,
        stage: "moderation",
        kind: "portrait",
        characterName: finalName,
        characterAge: (current.age as number | null) ?? undefined,
        request: `Character name: ${finalName}`,
        appearance: appearance ?? (current.appearance as string),
        alwaysClassify: true,
      });
      if (!mod.allowed) return badRequest(mod.reason, 422, { category: mod.category, ref });
    }
    const outcome = await updatePartner(session, id, { name, appearance, voiceId: body?.voiceId, identity });
    if (outcome !== "ok") return badRequest("Pareja no encontrada.", 404, { code: "partner_not_found" });
    return NextResponse.json({ ok: true, ...(await listPartners(session)) });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Elimina UNA pareja con su conversación, memoria y archivos. Confirmación: el cuerpo lleva su nombre exacto. */
export async function DELETE(request: Request, ctx: RouteContext<"/api/partners/[id]">) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  if (!sameOrigin(request)) return badRequest("Origen no permitido.", 403);
  const { id } = await ctx.params;
  if (!isUuid(id)) return badRequest("Pareja no encontrada.", 404);
  const body = await readJson<{ confirm?: string }>(request);
  try {
    const session = await getSession();
    const { data: current } = await session.supabase.from("characters").select("name").eq("id", id).eq("user_id", session.userId).maybeSingle();
    if (!current) return badRequest("Pareja no encontrada.", 404, { code: "partner_not_found" });
    if (typeof body?.confirm !== "string" || body.confirm.trim() !== (current.name as string).trim()) {
      return badRequest(`Para confirmar, escribe el nombre de tu pareja: ${current.name}.`, 400, { code: "confirmation_required" });
    }
    await deletePartner(session, id);
    return NextResponse.json({ ok: true, ...(await listPartners(session)) });
  } catch (e) {
    return errorResponse(e);
  }
}
