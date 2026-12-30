import { connection, NextResponse } from "next/server";
import { appFeatures } from "@/lib/venice/config";
import { isIdentity, voiceById, voiceFitsIdentity, voiceFor } from "@/lib/voice/catalog";
import { isValidCharacterAge } from "@/lib/persona";
import { moderateText, MAX_APPEARANCE_LENGTH } from "@/lib/safety/moderation";
import { badRequest, decodeImageDataUrl, errorResponse, portraitContext, readJson, sameOrigin, verifyImageSignature } from "@/lib/server/http";
import { createCharacter, deletePartner, forBrowser, getSession, isSupabaseConfigured, isUuid, listPartners, loadCompanion } from "@/lib/server/store";
import { scheduleMemoryRefresh } from "@/lib/server/memory";
import { chatTimeStatus } from "@/lib/server/quotas";
import { resolveTimeZone } from "@/lib/memory";
import type { StorageMode } from "@/lib/types";

/** Margen para la recuperación de la memoria pendiente (after) al abrir la conversación. */
export const maxDuration = 60;

const mode = (): StorageMode => (isSupabaseConfigured() ? "supabase" : "local");

/**
 * Estado de UNA pareja (personaje + historial + memoria) y la lista de parejas del usuario.
 * ?partner=<id> elige la pareja; sin él, la activa usada más recientemente (elegida de la lista de parejas del propio
 * usuario, ya ajustada al plan; nunca «la última conversación»). Una pareja bloqueada no devuelve su conversación.
 * En modo local (solo desarrollo, una pareja), el navegador es la fuente.
 */
export async function GET(request: Request) {
  const startedAt = Date.now();
  await connection(); // depende de la sesión: nunca se prerenderiza
  if (!isSupabaseConfigured()) return NextResponse.json({ mode: "local", state: null, features: appFeatures() });
  try {
    const session = await getSession();
    const params = new URL(request.url).searchParams;
    const wanted = params.get("partner");
    // La conversación pedida se lee A LA VEZ que la lista de parejas (lecturas con la sesión del usuario: RLS, solo lo
    // suyo). Solo se devuelve si la lista confirma que esa pareja es suya y está activa; si no, se descarta.
    const [partners, time, early] = await Promise.all([
      listPartners(session),
      chatTimeStatus(session).catch(() => null),
      wanted && isUuid(wanted) ? loadCompanion(session, wanted).catch(() => undefined) : Promise.resolve(undefined),
    ]);
    // Una pareja pedida (?partner=) que no es un identificador válido no se sustituye por la más reciente: 404.
    const chosen = wanted
      ? isUuid(wanted) ? partners.partners.find((p) => p.id === wanted) : undefined
      : partners.partners.find((p) => p.active);
    if (wanted && !chosen) return badRequest("Pareja no encontrada.", 404, { code: "partner_not_found", partners });
    const loaded = chosen?.active ? (early !== undefined && wanted === chosen.id ? early : await loadCompanion(session, chosen.id)) : null;
    const state = loaded?.state ?? null;
    // Recuperación (D1): si quedó una actualización de memoria pendiente (función cortada, fallo ya fuera de espera),
    // se completa después de responder. La reserva de 0023 evita duplicarla con el chat.
    if (loaded) {
      scheduleMemoryRefresh(session, loaded.conversation, loaded.state.messages, crypto.randomUUID().slice(0, 8), {
        deadline: startedAt + maxDuration * 1000,
        timeZone: resolveTimeZone(params.get("tz")).timeZone,
        via: "load",
      });
    }
    return NextResponse.json({ mode: mode(), state: state ? { ...state, messages: forBrowser(state.messages) } : null, partners, partnerId: chosen?.id ?? null, blocked: chosen ? !chosen.active : false, features: appFeatures(), time });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Crea una pareja con la imagen elegida como imagen principal (si el plan y el máximo por cuenta lo permiten). */
export async function POST(request: Request) {
  const body = await readJson<{ name?: string; appearance?: string; age?: number; portrait?: string; token?: string; voiceId?: string; identity?: string }>(request);
  const name = body?.name?.trim() ?? "";
  const appearance = body?.appearance?.trim() ?? "";
  const age = body?.age;
  if (!isValidCharacterAge(age)) return badRequest("Elige una edad entre 18 y 80 años.");
  // Identidad obligatoria, elegida por el usuario (nunca deducida).
  const identity = body?.identity;
  if (!isIdentity(identity)) return badRequest("Elige la identidad de tu pareja: Mujer, Hombre o No binario.", 400, { code: "identity_required" });
  if (!name || name.length > 40 || appearance.length < 10 || appearance.length > MAX_APPEARANCE_LENGTH) {
    return badRequest("Datos del personaje no válidos.");
  }
  const mod = moderateText(`${name} ${appearance}`, { media: true });
  if (!mod.allowed) return badRequest(mod.reason, 422);

  const portrait = decodeImageDataUrl(body?.portrait);
  if (!portrait) return badRequest("Falta el retrato o no es válido.");
  if (!(await verifyImageSignature(portrait.bytes, portraitContext(name, appearance, age), body?.token))) {
    return badRequest("El retrato debe haberse generado en esta app.", 422);
  }

  // Voz asignada al generar el retrato. Siempre del grupo de la identidad: si el usuario cambió la identidad después,
  // se usa la voz del mismo tono en el grupo nuevo; si no llega ninguna, la primera del grupo.
  const proposed = voiceById(body?.voiceId);
  const voiceId = proposed && voiceFitsIdentity(proposed.id, identity) ? proposed.id : voiceFor(identity, proposed?.tone).id;

  if (!isSupabaseConfigured()) {
    // Modo local: el servidor solo valida; el navegador guarda el personaje en IndexedDB.
    return NextResponse.json({ mode: "local", state: null, voiceId, identity });
  }
  try {
    const session = await getSession();
    // Límites atómicos en la base de datos (partner_create): plan y máximo por cuenta, también con peticiones simultáneas.
    const state = await createCharacter(session, { name, appearance, age, voiceId, identity, portrait: { bytes: portrait.bytes, mime: portrait.mime } });
    return NextResponse.json({ mode: "supabase", state, partnerId: state.character.id });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Borra UNA pareja (?partner=<id>) con su conversación y archivos. Las demás parejas no se tocan. */
export async function DELETE(request: Request) {
  if (!isSupabaseConfigured()) return NextResponse.json({ ok: true });
  if (!sameOrigin(request)) return badRequest("Origen no permitido.", 403);
  const id = new URL(request.url).searchParams.get("partner");
  if (!isUuid(id)) return badRequest("Indica qué pareja quieres eliminar.", 400, { code: "partner_required" });
  try {
    await deletePartner(await getSession(), id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
