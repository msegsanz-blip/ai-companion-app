import { test } from "node:test";
import assert from "node:assert/strict";
import { adultGuard, portraitPrompt, videoPrompt, visualReferenceAge } from "../../src/lib/persona.ts";
import { sanitizeScene } from "../../src/lib/safety/scene.ts";

test("edad de referencia visual: 18-22 → 25, 23+ → la real", () => {
  for (const [real, visual] of [[18, 25], [19, 25], [22, 25], [23, 23], [30, 30], [80, 80]]) assert.equal(visualReferenceAge(real), visual);
  assert.equal(visualReferenceAge(17), undefined);
  assert.equal(visualReferenceAge(undefined), undefined);
});
test("los prompts visuales usan la edad visual, nunca la real si es 18-22", () => {
  assert.match(portraitPrompt("Lucy", "morena", 18), /looks 25 years old/);
  assert.doesNotMatch(portraitPrompt("Lucy", "morena", 18), /\b18\b/);
  assert.match(adultGuard(30), /looks 30 years old/);
  assert.doesNotMatch(videoPrompt("waves", 19, { fromChatPhoto: true }), /\d+ years old/);
});
test("el compositor no introduce edades ni términos juveniles no pedidos", () => {
  const r = sanitizeScene("a petite, youthful 18-year-old young girl on a sofa", { request: "una foto en el sofá", appearance: "morena" });
  assert.equal(r.scene, "a woman on a sofa");
  assert.equal(sanitizeScene("a petite woman", { request: "foto", appearance: "bajita y menuda" }).scene, "a petite woman");
  assert.match(sanitizeScene("a schoolgirl in class", { request: "colegiala", appearance: "morena" }).scene, /schoolgirl/);
});
