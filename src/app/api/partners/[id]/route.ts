import { NextResponse } from "next/server";
import { isIdentity, voiceById, voiceFitsIdentity } from "@/lib/voice/catalog";
import { moderateContent } from "@/lib/safety/ai-moderation";
import { badRequest, errorResponse, readJson, sameOrigin } from "@/lib/server/http";
import { deletePartner, getSession, isSupabaseConfigured, isUuid, listPartners, updatePartner } from "@/lib/server/store";

/** Lo único que se puede cambiar de una pareja ya creada. */
const EDITABLE = new Set(["name", "voiceId"]);

/**
 * Edición de una pareja: SOLO el nombre y la voz. La identidad y el aspecto (identidad, edad, descripción física,
 * retrato y cualquier otro rasgo fijado al crearla) no se pueden cambiar: una petición que incluya cualquier otro campo
 * se rechaza entera (400 `immutable_field`) sin guardar nada, aunque traiga también cambios válidos. Esos datos siguen
 * guardados y se usan en la conversación, las fotos y los vídeos. Para otro aspecto o identidad, se crea otra pareja.
 * La voz debe ser del grupo de la identidad guardada; las parejas anteriores sin identidad pueden elegir cualquiera.
 * El nombre nuevo se modera igual que al crearla (con su descripción guardada). Una pareja bloqueada también se puede
 * editar (no genera costes de generación de contenido). La base de datos tampoco acepta escrituras directas del usuario:
 * `partner_update` solo la ejecuta el servidor (service_role) y `characters` solo tiene política de lectura.
 */
export async function PATCH(request: Request, ctx: RouteContext<"/api/partners/[id]">) {
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  if (!sameOrigin(request)) return badRequest("Origen no permitido.", 403);
  const { id } = await ctx.params;
  if (!isUuid(id)) return badRequest("Pareja no encontrada.", 404);
  const body = await readJson<Record<string, unknown>>(request);
  if (!body || typeof body !== "object" || Array.isArray(body)) return badRequest("Datos no válidos.");
  const blocked = Object.keys(body).filter((k) => !EDITABLE.has(k));
  if (blocked.length) {
    return badRequest("Solo se pueden cambiar el nombre y la voz. La identidad y el aspecto de tu pareja se mantienen desde su creación; para cambiarlos, crea una pareja nueva.", 400, {
      code: "immutable_field",
      fields: blocked.slice(0, 10),
    });
  }
  if (body.name !== undefined && typeof body.name !== "string") return badRequest("Escribe un nombre (máximo 40 caracteres).");
  if (body.voiceId !== undefined && typeof body.voiceId !== "string") return badRequest("Voz no válida.");
  const name = (body.name as string | undefined)?.trim();
  const voiceId = body.voiceId as string | undefined;
  if (name !== undefined && (!name || name.length > 40)) return badRequest("Escribe un nombre (máximo 40 caracteres).");
  if (voiceId !== undefined && !voiceById(voiceId)) return badRequest("Voz no válida.");
  try {
    const session = await getSession();
    const { data: current } = await session.supabase.from("characters").select("name, appearance, age, voice_id, identity").eq("id", id).eq("user_id", session.userId).maybeSingle();
    if (!current) return badRequest("Pareja no encontrada.", 404, { code: "partner_not_found" });
    // La voz debe ser del grupo de la identidad guardada (que no cambia).
    if (voiceId !== undefined && isIdentity(current.identity) && !voiceFitsIdentity(voiceId, current.identity)) {
      return badRequest("Elige una de las cuatro voces de esta identidad antes de guardar.", 400, { code: "voice_identity_mismatch" });
    }
    if (name !== undefined) {
      const ref = crypto.randomUUID().slice(0, 8);
      const mod = await moderateContent({
        ref,
        stage: "moderation",
        kind: "portrait",
        characterName: name,
        characterAge: (current.age as number | null) ?? undefined,
        request: `Character name: ${name}`,
        appearance: current.appearance as string,
        alwaysClassify: true,
      });
      if (!mod.allowed) return badRequest(mod.reason, 422, { category: mod.category, ref });
    }
    const outcome = await updatePartner(session, id, { name, voiceId });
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
