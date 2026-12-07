import { test } from "node:test";
import assert from "node:assert/strict";
import { checkSupabaseConfig } from "../../src/lib/supabase/config-check.ts";
import { authErrorMessage, isAuthUnavailable } from "../../src/lib/auth/errors.ts";

// Clave JWT sintética (sin firma válida): solo importa el campo `ref`.
const jwt = (ref: string) => `x.${Buffer.from(JSON.stringify({ iss: "supabase", ref, role: "anon" })).toString("base64url")}.y`;
const REF = "abcdefghijklmnopqrst";

test("URL y clave del mismo proyecto: correcto", () => {
  assert.equal(checkSupabaseConfig(`https://${REF}.supabase.co`, jwt(REF)).ok, true);
});

test("errata en la URL (otro proyecto): se detecta", () => {
  const r = checkSupabaseConfig("https://abcdefghijklmnopqrsx.supabase.co", jwt(REF));
  assert.equal(r.ok, false);
  assert.match(r.problem ?? "", /proyectos distintos/);
});

test("faltan variables o claves sin referencia", () => {
  assert.equal(checkSupabaseConfig(undefined, jwt(REF)).ok, false);
  assert.equal(checkSupabaseConfig(`https://${REF}.supabase.co`, "sb_publishable_xxx").ok, true);
  assert.equal(checkSupabaseConfig("https://auth.example.com", jwt(REF)).ok, true);
});

test("fallo de red o 5xx: mensaje de servicio no disponible, no el genérico", () => {
  const net = { name: "AuthRetryableFetchError", status: 0, message: "fetch failed" };
  assert.equal(isAuthUnavailable(net), true);
  assert.equal(isAuthUnavailable({ status: 500, message: "Error sending magic link email" }), true);
  assert.match(authErrorMessage(net), /no responde/);
  assert.equal(isAuthUnavailable({ status: 400, code: "otp_expired" }), false);
  assert.match(authErrorMessage({ status: 403, code: "otp_expired", message: "Token has expired or is invalid" }), /caducado/);
  assert.match(authErrorMessage({ status: 429, message: "rate limit" }), /demasiados/);
});
