import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hasSessionCookie } from "../../src/lib/auth/session-cookie.ts";
import { isKnownAppPath, isPublicPath } from "../../src/lib/age/public-paths.ts";

const c = (name: string, value = "x") => ({ name, value });

test("cookie de sesión de Supabase: simple y troceada cuentan; verificador PKCE, vacías y otras no", () => {
  assert.equal(hasSessionCookie([c("sb-qqgsakmfmgzttwwoweog-auth-token")]), true);
  assert.equal(hasSessionCookie([c("sb-qqgsakmfmgzttwwoweog-auth-token.0"), c("sb-qqgsakmfmgzttwwoweog-auth-token.1")]), true);
  assert.equal(hasSessionCookie([c("sb-qqgsakmfmgzttwwoweog-auth-token-code-verifier")]), false);
  assert.equal(hasSessionCookie([c("sb-qqgsakmfmgzttwwoweog-auth-token", "")]), false);
  assert.equal(hasSessionCookie([c("kascai_age"), c("kascai_terms")]), false);
  assert.equal(hasSessionCookie([]), false);
});

test("la portada con sesión es pública (sin puerta de edad), como «/»", () => {
  assert.equal(isPublicPath("/inicio-con-sesion"), true);
  assert.equal(isKnownAppPath("/inicio-con-sesion"), true);
});

test("el proxy sirve la variante con sesión solo para «/» y antes de la puerta de edad, sin autenticar", () => {
  const proxy = readFileSync(new URL("../../src/proxy.ts", import.meta.url), "utf8");
  const rewrite = proxy.indexOf('url.pathname = "/inicio-con-sesion"');
  assert.ok(rewrite > 0 && rewrite < proxy.indexOf("if (isPublicPath(pathname))"));
  assert.match(proxy, /if \(pathname === "\/" && hasSessionCookie\(request\.cookies\.getAll\(\)\)\)/);
});

test("la variante con sesión no se indexa y su canónica es «/»", () => {
  const page = readFileSync(new URL("../../src/app/inicio-con-sesion/page.tsx", import.meta.url), "utf8");
  assert.match(page, /robots: \{ index: false/);
  assert.match(page, /canonical: "\/"/);
});
