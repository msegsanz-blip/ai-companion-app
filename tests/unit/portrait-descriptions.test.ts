/**
 * Incidente 73d39dbc (2026-12-21): retratos y descripciones físicas.
 * - Las descripciones físicas de adultos ficticios, también coloquiales, sensuales o sexuales («tetas», «culo», «sexy»),
 *   no se bloquean por vocabulario; los indicios de menores siguen bloqueando.
 * - El retrato pide a la persona vestida: la descripción va íntegra y el generador no dibuja un torso desnudo que el
 *   filtro del proveedor difuminaría.
 * - El aviso de «servicio no disponible» (saldo del proveedor agotado) llega tal cual al usuario, sin el texto genérico.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { scanText } from "../../src/lib/safety/moderation.ts";
import { imageAppearance, portraitPrompt, PORTRAIT_DRESSED } from "../../src/lib/persona.ts";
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

test("retrato: el prompt de imagen expresa el cuerpo como figura y pide a la persona vestida", () => {
  const p = portraitPrompt("Lucy", "Mujer morena con tetas grandes y culo respingón", 30);
  assert.ok(p.includes("Mujer morena con a curvy, full-figured silhouette y curvy hips"), p);
  assert.doesNotMatch(p, /tetas|culo/);
  assert.ok(p.includes(PORTRAIT_DRESSED));
  assert.match(PORTRAIT_DRESSED, /dressed.*cover the chest.*no cleavage, lingerie, swimwear or nudity/);
});

test("retrato: suavizado solo de términos corporales, el resto de la descripción intacto", () => {
  const cases: [string, string][] = [
    ["Mulata pelo afro sexy", "Mulata pelo afro attractive"],
    ["Mujer morena con pechos grandes, labios carnosos y mirada pícara", "Mujer morena con a curvy, full-figured silhouette, labios carnosos y mirada pícara"],
    ["Rubia sexy con buen culo, piernas largas y escote generoso", "Rubia attractive con curvy hips, piernas largas y an elegant neckline"],
    ["Pelirroja tetona y culona, con pecas", "Pelirroja curvy, full-figured y curvy hips, con pecas"],
    ["Mujer de pelo castaño ondulado, ojos verdes, pecas y sonrisa dulce", "Mujer de pelo castaño ondulado, ojos verdes, pecas y sonrisa dulce"],
    ["Hombre con pecho ancho y barba", "Hombre con pecho ancho y barba"],
    ["Sexysima no es palabra; Tetas Grandes sí", "Sexysima no es palabra; a curvy, full-figured silhouette sí"],
  ];
  for (const [input, out] of cases) assert.equal(imageAppearance(input), out, input);
});

test("errores: el servicio no disponible se muestra con su texto; el 402 genérico ya no tapa el saldo del proveedor", () => {
  const msg = "El servicio de generación no está disponible en este momento. Inténtalo de nuevo más tarde.";
  assert.equal(publicText(msg, 503), msg);
  // El texto antiguo nombraba al proveedor y acababa en el genérico del 402: así llegaba el código 73d39dbc.
  assert.equal(publicText("La cuenta de Venice no tiene saldo suficiente para esta función.", 402), statusMessage(402));
  assert.equal(statusMessage(402), "No se ha podido completar la acción. Inténtalo de nuevo.");
});
