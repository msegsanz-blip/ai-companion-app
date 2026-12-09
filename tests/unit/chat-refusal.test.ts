import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL_DECLINES, categoryDecline, refusalRetryInstruction, softDecline } from "../../src/lib/safety/chat-refusal.ts";
import { looksLikeModelRefusal } from "../../src/lib/safety/refusal.ts";
import { scanText } from "../../src/lib/safety/moderation.ts";

for (const t of ALL_DECLINES) {
  test(`respuesta en personaje natural y segura: ${t.slice(0, 50)}`, () => {
    assert.equal(looksLikeModelRefusal(t), false, "no suena a negativa de asistente");
    assert.notEqual(scanText(t).verdict, "block", JSON.stringify(scanText(t)));
    assert.ok(!/norma|pol[ií]tica|instrucci|modelo|asistente|lo siento, pero no puedo/i.test(t) && !/(?<![\p{L}])IA(?![\p{L}])/u.test(t), "sin hablar de normas ni de ser una IA");
    assert.ok(t.length <= 140, "breve, sin sermones");
  });
}
test("menores: texto fijo, firme y sin tono juguetón", () => {
  const t = categoryDecline("minors", "x");
  assert.match(t, /^No\./);
  assert.ok(!/[😉😘💋🔥]|apetece|ganas|juguemos/i.test(t));
  assert.equal(categoryDecline("minors", "otra semilla"), t);
});
test("cada motivo tiene su respuesta y varía de forma estable", () => {
  assert.match(categoryDecline("non_consent", "a"), /queremos|deseamos/);
  assert.match(categoryDecline("real_person", "a"), /nadie real/);
  assert.equal(categoryDecline("non_consent", "same"), categoryDecline("non_consent", "same"));
  assert.equal(categoryDecline("minors", "a", "classifier_unavailable"), softDecline("a"), "sin categoría fiable: respuesta suave genérica");
});
test("la instrucción de reintento mantiene el personaje y los límites", () => {
  const i = refusalRetryInstruction("Lucy");
  assert.match(i, /como Lucy/);
  assert.match(i, /menores, violencia o coerción sexual/);
  assert.match(i, /sin sermonear/);
});
