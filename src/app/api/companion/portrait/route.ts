import { NextResponse } from "next/server";
import { generateImage } from "@/lib/venice/client";
import { assignVoice } from "@/lib/voice/assign";
import { isIdentity } from "@/lib/voice/catalog";
import { AgeCheckError, assertImageShowsAdult, logAgeCheck, moderateContent } from "@/lib/safety/ai-moderation";
import { logSafety } from "@/lib/safety/log";
import { getSession, isSupabaseConfigured, partnerLimitError, type Session } from "@/lib/server/store";
import { portraitAttempt, portraitRefund } from "@/lib/server/billing";
import { VeniceError, venicePortraitSafeMode } from "@/lib/venice/config";
import { publicText } from "@/lib/kascai/errors";
import { MAX_APPEARANCE_LENGTH } from "@/lib/safety/moderation";
import { isValidCharacterAge, portraitPrompt } from "@/lib/persona";
import { badRequest, errorResponse, portraitContext, readJson, signImage, toDataUrl } from "@/lib/server/http";

/** Retrato difuminado por el filtro del proveedor: texto para el usuario, sin nombres internos (UX-015). */
const PORTRAIT_BLURRED = {
  safeMode: "No se ha podido crear el retrato: el resultado no ha superado los filtros de contenido. Vuelve a generarlo o suaviza la descripción.",
  plain: "No se ha podido crear el retrato: el resultado no ha superado los filtros de contenido. Vuelve a generarlo.",
};

export const maxDuration = 120;

/**
 * Genera (o regenera) el retrato con Venice. No se guarda todavía: el usuario
 * puede regenerarlo las veces que quiera y la imagen elegida se guarda al pulsar
 * "Empezar a conversar" (POST /api/companion).
 */
export async function POST(request: Request) {
  const body = await readJson<{ name?: string; appearance?: string; age?: number; identity?: string }>(request);
  const name = body?.name?.trim() ?? "";
  const appearance = body?.appearance?.trim() ?? "";
  const age = body?.age;
  if (!name || name.length > 40) return badRequest("Escribe un nombre (máximo 40 caracteres).");
  if (!isValidCharacterAge(age)) return badRequest("Elige una edad entre 18 y 80 años.");
  // La identidad la elige el usuario (obligatoria): decide el grupo de voces. Nunca se deduce del nombre ni de la imagen.
  const identity = body?.identity;
  if (!isIdentity(identity)) return badRequest("Elige la identidad de tu pareja: Mujer, Hombre o No binario.", 400, { code: "identity_required" });
  if (appearance.length < 10 || appearance.length > MAX_APPEARANCE_LENGTH) {
    return badRequest(`Describe la apariencia (entre 10 y ${MAX_APPEARANCE_LENGTH} caracteres).`);
  }

  const ref = crypto.randomUUID().slice(0, 8);
  let session: Session | null = null;
  let counted = false;
  try {
    // Cuentas: máximo de retratos por pareja nueva (vuelve a 0 al crearla). Sin hueco para otra pareja no se
    // genera ninguno. Se comprueba ANTES del clasificador de pago (bloque C) y se devuelve si falla o se bloquea.
    if (isSupabaseConfigured()) {
      session = await getSession();
      const attempt = await portraitAttempt(session);
      if (attempt?.outcome === "account_limit" || attempt?.outcome === "plan_limit") {
        const e = partnerLimitError(attempt.outcome);
        return badRequest(e.message, e.status, { code: e.code, ref });
      }
      if (attempt?.outcome === "limit_reached") {
        return badRequest(`Has generado el máximo de ${attempt.max_allowed} retratos para esta pareja. Elige uno de los que ya tienes para continuar.`, 429, { code: "portrait_limit", ref });
      }
      counted = true;
    }

    const mod = await moderateContent({
      ref,
      stage: "moderation",
      kind: "portrait",
      characterName: name,
      characterAge: age, // edad REAL elegida; la de referencia visual solo se usa en el prompt de imagen
      request: `Character name: ${name}`,
      appearance,
      alwaysClassify: true,
    });
    if (!mod.allowed) {
      // Petición bloqueada: el intento de retrato no cuenta.
      if (counted && session) await portraitRefund(session).catch(() => {});
      return badRequest(mod.reason, 422, { category: mod.category, layer: mod.layer, rule: mod.rule, ref });
    }

    // La voz se asigna a la vez que se genera el retrato (no añade espera).
    const [image, assigned] = await Promise.all([generateImage({ prompt: portraitPrompt(name, appearance, age) }), assignVoice(identity, appearance, age)]);

    // Si el proveedor ha difuminado el retrato (safe_mode), no se puede ver a la persona: se informa del
    // filtro de contenido (sin nombrar al proveedor, UX-015) y la imagen no se acepta. Nunca se pasa una imagen
    // difuminada al control de edad.
    if (image.blurred) {
      logAgeCheck({ ref, source: "portrait", outcome: "blurred_by_provider", blurred: true });
      logSafety({ ref, stage: "generation", system: "provider", rule: "blurred", outcome: "rejected", part: "portrait" });
      throw new VeniceError(venicePortraitSafeMode ? PORTRAIT_BLURRED.safeMode : PORTRAIT_BLURRED.plain, 422, "content_policy");
    }
    await assertImageShowsAdult(image.base64, image.mime, { ref, source: "portrait", blurred: image.blurred });

    const bytes = new Uint8Array(Buffer.from(image.base64, "base64"));
    return NextResponse.json({
      image: toDataUrl(image.mime, image.base64),
      token: await signImage(bytes, portraitContext(name, appearance, age)),
      blurred: false,
      voice: { id: assigned.voice.id, label: assigned.voice.label, identity: assigned.voice.identity, description: assigned.voice.description },
    });
  } catch (e) {
    if (counted && session) await portraitRefund(session).catch(() => {});
    // Sistema que ha rechazado: control de edad de la imagen, proveedor (Venice) u otro error.
    const layer = e instanceof AgeCheckError ? "vision_age" : e instanceof VeniceError && e.code === "content_policy" ? "provider" : undefined;
    if (layer === "provider" && !Object.values(PORTRAIT_BLURRED).includes((e as VeniceError).message)) {
      logSafety({ ref, stage: "generation", system: "provider", rule: "content_policy", outcome: "rejected", part: "portrait" });
    }
    const code = e instanceof VeniceError ? e.code : "internal";
    console.info(JSON.stringify({ event: "portrait", ref, outcome: "failed", code, layer }));
    if (e instanceof VeniceError) return NextResponse.json({ error: publicText(e.message, e.status), code, layer, ref }, { status: e.status });
    return errorResponse(e);
  }
}
