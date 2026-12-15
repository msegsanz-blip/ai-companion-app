import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("cabecera con sesión: solo «Mis parejas» (a /parejas) y el icono de perfil; sin «Entrar» ni «Crear mi pareja»", () => {
  const actions = src("src/components/kascai/landing-header-actions.tsx");
  assert.match(actions, /signedIn \? <UserHeaderActions \/> : <VisitorActions \/>/);
  assert.doesNotMatch(actions, />\s*Entrar\s*</);
  assert.doesNotMatch(actions, /Crear mi pareja/);
  const user = src("src/components/kascai/user-header-actions.tsx");
  assert.match(user, /href="\/parejas"/);
  assert.match(user, />\s*Mis parejas\s*</);
  assert.match(user, /<AccountMenu /);
  // Las páginas internas usan la misma cabecera (y ya no «Ir al chat» en su lugar).
  for (const page of ["src/app/cuenta/page.tsx", "src/app/planes/plans-client.tsx", "src/app/crear/page.tsx"]) {
    assert.match(src(page), /<UserHeaderActions \/>/, page);
    assert.doesNotMatch(src(page), /<AccountMenu \/>/, page);
  }
});

test("portada con sesión: las llamadas principales llevan a «Mis parejas», nunca a un aviso de límite", () => {
  const landing = src("src/app/landing.tsx");
  assert.equal((landing.match(/href=\{signedIn \? "\/parejas" : "\/crear"\}/g) ?? []).length, 2);
});

test("menú de perfil: se dibuja desde el primer fotograma con cuentas y explica la sesión caducada", () => {
  const menu = src("src/components/kascai/account-menu.tsx");
  assert.match(menu, /const ACCOUNTS = Boolean\(process\.env\.NEXT_PUBLIC_SUPABASE_URL\)/);
  assert.match(menu, /useState\(!ACCOUNTS\)/);
  assert.doesNotMatch(menu, /if \(!account\) return null/);
  assert.match(menu, /r\.status === 401\) return setExpired\(true\)/);
  assert.match(menu, /Tu sesión ha caducado/);
  assert.match(menu, /href="\/acceder\?modo=entrar"/);
});

test("«Mis parejas»: contador «N de M» del servidor, sin avisos de límite; sin parejas abre /crear", () => {
  const page = src("src/app/parejas/page.tsx");
  assert.match(page, /data-testid="partners-count"/);
  // N = parejas activas; M = parejas del plan vigente (planLimit del servidor), sin valores fijos.
  assert.match(page, /· \{activeCount\} de \{data\.planLimit\}/);
  assert.doesNotMatch(page, /Has alcanzado el máximo|Con Basic puedes tener 2/);
  assert.match(page, /if \(!d\.partners\.length\) return router\.replace\("\/crear"\)/);
  assert.match(page, /data\.canCreate === "allowed" \?/);
});

test("/crear con el plan completo: aviso contextual con «Ir a Mis parejas» y «Ver planes» en ambos casos", () => {
  const crear = src("src/app/crear/page.tsx");
  const block = crear.slice(crear.indexOf("{checked && noSlot && ("), crear.indexOf("{checked && existing && !replacing && ("));
  assert.equal((block.match(/Ir a Mis parejas/g) ?? []).length, 2);
  assert.equal((block.match(/Ver planes/g) ?? []).length, 2);
  assert.doesNotMatch(block, /primero tendrás que eliminar/);
});
