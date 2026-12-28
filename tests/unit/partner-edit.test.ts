import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

// Editar una pareja: solo nombre y voz. La identidad y el aspecto se fijan al crearla (el E2E partner-edit-e2e.js lo
// prueba de punta a punta; aquí se fija en el código para que no se amplíe por descuido).
test("PATCH /api/partners/[id]: lista blanca de solo nombre y voz; lo demás → immutable_field", () => {
  const route = src("src/app/api/partners/[id]/route.ts");
  assert.match(route, /const EDITABLE = new Set\(\["name", "voiceId"\]\);/);
  assert.match(route, /code: "immutable_field"/);
  assert.match(route, /updatePartner\(session, id, \{ name, voiceId \}\)/);
});

test("updatePartner nunca envía aspecto ni identidad a partner_update", () => {
  const store = src("src/lib/server/store.ts");
  const fn = store.slice(store.indexOf("export async function updatePartner"), store.indexOf("export async function updatePartner") + 700);
  assert.match(fn, /patch: \{ name\?: string; voiceId\?: string \}/);
  assert.match(fn, /p_appearance: null/);
  assert.match(fn, /p_identity: null/);
});

test("«Editar pareja»: sin autofoco y con desplazamiento al formulario", () => {
  const page = src("src/app/parejas/page.tsx");
  const edit = page.slice(page.indexOf("function EditPartner("), page.indexOf("function DeletePartner("));
  assert.doesNotMatch(edit, /autoFocus|\.focus\(/);
  assert.match(edit, /revealWhenStable\(headingRef\.current/);
  assert.ok(edit.includes("La identidad y el aspecto de tu pareja se mantienen desde su creación. Para cambiarlos, tendrás que crear una pareja nueva."));
  assert.doesNotMatch(edit, /IdentityPicker|<textarea/);
});
