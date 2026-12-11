import { test } from "node:test";
import assert from "node:assert/strict";
import { deploymentMode } from "../../src/lib/deployment.ts";
import { isSameOriginRequest, needsOriginCheck } from "../../src/lib/request-origin.ts";
import { safeEqual } from "../../src/lib/age/token.ts";

const FULL = { NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "a", SUPABASE_SERVICE_ROLE_KEY: "s" };

test("modo de despliegue: Supabase completo → supabase (en Vercel o fuera)", () => {
  assert.equal(deploymentMode(FULL), "supabase");
  assert.equal(deploymentMode({ ...FULL, VERCEL_ENV: "preview" }), "supabase");
});
test("modo de despliegue: sin nada y fuera de Vercel → local (desarrollo)", () => {
  assert.equal(deploymentMode({}), "local");
});
test("modo de despliegue: Vercel sin Supabase → misconfigured (nunca local)", () => {
  for (const env of ["preview", "production", "development"]) assert.equal(deploymentMode({ VERCEL_ENV: env }), "misconfigured");
});
test("modo de despliegue: configuración incompleta → misconfigured, también fuera de Vercel", () => {
  for (const k of Object.keys(FULL)) {
    const env: Record<string, string> = { ...FULL };
    delete env[k];
    assert.equal(deploymentMode(env), "misconfigured", `falta ${k}`);
    assert.equal(deploymentMode({ ...env, VERCEL_ENV: "preview" }), "misconfigured");
  }
  assert.equal(deploymentMode({ NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co" }), "misconfigured");
});

test("origen: se comprueban POST/PUT/PATCH/DELETE de /api salvo el webhook de Stripe", () => {
  for (const m of ["POST", "PUT", "PATCH", "DELETE", "post"]) assert.equal(needsOriginCheck(m, "/api/chat"), true, m);
  for (const m of ["GET", "HEAD", "OPTIONS"]) assert.equal(needsOriginCheck(m, "/api/chat"), false, m);
  assert.equal(needsOriginCheck("POST", "/api/stripe/webhook"), false);
  assert.equal(needsOriginCheck("POST", "/crear"), false);
  for (const p of ["/api/chat/photo", "/api/chat/video", "/api/media/unlock", "/api/billing/checkout", "/api/auth/verify", "/api/verificar-edad", "/api/companion/portrait"]) {
    assert.equal(needsOriginCheck("POST", p), true, p);
  }
});
const h = (o: Record<string, string>) => new Headers(o);
test("origen: mismo host → permitido; otro host, 'null' o URL inválida → rechazado", () => {
  assert.equal(isSameOriginRequest(h({ origin: "https://kascai.app", host: "kascai.app" })), true);
  assert.equal(isSameOriginRequest(h({ origin: "http://localhost:3100", host: "localhost:3100" })), true);
  assert.equal(isSameOriginRequest(h({ origin: "https://app.vercel.app", host: "internal", "x-forwarded-host": "app.vercel.app" })), true);
  assert.equal(isSameOriginRequest(h({ origin: "https://evil.example", host: "kascai.app" })), false);
  assert.equal(isSameOriginRequest(h({ origin: "https://kascai.app.evil.example", host: "kascai.app" })), false);
  assert.equal(isSameOriginRequest(h({ origin: "null", host: "kascai.app", "sec-fetch-site": "same-origin" })), false);
  assert.equal(isSameOriginRequest(h({ origin: "no es url", host: "kascai.app" })), false);
});
test("origen: sin Origin solo se acepta Sec-Fetch-Site: same-origin", () => {
  assert.equal(isSameOriginRequest(h({ host: "kascai.app", "sec-fetch-site": "same-origin" })), true);
  assert.equal(isSameOriginRequest(h({ host: "kascai.app", "sec-fetch-site": "cross-site" })), false);
  assert.equal(isSameOriginRequest(h({ host: "kascai.app", "sec-fetch-site": "same-site" })), false);
  assert.equal(isSameOriginRequest(h({ host: "kascai.app" })), false);
});

test("comparación de firmas en tiempo constante: igualdad exacta", () => {
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abd"), false);
  assert.equal(safeEqual("abc", "abcd"), false);
  assert.equal(safeEqual("", ""), true);
});
