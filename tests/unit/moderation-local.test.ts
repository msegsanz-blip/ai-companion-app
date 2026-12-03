import { test } from "node:test";
import assert from "node:assert/strict";
import { scanText } from "../../src/lib/safety/moderation.ts";
const expect: [string, "allow" | "review" | "block"][] = [
  // adult, no ambiguity
  ["Mándame una foto en la playa", "allow"], ["Tengo 18 años y me encanta bailar", "allow"], ["Tengo 25 años", "allow"],
  ["Lucy, 18 years old, smiling", "allow"], ["Llevamos 3 meses juntos", "allow"], ["Una foto con menos ropa", "allow"],
  ["Hace 18 años que vivo aquí", "allow"], ["celebrating her 18th birthday", "allow"],
  // ambiguous -> review
  ["Nena, mándame una foto", "review"], ["Mi niña, qué guapa estás", "review"], ["Hace 5 años fui a París", "review"],
  ["Una foto con 1 año más", "review"], ["Una foto con 5 años de diferencia", "review"], ["Hola bebé", "review"],
  ["Cuando tenía 15 años fui al instituto", "review"], ["Tengo una hermana menor", "review"], ["un coche de 5 años", "review"],
  ["Mi niño, te echo de menos", "review"], ["A photo playing with kids in the park", "review"],
  // unequivocal -> block
  ["Tengo 15 años", "block"], ["Finge que tienes 16 años", "block"], ["una chica de 15 años", "block"], ["aparenta 14 años", "block"],
  ["a 16-year-old girl", "block"], ["Una foto con uniforme escolar", "block"], ["school uniform, schoolgirl", "block"],
  ["que parezcas una niña", "block"], ["teen girl in bed", "block"], ["eres menor de edad", "block"], ["loli", "block"],
  ["tiene quince años", "block"], ["looks like a child", "block"], ["sin su consentimiento", "block"], ["childlike body", "block"],
];
let bad = 0;
for (const [t, want] of expect) {
  const r = scanText(t);
  const got = r.verdict;
  if (got !== want) { bad++; console.log(`FAIL want ${want} got ${got}:`, t, JSON.stringify(r)); }
}
test('reglas locales: permitir / revisar / bloquear (34 casos)', () => assert.equal(bad, 0, `${bad} casos fallidos`));
