import { NextResponse } from "next/server";
import { generateImage } from "@/lib/venice/client";
import { assignVoice } from "@/lib/voice/assign";
import { assertImageShowsAdult, logAgeCheck, moderateWithAI } from "@/lib/safety/ai-moderation";
import { VeniceError, veniceSafeMode } from "@/lib/venice/config";
import { MAX_APPEARANCE_LENGTH } from "@/lib/safety/moderation";
import { isValidCharacterAge, portraitPrompt } from "@/lib/persona";
import { badRequest, errorResponse, portraitContext, readJson, signImage, toDataUrl } from "@/lib/server/http";

export const maxDuration = 120;

/**
 * Genera (o regenera) el retrato con Venice. No se guarda todavía: el usuario
 * puede regenerarlo las veces que quiera y la imagen elegida se guarda al pulsar
 * "Empezar a conversar" (POST /api/companion).
 */
export async function POST(request: Request) {
  const body = await readJson<{ name?: string; appearance?: string; age?: number }>(request);
  const name = body?.name?.trim() ?? "";
  const appearance = body?.appearance?.trim() ?? "";
  const age = body?.age;
  if (!name || name.length > 40) return badRequest("Escribe un nombre (máximo 40 caracteres).");
  if (!isValidCharacterAge(age)) return badRequest("Elige una edad entre 18 y 80 años.");
  if (appearance.length < 10 || appearance.length > MAX_APPEARANCE_LENGTH) {
    return badRequest(`Describe la apariencia (entre 10 y ${MAX_APPEARANCE_LENGTH} caracteres).`);
  }

  const ref = crypto.randomUUID().slice(0, 8);
  try {
    const mod = await moderateWithAI(`Character name: ${name}\nAge: ${age}\nAppearance: ${appearance}`);
    if (!mod.allowed) return badRequest(mod.reason, 422, { category: mod.category });

    // La voz se asigna a la vez que se genera el retrato (no añade espera).
    const [image, assigned] = await Promise.all([generateImage({ prompt: portraitPrompt(name, appearance, age) }), assignVoice(name, appearance, age)]);

    // Si Venice ha difuminado el retrato (safe_mode), no se puede ver a la persona: se informa del
    // filtro de Venice y la imagen no se acepta. Nunca se pasa una imagen difuminada al control de edad.
    if (image.blurred) {
      logAgeCheck({ ref, source: "portrait", outcome: "blurred_by_provider", blurred: true });
      throw new VeniceError(
        veniceSafeMode
          ? "El filtro de contenido de Venice ha difuminado el retrato, así que no se ha aceptado. Vuelve a generarlo o suaviza la descripción."
          : "Venice ha devuelto el retrato difuminado, así que no se ha aceptado. Vuelve a generarlo.",
        422,
        "content_policy",
      );
    }
    await assertImageShowsAdult(image.base64, image.mime, { ref, source: "portrait", blurred: image.blurred });

    const bytes = new Uint8Array(Buffer.from(image.base64, "base64"));
    return NextResponse.json({
      image: toDataUrl(image.mime, image.base64),
      token: await signImage(bytes, portraitContext(name, appearance, age)),
      blurred: false,
      voice: { id: assigned.voice.id, label: assigned.voice.label, gender: assigned.voice.gender, description: assigned.voice.description },
    });
  } catch (e) {
    const res = errorResponse(e);
    console.info(JSON.stringify({ event: "portrait", ref, outcome: "failed", status: res.status, code: e instanceof VeniceError ? e.code : "internal" }));
    return res;
  }
}
