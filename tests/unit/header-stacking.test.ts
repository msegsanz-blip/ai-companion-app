import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : f.endsWith(".tsx") ? [join(dir, f)] : []));

test("las cabeceras con el menú de la cuenta están por encima del contenido (el menú no queda tapado por las tarjetas)", () => {
  const root = new URL("../../src/app", import.meta.url).pathname;
  // El menú va directo (<AccountMenu>) o dentro de la cabecera de usuario (<UserHeaderActions>: «Mis parejas» + perfil).
  const withMenu = files(root).filter((f) => /<AccountMenu|<UserHeaderActions/.test(readFileSync(f, "utf8")));
  assert.ok(withMenu.length >= 5, `páginas con menú: ${withMenu.length}`);
  for (const f of withMenu) {
    const src = readFileSync(f, "utf8");
    const headers = [...src.matchAll(/<header[^>]*className="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(headers.length > 0, `${f}: sin <header>`);
    for (const cls of headers) {
      // backdrop-blur crea un contexto de apilamiento propio: la cabecera necesita su propio nivel (z-20).
      if (cls.includes("backdrop-blur")) assert.match(cls, /(^|\s)z-20(\s|$)/, `${f}: la cabecera necesita «relative z-20»: ${cls}`);
    }
  }
});
