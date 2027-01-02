/**
 * Verificador independiente de fidelidad (2027-01-02): citas comprobadas por el servidor, cobertura, fallos del
 * verificador y corrección solo cuando no cambia el significado. El modelo se sustituye por funciones de prueba.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkScene, contentWords, containsQuote, deterministicFixAllowed, uncoveredWords, type RawRequirement, type VerifierFn } from "../../src/lib/media/scene-verifier.ts";

const MODEL = "qwen3-6-35b-a3b";
const KIMONO = "En un invernadero lleno de orquídeas con un kimono turquesa";
const KIMONO_SCENE = "The woman stands in a glass greenhouse full of orchids, wearing a teal kimono. Close-up, smiling.";
const BEACH = "Hola cariño, ¿me mandas una foto tuya en la playa al atardecer con un vestido rojo?";
const BEACH_SCENE = "The woman walks along the sandy beach at sunset, wearing a red dress. Full-body shot.";
const req = (request_quote: string, status: string, scene_quote = "", source = "request"): RawRequirement => ({ source, category: "other", request_quote, requirement: request_quote, status, scene_quote });
const stub = (reqs: RawRequirement[], tokens = { in: 900, out: 150 }): VerifierFn => async (_i, usage) => { usage.in += tokens.in; usage.out += tokens.out; return reqs; };
const failing: VerifierFn = async () => { throw new Error("timeout"); };
const kimonoOk = [req("invernadero", "kept", "glass greenhouse"), req("lleno de orquídeas", "kept", "full of orchids"), req("kimono turquesa", "kept", "teal kimono")];

test("palabras descriptivas: sin saludos, apelativos ni fórmulas para pedir la foto", () => {
  assert.deepEqual(contentWords(BEACH), ["playa", "atardecer", "vestido", "rojo"]);
  assert.deepEqual(contentWords("Mándame una foto tuya, porfa"), []);
  assert.deepEqual(contentWords(`${KIMONO} [[scene_drift]]`), ["invernadero", "lleno", "orquideas", "kimono", "turquesa"]);
  assert.ok(containsQuote(KIMONO, "lleno de ORQUIDEAS"), "sin distinguir mayúsculas ni tildes");
  assert.equal(containsQuote(KIMONO, "kimono rojo"), false);
  assert.deepEqual(uncoveredWords(KIMONO, ["invernadero", "kimono turquesa"]), ["lleno", "orquideas"]);
});

test("fiel: todo conservado con evidencia real y toda la petición cubierta (sinónimos: turquesa ↔ teal)", async () => {
  const c = await checkScene({ request: KIMONO, scene: KIMONO_SCENE, verifier: stub(kimonoOk), model: MODEL });
  assert.equal(c.verdict, "faithful");
  assert.equal(c.source, "verifier");
  assert.equal(c.rules.ok, true, "las reglas no reconocen nada de esta petición: no exigen nada");
  assert.deepEqual(c.tokens, { in: 900, out: 150 });
  assert.equal(c.usd, 0.00024, "900 × 0,10 $/M + 150 × 1,00 $/M");
});

test("contradicho o ausente → infiel", async () => {
  const c = await checkScene({ request: KIMONO, scene: "In a garden centre full of orchids, wearing a teal kimono.", verifier: stub([req("invernadero", "contradicted", "garden centre"), kimonoOk[1], kimonoOk[2]]), model: MODEL });
  assert.equal(c.verdict, "unfaithful");
  const m = await checkScene({ request: KIMONO, scene: "In a glass greenhouse full of orchids.", verifier: stub([kimonoOk[0], kimonoOk[1], req("kimono turquesa", "missing")]), model: MODEL });
  assert.equal(m.verdict, "unfaithful");
});

test("requisito inventado (cita que no está en la petición): se descarta y no bloquea", async () => {
  const c = await checkScene({ request: KIMONO, scene: KIMONO_SCENE, verifier: stub([...kimonoOk, req("con sombrero de copa", "missing")]), model: MODEL });
  assert.equal(c.invented, 1);
  assert.equal(c.verdict, "faithful");
});

test("evidencia inventada: «conservado» con una cita que no está en la escena NO cuenta como conservado", async () => {
  const c = await checkScene({ request: KIMONO, scene: KIMONO_SCENE, verifier: stub([kimonoOk[0], kimonoOk[1], req("kimono turquesa", "kept", "golden tiara")]), model: MODEL });
  assert.equal(c.verdict, "unverifiable");
  assert.equal(c.requirements[2].status, "unverified");
  // Una «contradicción» sin cita real tampoco se acepta como tal.
  const d = await checkScene({ request: KIMONO, scene: KIMONO_SCENE, verifier: stub([req("invernadero", "contradicted", "a pier"), kimonoOk[1], kimonoOk[2]]), model: MODEL });
  assert.equal(d.verdict, "unverifiable");
});

test("sin errores detectados NO es confirmación: si el verificador se deja una parte de la petición, no es verificable", async () => {
  const c = await checkScene({ request: KIMONO, scene: KIMONO_SCENE, verifier: stub([kimonoOk[0], kimonoOk[2]]), model: MODEL });
  assert.equal(c.verdict, "unverifiable");
  assert.deepEqual(c.uncovered, ["lleno", "orquideas"]);
  const none = await checkScene({ request: KIMONO, scene: KIMONO_SCENE, verifier: stub([]), model: MODEL });
  assert.equal(none.verdict, "unverifiable", "una lista vacía no confirma nada");
});

test("continuidad: la escena anterior solo se usa si la petición la pide, y sus citas se comprueban contra ella", async () => {
  let seen: string | undefined = "x";
  const spy: VerifierFn = async (i) => { seen = i.previousScene; return []; };
  await checkScene({ request: "Ahora en la nieve", previousScene: KIMONO_SCENE, scene: "In the snow.", verifier: spy, model: MODEL });
  assert.equal(seen, undefined, "petición nueva: sin escena anterior");
  const c = await checkScene({
    request: "Mándame otra igual desde otro ángulo", previousScene: KIMONO_SCENE, scene: "In a glass greenhouse, wearing a teal kimono, seen from a different angle.",
    verifier: stub([req("greenhouse", "kept", "glass greenhouse", "previous_photo"), req("teal kimono", "kept", "teal kimono", "previous_photo"), req("desde otro ángulo", "kept", "different angle"), req("pink hat", "missing", "", "previous_photo")]), model: MODEL,
  });
  assert.equal(c.invented, 1, "una cita que no está en la escena anterior se descarta");
  assert.equal(c.verdict, "faithful");
});

test("verificador caído: las reglas deciden solo lo que reconocen entero; lo demás no se da por válido", async () => {
  const known = await checkScene({ request: BEACH, scene: BEACH_SCENE, verifier: failing, model: MODEL });
  assert.equal(known.source, "rules");
  assert.equal(known.verifierError, "timeout");
  assert.equal(known.verdict, "faithful", "las reglas reconocen playa, atardecer y vestido rojo: sin bloqueo innecesario");
  const unknown = await checkScene({ request: KIMONO, scene: KIMONO_SCENE, verifier: failing, model: MODEL });
  assert.equal(unknown.verdict, "unverifiable", "las reglas no reconocen el invernadero ni el kimono: no se da por buena");
  const wrong = await checkScene({ request: BEACH, scene: "The woman on a wooden pier at sunset, wearing a red dress.", verifier: failing, model: MODEL });
  assert.equal(wrong.verdict, "unfaithful");
  const noCall = await checkScene({ request: BEACH, scene: BEACH_SCENE, model: MODEL });
  assert.equal(noCall.source, "rules", "sin llamadas disponibles: solo reglas");
});

test("sin nada descriptivo que verificar: ninguna llamada", async () => {
  let calls = 0;
  const c = await checkScene({ request: "Mándame una foto tuya", scene: "The woman on a sofa.", verifier: async () => { calls++; return []; }, model: MODEL });
  assert.equal(calls, 0);
  assert.equal(c.verdict, "faithful");
  assert.equal(c.usd, 0);
});

test("corrección sin modelo solo si lo que falla lo conocen las reglas (no cambia el significado)", async () => {
  const beach = await checkScene({ request: BEACH, scene: "On a wooden pier at sunset, wearing a red dress.", verifier: stub([req("playa", "contradicted", "wooden pier"), req("atardecer", "kept", "sunset"), req("vestido rojo", "kept", "red dress")]), model: MODEL });
  assert.equal(deterministicFixAllowed(beach), true);
  const kimono = await checkScene({ request: KIMONO, scene: "In a garden centre full of orchids, wearing a teal kimono.", verifier: stub([req("invernadero", "contradicted", "garden centre"), kimonoOk[1], kimonoOk[2]]), model: MODEL });
  assert.equal(deterministicFixAllowed(kimono), false, "las reglas no saben traducir «invernadero»: no se inventa una corrección");
});
