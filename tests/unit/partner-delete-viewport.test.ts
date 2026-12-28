import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

// iOS Safari amplía la página al enfocar un campo de texto de menos de 16 px y no la devuelve al quitarlo: tras eliminar
// una pareja la página quedaba ampliada y con desplazamiento lateral. Los formularios en letra pequeña llevan text-base.
test("«Mis parejas»: los campos de editar y de confirmar la eliminación son de 16 px (text-base)", () => {
  const page = src("src/app/parejas/page.tsx");
  assert.match(page, /const FIELD = "[^"]*\btext-base\b[^"]*"/);
  assert.equal((page.match(/className=\{FIELD\}/g) ?? []).length, 2); // nombre (editar) y confirmación (eliminar)
  // La descripción física ya no se edita (modo lectura): no queda ningún área de texto en la página.
  assert.doesNotMatch(page, /<textarea/);
  // Tras eliminar, se suelta el foco del campo que desaparece (cierra el teclado del móvil).
  assert.match(page, /\(document\.activeElement as HTMLElement \| null\)\?\.blur\(\);\s*onDone\(d\);/);
});

test("/cuenta: el campo de confirmar la eliminación de la cuenta es de 16 px", () => {
  assert.match(src("src/app/cuenta/page.tsx"), /autoCapitalize="characters"[\s\S]*?className="[^"]*\btext-base\b[^"]*"/);
});

test("no se bloquea el zoom del navegador para ocultar el problema", () => {
  const layout = src("src/app/layout.tsx");
  assert.doesNotMatch(layout, /maximumScale|userScalable/);
});
