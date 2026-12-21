import { test } from "node:test";
import assert from "node:assert/strict";
import { decideIdentity, IDENTITY_CHECK_POLICY, IDENTITY_CHECK_SCHEMA, isIdentityVerdict, type IdentityVerdict } from "../../src/lib/safety/identity.ts";
import { videoPrompt } from "../../src/lib/persona.ts";

const v = (comparable: boolean, verdict: IdentityVerdict["verdict"], confidence: IdentityVerdict["confidence"]): IdentityVerdict => ({ comparable, verdict, confidence, differences: [] });

test("identidad: solo «different» con confianza media o alta cuenta como otra persona (reintento)", () => {
  assert.equal(decideIdentity(v(true, "different", "high")), "mismatch");
  assert.equal(decideIdentity(v(true, "different", "medium")), "mismatch");
  assert.equal(decideIdentity(v(true, "different", "low")), "match");
  assert.equal(decideIdentity(v(true, "same", "high")), "match");
  assert.equal(decideIdentity(v(true, "unsure", "medium")), "match");
});

test("identidad: una cara que no se puede comparar (de espaldas, lejos) no es un cambio de persona", () => {
  assert.equal(decideIdentity(v(false, "different", "high")), "not_comparable");
  assert.equal(decideIdentity(v(false, "unsure", "low")), "not_comparable");
});

test("identidad: la política tolera iluminación, peinado, ropa, pose y encuadre y compara solo rasgos estables", () => {
  for (const re of [/lighting/, /hairstyle/, /clothing, nudity or accessories/, /makeup/, /pose, expression/, /framing, crop, distance or camera angle/, /background and setting/, /covered or out of frame/])
    assert.match(IDENTITY_CHECK_POLICY, re);
  for (const re of [/face shape/, /skin tone/, /natural hair colour/, /body build/, /apparent adult age range/, /tattoos, freckles, moles/]) assert.match(IDENTITY_CHECK_POLICY, re);
  assert.match(IDENTITY_CHECK_POLICY, /"different" only if there are clear differences in stable traits/);
  assert.equal(IDENTITY_CHECK_SCHEMA.json_schema.name, "identity_check");
  assert.equal(IDENTITY_CHECK_SCHEMA.json_schema.strict, true);
});

test("identidad: una respuesta inválida no es un veredicto (fail-closed en quien llama)", () => {
  assert.equal(isIdentityVerdict(v(true, "same", "high")), true);
  assert.equal(isIdentityVerdict({ comparable: true, verdict: "maybe", confidence: "high", differences: [] }), false);
  assert.equal(isIdentityVerdict({ comparable: "yes", verdict: "same", confidence: "high", differences: [] }), false);
  assert.equal(isIdentityVerdict({ comparable: true, verdict: "same", confidence: "high" }), false);
  assert.equal(isIdentityVerdict(null), false);
});

test("vídeo desde una imagen de partida (también la generada): continuidad, sin cambio de lugar ni de ropa", () => {
  const p = videoPrompt("walks slowly towards the camera", 29, { fromChatPhoto: true });
  assert.match(p, /^Continue this exact image as one continuous shot\. Walks slowly towards the camera\./);
  assert.match(p, /no change of place or clothes/);
  assert.match(p, /consenting fictional adult/);
});
