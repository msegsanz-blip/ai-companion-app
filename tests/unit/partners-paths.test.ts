import { test } from "node:test";
import assert from "node:assert/strict";
import { isAccountRequiredPath, safeNext } from "../../src/lib/auth/config.ts";

test("«Mis parejas» exige cuenta y es un destino válido tras iniciar sesión", () => {
  assert.equal(isAccountRequiredPath("/parejas"), true);
  assert.equal(isAccountRequiredPath("/api/partners"), true);
  assert.equal(isAccountRequiredPath("/api/partners/00000000-0000-4000-8000-000000000000"), true);
  assert.equal(safeNext("/parejas"), "/parejas");
  assert.equal(safeNext("/parejas/../admin"), null);
});
