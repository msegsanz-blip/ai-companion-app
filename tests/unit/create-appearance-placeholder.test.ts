import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Crear pareja: el ejemplo de «Descripción física» no repite identidad ni edad (ya se eligen en los campos anteriores).
test("crear: el ejemplo de descripción física no menciona género, identidad ni edad", () => {
  const page = readFileSync(new URL("../../src/app/crear/page.tsx", import.meta.url), "utf8");
  const ph = "Ej. Pelo castaño ondulado, ojos verdes, piel ligeramente bronceada, pecas, labios carnosos y una sonrisa cálida.";
  assert.ok(page.includes(`placeholder="${ph}"`));
  assert.doesNotMatch(ph, /mujer|hombre|chica|chico|persona|no binari|años|\d/i);
  assert.match(page, /maxLength=\{MAX_APPEARANCE_LENGTH\}\s+onChange=\{\(e\) => setAppearance\(e\.target\.value\)\}\s+rows=\{5\}/);
});
