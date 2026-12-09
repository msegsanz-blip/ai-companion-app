import { connection, NextResponse } from "next/server";
import { appFeatures } from "@/lib/venice/config";
import { DEFAULT_VOICE_ID, voiceById } from "@/lib/voice/catalog";
import { isValidCharacterAge } from "@/lib/persona";
import { moderateText, MAX_APPEARANCE_LENGTH } from "@/lib/safety/moderation";
import { badRequest, decodeImageDataUrl, errorResponse, portraitContext, readJson, verifyImageSignature } from "@/lib/server/http";
import { createCharacter, deleteAll, getCompanion, getSession, isSupabaseConfigured } from "@/lib/server/store";
import type { StorageMode } from "@/lib/types";

const mode = (): StorageMode => (isSupabaseConfigured() ? "supabase" : "local");

/** Estado del compañero (personaje + historial + memoria). En modo local, el navegador es la fuente. */
export async function GET() {
  await connection(); // depende de la sesión: nunca se prerenderiza
  if (!isSupabaseConfigured()) return NextResponse.json({ mode: "local", state: null, features: appFeatures() });
  try {
    const session = await getSession();
    return NextResponse.json({ mode: mode(), state: await getCompanion(session), features: appFeatures() });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Guarda el personaje con la imagen elegida como imagen principal. */
export async function POST(request: Request) {
  const body = await readJson<{ name?: string; appearance?: string; age?: number; portrait?: string; token?: string; voiceId?: string }>(request);
  const name = body?.name?.trim() ?? "";
  const appearance = body?.appearance?.trim() ?? "";
  const age = body?.age;
  if (!isValidCharacterAge(age)) return badRequest("Elige una edad entre 18 y 80 años.");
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

  // Voz asignada al generar el retrato; si no llega o no existe en el catálogo, la de por defecto.
  const voiceId = voiceById(body?.voiceId)?.id ?? DEFAULT_VOICE_ID;

  if (!isSupabaseConfigured()) {
    // Modo local: el servidor solo valida; el navegador guarda el personaje en IndexedDB.
    return NextResponse.json({ mode: "local", state: null, voiceId });
  }
  try {
    const session = await getSession();
    // createCharacter sustituye la pareja anterior: una única pareja por usuario.
    const state = await createCharacter(session, { name, appearance, age, voiceId, portrait: { bytes: portrait.bytes, mime: portrait.mime } });
    return NextResponse.json({ mode: "supabase", state });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Borra el personaje actual con su conversación y archivos. */
export async function DELETE() {
  if (!isSupabaseConfigured()) return NextResponse.json({ ok: true });
  try {
    await deleteAll(await getSession());
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
