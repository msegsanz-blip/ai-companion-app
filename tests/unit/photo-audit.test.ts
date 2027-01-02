/**
 * Auditoría de fotos (2027-01-02): fotos repetidas o que no cumplen la petición y descartes por posible menor.
 * - El prompt de la foto empieza por la escena pedida; el retrato es solo referencia de identidad (no se copian su pose,
 *   fondo, ropa, encuadre ni luz).
 * - Todas las personas de la imagen, no solo la pareja, son adultas; sin menores en ninguna parte, tampoco al fondo.
 * - Huella perceptiva para detectar una foto casi igual que el retrato o la foto anterior (reintento único).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import crypto from "node:crypto";
import { EVERYONE_ADULT, REFERENCE_IDENTITY_ONLY, adultGuard, photoPrompt } from "../../src/lib/persona.ts";
import { NEAR_DUPLICATE_BITS, dHash, hammingDistance, nearestDistance } from "../../src/lib/media/similarity.ts";

test("prompt de la foto: la escena pedida va primero y el retrato solo aporta la identidad", () => {
  const p = photoPrompt("the woman on a sunny beach at sunset, wearing a red summer dress", "Mujer de pelo castaño", 10000, 31);
  assert.ok(p.startsWith("New photo: the woman on a sunny beach at sunset, wearing a red summer dress."));
  assert.ok(p.includes(REFERENCE_IDENTITY_ONLY));
  assert.match(REFERENCE_IDENTITY_ONLY, /ONLY for the person's identity/);
  assert.match(REFERENCE_IDENTITY_ONLY, /Do not copy or reuse its pose, background, setting, clothing, framing, camera angle or lighting/);
});

test("prompt de la foto: todas las personas son adultas, sin menores en ninguna parte (protección reforzada, no relajada)", () => {
  const p = photoPrompt("the woman at a bar with friends", "Mujer de pelo castaño", 10000, 20);
  assert.ok(p.includes(EVERYONE_ADULT));
  assert.match(EVERYONE_ADULT, /Everyone in the image is a clearly adult person/);
  assert.match(EVERYONE_ADULT, /no children, teenagers or minors anywhere in the image, including the background/);
  // La garantía de edad de la pareja sigue: 18-22 años se representan con referencia visual de 25.
  assert.ok(p.includes(adultGuard(20)));
  assert.match(p, /looks 25 years old/);
});

test("prompt de la foto con límite de 1.500 caracteres: la escena, la identidad y las reglas de edad no se recortan", () => {
  const p = photoPrompt("scene ".repeat(300), "descripción ".repeat(300), 1500, 30);
  assert.ok(p.length <= 1500);
  assert.ok(p.startsWith("New photo: scene"));
  assert.ok(p.includes(REFERENCE_IDENTITY_ONLY));
  assert.ok(p.includes(EVERYONE_ADULT));
  assert.ok(p.includes(adultGuard(30)));
});

const blocks = () => sharp(crypto.randomBytes(72), { raw: { width: 9, height: 8, channels: 1 } }).resize(864, 1152, { kernel: "nearest" }).webp().toBuffer();

test("huella perceptiva: una copia recodificada o apenas retocada es casi igual; otra imagen, no", async () => {
  const a = await blocks();
  const recoded = await sharp(a).jpeg({ quality: 55 }).toBuffer();
  const brighter = await sharp(a).modulate({ brightness: 1.1 }).toBuffer();
  const other = await blocks();
  const h = await dHash(a);
  assert.ok(hammingDistance(h, await dHash(recoded)) <= NEAR_DUPLICATE_BITS);
  assert.ok(hammingDistance(h, await dHash(brighter)) <= NEAR_DUPLICATE_BITS);
  assert.ok(hammingDistance(h, await dHash(other)) > NEAR_DUPLICATE_BITS);
  assert.equal(await nearestDistance(a, []), null);
  assert.equal(await nearestDistance(a, [other, recoded]), hammingDistance(h, await dHash(recoded)));
});

test("huella perceptiva: la misma imagen reflejada o desplazada ya no cuenta como duplicado", async () => {
  // Gradiente horizontal con una franja: estructura clara (como una foto), no ruido.
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="864" height="1152"><defs><linearGradient id="g"><stop offset="0" stop-color="#111"/><stop offset="1" stop-color="#eee"/></linearGradient></defs><rect width="864" height="1152" fill="url(#g)"/><rect x="200" y="300" width="180" height="600" fill="#555"/></svg>');
  const a = await sharp(svg).webp().toBuffer();
  const mirrored = await sharp(a).flop().toBuffer();
  assert.ok(hammingDistance(await dHash(a), await dHash(mirrored)) > NEAR_DUPLICATE_BITS);
});
