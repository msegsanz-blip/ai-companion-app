import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("tras el acceso (correo y Google) el servidor decide /parejas o /crear, nunca /chat", () => {
  const post = src("src/lib/auth/post-login.ts");
  assert.match(post, /Promise<"\/crear" \| "\/parejas">/);
  assert.match(post, /\? "\/parejas" : "\/crear"/);
  assert.doesNotMatch(post, /"\/chat"/);
  // Google: el callback usa el mismo destino; correo: /api/auth/verify también (afterLogin).
  assert.match(src("src/app/auth/callback/route.ts"), /afterLogin\(/);
  assert.match(src("src/app/api/auth/verify/route.ts"), /afterLogin\(/);
  const cont = src("src/app/auth/continue/route.ts");
  assert.match(cont, /\? "\/parejas" : "\/crear"/);
  assert.doesNotMatch(cont, /"\/chat"/);
  // El formulario solo acepta los dos destinos posibles (ni next= ni el último chat).
  const form = src("src/app/acceder/access-form.tsx");
  assert.match(form, /data\.next === "\/parejas" \? "\/parejas" : "\/crear"/);
  assert.doesNotMatch(form, /searchParams\.get\("next"\)|location\.replace\([^)]*\/chat/);
});

test("con cuenta, /chat solo abre una pareja indicada (?p=); sin ella va a «Mis parejas» y no usa la última recordada", () => {
  const chat = src("src/app/chat/page.tsx");
  assert.match(chat, /const ACCOUNTS = Boolean\(process\.env\.NEXT_PUBLIC_SUPABASE_URL\)/);
  assert.match(chat, /if \(ACCOUNTS && !fromUrl\) \{\s*router\.replace\("\/parejas"\);/);
  assert.match(chat, /load\(fromUrl \?\? \(ACCOUNTS \? null : lastPartner\(\)\)\)/);
  // Enlace a una pareja que no existe o no es suya: «Mis parejas», no la propuesta del servidor.
  assert.match(chat, /if \(ACCOUNTS && wanted && e instanceof ApiError && e\.code === "partner_not_found"\) return router\.replace\("\/parejas"\)/);
});

test("al cerrar sesión se olvida la última pareja del navegador", () => {
  const menu = src("src/components/kascai/account-menu.tsx");
  assert.match(menu, /forgetPartner\(\);\s*\/\/ Navegación completa/);
  assert.match(src("src/lib/client/api.ts"), /export function forgetPartner\(\) \{[\s\S]*?localStorage\.removeItem\(LAST_PARTNER_KEY\)/);
});

test("la app instalada empieza en «Mis parejas» dentro del navegador habitual", () => {
  const m = src("src/app/manifest.ts");
  assert.match(m, /start_url: "\/parejas"/);
  assert.match(m, /display: "browser"/);
});

test("/api/companion: una pareja pedida con un identificador inválido no se sustituye por la más reciente", () => {
  const route = src("src/app/api/companion/route.ts");
  assert.match(route, /const chosen = wanted\s*\? isUuid\(wanted\) \? partners\.partners\.find\(\(p\) => p\.id === wanted\) : undefined/);
  assert.match(route, /if \(wanted && !chosen\) return badRequest\("Pareja no encontrada\.", 404, \{ code: "partner_not_found"/);
});

test("los botones que iban a «/chat» sin pareja ahora dicen «Ir a Mis parejas» y enlazan a /parejas", () => {
  const nf = src("src/app/not-found.tsx");
  assert.match(nf, /href="\/parejas"[^>]*>\s*Ir a Mis parejas\s*</);
  assert.doesNotMatch(nf, /Ir a mi chat|href="\/chat"/);
  const planes = src("src/app/planes/plans-client.tsx");
  assert.equal((planes.match(/href="\/parejas"[^>]*>\s*Ir a Mis parejas\s*</g) ?? []).length, 1);
  // Tras pagar: «Volver al chat» solo con una petición guardada, y siempre a esa pareja (?p=), nunca a /chat a secas.
  assert.match(planes, /href=\{back \?\? "\/parejas"\}/);
  assert.match(planes, /setBack\(`\/chat\?p=\$\{encodeURIComponent\(d\.partnerId\)\}`\)/);
  assert.doesNotMatch(planes, /Seguir conversando|href="\/chat"/);
});
