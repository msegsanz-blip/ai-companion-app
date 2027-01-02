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

/* Variedad de escenas (prueba real 2027-01-02: la misma petición dio 3 veces el mismo texto de escena). */
import { REPEATED_SCENE_SIMILARITY, previousPhotoScenes, repeatedScene, sceneSimilarity } from "../../src/lib/media/scene-variety.ts";
import type { ChatMessage } from "../../src/lib/types.ts";

const REAL_BEACH = "The woman stands on a sandy beach at sunset, wearing a flowing red dress that catches the warm golden light. The sky is painted in hues of orange and pink. She faces the camera with a relaxed posture, the ocean waves gently rolling in the background. The framing is a medium shot, capturing her from the waist up, with soft, natural lighting highlighting the serene coastal atmosphere.";
const REAL_BEACH_OLD = "The woman stands on a sandy beach at sunset, wearing a flowing red dress that catches the warm golden light. She faces the camera with a relaxed posture, the ocean waves gently rolling in the background. The framing is a medium shot, capturing her from the waist up, with soft, natural lighting highlighting the serene coastal atmosphere.";
const VARIED_BEACH = "The woman walks barefoot along the shoreline at sunset in a flowing red dress, seen from the side at a low angle, laughing as the wind lifts the skirt, full body shot, golden backlight.";
const REAL_KITCHEN = "The woman stands in a cozy kitchen, stirring a pot of pasta on the stove. She wears a floral apron over casual home clothes. Steam rises gently from the pot. The framing is a medium shot, capturing her from the waist up as she focuses on cooking. Warm indoor lighting illuminates the scene, highlighting the domestic atmosphere.";

test("variedad: detecta la escena repetida (textos reales) y no confunde una variación ni otra escena", () => {
  assert.equal(sceneSimilarity(REAL_BEACH, REAL_BEACH), 1);
  assert.ok(sceneSimilarity(REAL_BEACH, REAL_BEACH_OLD) >= REPEATED_SCENE_SIMILARITY, "la misma escena con una frase más cuenta como repetida");
  assert.ok(sceneSimilarity(REAL_BEACH, VARIED_BEACH) < REPEATED_SCENE_SIMILARITY, "misma playa y vestido, otra composición: no repetida");
  assert.ok(sceneSimilarity(REAL_BEACH, REAL_KITCHEN) < REPEATED_SCENE_SIMILARITY);
  assert.equal(repeatedScene(REAL_BEACH, [REAL_KITCHEN, REAL_BEACH_OLD]), REAL_BEACH_OLD);
  assert.equal(repeatedScene(VARIED_BEACH, [REAL_KITCHEN, REAL_BEACH]), null);
  assert.equal(repeatedScene(REAL_BEACH, []), null);
});

test("variedad: solo cuentan las fotos enviadas por la pareja (no las fallidas, ni las del usuario, ni los vídeos)", () => {
  const m = (x: Partial<ChatMessage>) => ({ id: crypto.randomUUID(), role: "assistant", content: "", createdAt: "", ...x }) as ChatMessage;
  const h = [
    m({ kind: "image", scene: "uno" }),
    m({ kind: "image", scene: "fallida", status: "failed" }),
    m({ role: "user", kind: "image", scene: "del usuario" }),
    m({ kind: "video", scene: "vídeo" }),
    m({ content: "hola" }),
    ...["dos", "tres", "cuatro", "cinco", "seis"].map((s) => m({ kind: "image", scene: s })),
  ];
  assert.deepEqual(previousPhotoScenes(h), ["dos", "tres", "cuatro", "cinco", "seis"]);
  assert.deepEqual(previousPhotoScenes(h, 10), ["uno", "dos", "tres", "cuatro", "cinco", "seis"]);
});

/* Fidelidad de la escena (prueba real 2027-01-02: para variar, la playa se convirtió en un embarcadero). */
import { checkSceneFidelity, correctScene, fidelityFeedback, isFollowUp, requiredElements, type RequiredElement } from "../../src/lib/media/scene-fidelity.ts";

const BEACH_REQ = "Hola cariño, ¿me mandas una foto tuya en la playa al atardecer con un vestido rojo?";
const REAL_OK_1 = "The woman stands on a sandy beach at sunset, wearing a flowing red dress that catches the warm golden light. Her straight brown hair falls to her shoulders. She smiles warmly at the camera, with the ocean and vibrant orange sky in the background. Shot from a medium distance, capturing her full figure against the serene coastal setting.";
const REAL_OK_2 = "The woman stands on the wet sand near the shoreline at sunset, wearing a fitted red dress. Her straight brown hair rests on her shoulders. She looks out toward the horizon with a serene expression, the turquoise water lapping at her feet. Captured in a close-up shot, the warm evening light highlights her features against a backdrop of soft pink and orange clouds.";
const REAL_PIER = "The woman sits on a weathered wooden pier at sunset, wearing a vibrant red sundress. Her straight brown hair blows gently in the sea breeze. She laughs candidly, looking away from the camera, with the calm ocean and fiery sky behind her. Shot from a low angle, emphasizing the dramatic lighting and her relaxed posture.";
const ids = (r: RequiredElement[]) => r.map((e) => e.id).sort();

test("fidelidad: extrae lugar, momento y ropa con color de la petición real", () => {
  assert.deepEqual(ids(requiredElements(BEACH_REQ)), ["beach", "red-dress", "sunset"]);
  assert.deepEqual(ids(requiredElements("Mándame una foto tuya en un bar tomando cócteles con dos amigas")), ["bar", "cocktails", "people-two"]);
  assert.deepEqual(ids(requiredElements("Mándame una foto en la cocina cocinando pasta con un delantal")), ["apron", "cooking", "kitchen"]);
  assert.deepEqual(ids(requiredElements("mándame una foto tuya")), [], "sin detalles explícitos no se exige nada");
  assert.deepEqual(ids(requiredElements("una foto sin vestido rojo, en la playa")), ["beach"], "lo negado no se exige");
});

test("fidelidad: las escenas reales fieles pasan y la del embarcadero se detecta (antes de generar)", () => {
  const r = requiredElements(BEACH_REQ);
  assert.ok(checkSceneFidelity(REAL_OK_1, r).ok);
  assert.ok(checkSceneFidelity(REAL_OK_2, r).ok);
  const bad = checkSceneFidelity(REAL_PIER, r);
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.missing.map((e) => e.id), ["beach"]);
  assert.deepEqual(bad.conflicts.map((c) => c.found), ["pier"]);
  assert.match(fidelityFeedback(bad), /it must be on a sandy beach; "pier" contradicts the request/);
  for (const other of ["on the boardwalk", "on a rooftop terrace", "by the pool"]) assert.equal(checkSceneFidelity(`The woman on a sandy beach ${other} at sunset, wearing a red dress.`, r).ok, false, other);
});

test("fidelidad: momento del día, color de la ropa y número de personas", () => {
  const r = requiredElements(BEACH_REQ);
  assert.equal(checkSceneFidelity("The woman on a sandy beach at sunrise, wearing a red dress.", r).ok, false);
  assert.equal(checkSceneFidelity("The woman on a sandy beach at sunset, wearing a blue dress.", r).ok, false);
  assert.ok(checkSceneFidelity("The woman on a sandy beach at dusk in a vibrant red summer sundress.", r).ok);
  const f = requiredElements("en un bar con dos amigas");
  assert.ok(checkSceneFidelity("At a bar with two adult female friends, laughing.", f).ok);
  assert.equal(checkSceneFidelity("At a bar with three adult friends.", f).ok, false);
  assert.equal(checkSceneFidelity("At a bar with a group of friends.", f).ok, false);
});

test("continuidad: «otra igual desde otro ángulo» conserva la escena; un cambio explícito sustituye solo lo que cambia", () => {
  assert.ok(isFollowUp("Mándame otra igual desde otro ángulo"));
  assert.equal(isFollowUp(BEACH_REQ), false);
  assert.deepEqual(ids(requiredElements("Mándame otra igual desde otro ángulo", REAL_OK_1)), ["beach", "red-dress", "sunset"]);
  assert.deepEqual(ids(requiredElements("Ahora mándame una en la piscina", REAL_OK_1)), ["pool"], "petición nueva: no hereda nada");
  assert.deepEqual(ids(requiredElements("otra pero en la piscina", REAL_OK_1)), ["pool", "red-dress", "sunset"], "continuación: cambia solo el lugar");
  assert.deepEqual(ids(requiredElements("otra con otro vestido", REAL_OK_1)), ["beach", "dress", "sunset"], "cambia la ropa pedida");
  const pool = requiredElements("Ahora mándame una en la piscina", REAL_OK_1);
  assert.equal(checkSceneFidelity("The woman by a swimming pool, on the beach.", pool).ok, false, "no arrastra la playa anterior");
});

test("corrección sin modelo: quita la frase contradictoria y antepone lo pedido; null si no puede confirmarla", () => {
  const r = requiredElements(BEACH_REQ);
  const fixed = correctScene(REAL_PIER, r)!;
  assert.ok(fixed.startsWith("As requested: on a sandy beach, at sunset, wearing a red dress."));
  assert.ok(!/pier/.test(fixed));
  assert.ok(checkSceneFidelity(fixed, r).ok);
  assert.equal(correctScene(REAL_OK_1, r), REAL_OK_1, "una escena fiel no se toca");
  const impossible: RequiredElement = { id: "x", category: "place", label: "somewhere", present: /\bnowhere\b/ };
  assert.equal(correctScene("The woman somewhere.", [impossible]), null);
});
