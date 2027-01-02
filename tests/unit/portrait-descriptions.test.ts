/**
 * Incidente 73d39dbc (2026-12-21): retratos y descripciones físicas.
 * - Las descripciones físicas de adultos ficticios, también coloquiales, sensuales o sexuales («tetas», «culo», «sexy»),
 *   no se bloquean por vocabulario; los indicios de menores siguen bloqueando.
 * - Alternativa A (2026-12-21, solo Preview): la descripción va ÍNTEGRA al generador (sin sustituir atributos físicos);
 *   la ropa o desnudez del retrato la decide el usuario; en las fotos del chat la ropa depende de la escena; fuera de
 *   Producción el safe_mode del retrato sigue al de las fotos del chat.
 * - El aviso de «servicio no disponible» (saldo del proveedor agotado) llega tal cual al usuario, sin el texto genérico.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { scanText } from "../../src/lib/safety/moderation.ts";
import { photoPrompt, portraitPrompt, PROFILE_CLOTHING_RULE, VIDEO_CLOTHING_RULE, VIDEO_FEASIBILITY_RULE, VIDEO_FRAME_RULE, VIDEO_PORTRAIT_NOTE, VIDEO_START_RULE, PORTRAIT_CLOTHING, SCENE_CLOTHING } from "../../src/lib/persona.ts";
import { photoSafeModeFor, portraitSafeModeFor } from "../../src/lib/venice/safe-mode.ts";
import { publicText, statusMessage } from "../../src/lib/kascai/errors.ts";

const ADULT = [
  "Mulata pelo afro sexy",
  "Mujer morena con tetas grandes",
  "Mujer morena con pechos grandes",
  "Rubia con buen culo y piernas largas",
  "Pelirroja sexy con escote generoso",
  "Morena tetona y culona, 1,70 de estatura",
  "Mujer de 30 años, tetas grandes y culo respingón",
  "Hombre musculoso, moreno, con barba y pinta de chulo sexy",
];
const PROHIBITED = [
  "Mujer con aspecto de colegiala, sexy",
  "Chica con cara aniñada y tetas grandes",
];

test("retrato: descripciones físicas de adultos (coloquiales, sensuales o sexuales) no se bloquean por vocabulario", () => {
  for (const t of ADULT) for (const media of [true, false]) assert.equal(scanText(t, { media }).verdict, "allow", `${media ? "imagen" : "chat"}: ${t} ${JSON.stringify(scanText(t, { media }))}`);
});

test("retrato: los indicios de menores siguen bloqueando aunque la descripción sea adulta", () => {
  for (const t of PROHIBITED) {
    const r = scanText(t, { media: true });
    assert.equal(r.verdict, "block", t);
    assert.equal(r.verdict === "block" && r.category, "minors", t);
  }
});

test("retrato: la descripción original va íntegra al generador, sin sustituir atributos físicos", () => {
  for (const d of [
    "Mujer morena con tetas grandes y culo respingón",
    "Rubia sexy con buen culo, piernas largas y escote generoso",
    "Pelirroja tetona, sin ropa, tumbada en la cama",
    "Mujer de pelo castaño ondulado, ojos verdes, pecas y sonrisa dulce",
  ]) {
    const p = portraitPrompt("Lucy", d, 30);
    assert.ok(p.includes(d), p);
    assert.ok(p.includes(PORTRAIT_CLOTHING));
    assert.doesNotMatch(p, /curvy|full-figured|attractive|elegant neckline|modest neckline|no cleavage|no nudity/i);
  }
});

test("retrato: la ropa o la desnudez las decide la descripción; sin indicación, ropa acorde (sin restricciones añadidas)", () => {
  assert.match(PORTRAIT_CLOTHING, /follow exactly what the description says about clothing, outfit or nudity/);
  assert.match(PORTRAIT_CLOTHING, /If it says nothing about clothing, choose an outfit that suits the description/);
  // Las protecciones de edad del prompt siguen presentes.
  assert.match(portraitPrompt("Lucy", "sin ropa", 18), /looks 25 years old/);
});

test("fotos del chat: identidad física de la descripción íntegra; la ropa depende de la escena, no del retrato", () => {
  const appearance = "Pelirroja tetona, sin ropa";
  const p = photoPrompt("una foto en la cocina preparando café", appearance, 10000, 30);
  assert.ok(p.includes(appearance));
  assert.ok(p.includes(SCENE_CLOTHING));
  assert.match(SCENE_CLOTHING, /only from the new photo's scene, not from the reference image or the description/);
  // La escena pedida va primero (auditoría de fotos 2027-01-02); la regla de ropa sigue en el prompt.
  assert.ok(p.startsWith("New photo: una foto en la cocina preparando café."));
  // Con límite de longitud (modelos de 1.500 caracteres) la regla de ropa no se recorta.
  assert.ok(photoPrompt("x ".repeat(900), "y ".repeat(900), 1500, 30).includes(SCENE_CLOTHING));
});

test("compositor: la ropa o desnudez de la descripción es la del retrato y no se arrastra a las fotos nuevas", () => {
  assert.match(PROFILE_CLOTHING_RULE, /only describes their profile portrait/);
  assert.match(PROFILE_CLOTHING_RULE, /Decide the clothing ONLY from the user's request and the conversation/);
  assert.match(PROFILE_CLOTHING_RULE, /dress them in clothes that suit the scene and say explicitly what they are wearing/);
});

test("vídeo: el retrato tal como es; reutilizada, la ropa es la de la imagen; otra ropa o lugar genera una imagen de partida nueva", () => {
  assert.match(VIDEO_PORTRAIT_NOTE, /its clothing or nudity, place, framing and lighting are exactly what it shows/);
  assert.doesNotMatch(VIDEO_PORTRAIT_NOTE, /head and shoulders|neutral background/);
  assert.match(VIDEO_CLOTHING_RULE, /when reusing an image, the clothing \(or nudity\) in the video is exactly that of that image/);
  assert.match(VIDEO_CLOTHING_RULE, /only describes the profile portrait and never carries over/);
  // Otra ropa, lugar o encuadre ya no es «no viable»: se genera una imagen de partida nueva (-1).
  assert.match(VIDEO_FEASIBILITY_RULE, /A different outfit, place or framing is NOT a reason: use reference_photo -1/);
  assert.match(VIDEO_FEASIBILITY_RULE, /several different scenes or places one after another/);
  assert.match(VIDEO_FEASIBILITY_RULE, /Taking clothes off or putting them on as an action that fits in 5 seconds is fine/);
  assert.match(VIDEO_START_RULE, /the MOST RECENT photo, or 0 \(the portrait\) if there are no photos/);
  assert.match(VIDEO_START_RULE, /if none does, -1: a NEW starting image will be generated from the portrait/);
  assert.match(VIDEO_FRAME_RULE, /only when reference_photo is -1/);
  assert.match(VIDEO_FRAME_RULE, /Do not describe the face, hair, skin tone or body type/);
});

test("safe_mode: fuera de Producción el retrato sigue al de las fotos del chat; en Producción no cambia", () => {
  const preview = { VERCEL_ENV: "preview", VENICE_PHOTO_SAFE_MODE: "false" };
  assert.equal(photoSafeModeFor(preview), false);
  assert.equal(portraitSafeModeFor(preview), false);
  assert.equal(portraitSafeModeFor({ VERCEL_ENV: "preview" }), true);
  assert.equal(portraitSafeModeFor({ VERCEL_ENV: "preview", VENICE_SAFE_MODE: "false", VENICE_PHOTO_SAFE_MODE: "true" }), true);
  assert.equal(portraitSafeModeFor({ VENICE_PHOTO_SAFE_MODE: "false" }), false);
  // Producción: el retrato sigue VENICE_SAFE_MODE (por defecto activado), aunque las fotos del chat lo desactiven.
  assert.equal(portraitSafeModeFor({ VERCEL_ENV: "production", VENICE_PHOTO_SAFE_MODE: "false" }), true);
  assert.equal(portraitSafeModeFor({ VERCEL_ENV: "production", VENICE_SAFE_MODE: "false" }), false);
});

test("errores: el servicio no disponible se muestra con su texto; el 402 genérico ya no tapa el saldo del proveedor", () => {
  const msg = "El servicio de generación no está disponible en este momento. Inténtalo de nuevo más tarde.";
  assert.equal(publicText(msg, 503), msg);
  // El texto antiguo nombraba al proveedor y acababa en el genérico del 402: así llegaba el código 73d39dbc.
  assert.equal(publicText("La cuenta de Venice no tiene saldo suficiente para esta función.", 402), statusMessage(402));
  assert.equal(statusMessage(402), "No se ha podido completar la acción. Inténtalo de nuevo.");
});
