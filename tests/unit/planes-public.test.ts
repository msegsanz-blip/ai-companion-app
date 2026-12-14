import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isPublicPath } from "../../src/lib/age/public-paths.ts";
import { isAccountRequiredPath } from "../../src/lib/auth/config.ts";

test("/planes es pública (sin sesión ni verificación de edad); las APIs de la cuenta siguen protegidas", () => {
  assert.equal(isPublicPath("/planes"), true);
  assert.equal(isAccountRequiredPath("/planes"), false);
  for (const api of ["/api/billing/summary", "/api/billing/checkout", "/api/billing/portal", "/api/billing/sync", "/api/billing/downgrade"]) {
    assert.equal(isPublicPath(api), false, api);
    assert.equal(isAccountRequiredPath(api), true, api);
  }
  assert.equal(isAccountRequiredPath("/cuenta"), true);
  assert.equal(isAccountRequiredPath("/chat"), true);
});

test("/planes para visitantes: catálogo público, registro solo al contratar y plan actual con sesión", () => {
  const page = readFileSync(new URL("../../src/app/planes/page.tsx", import.meta.url), "utf8");
  const client = readFileSync(new URL("../../src/app/planes/plans-client.tsx", import.meta.url), "utf8");
  assert.match(page, /publicOffer\(\)/);
  assert.doesNotMatch(client, /window\.location\.replace\("\/acceder\?next=\/planes"\);\s*if \(!res\?\.ok\)/);
  assert.match(client, /function VisitorPlans/);
  // El visitante no llama a checkout ni al portal: sus acciones llevan al registro.
  const visitor = client.slice(client.indexOf("function VisitorPlans"));
  assert.doesNotMatch(visitor, /\/api\/billing/);
  assert.match(visitor, /href=\{signup\}/);
  assert.match(client, /data-testid="current-plan"/);
  const proxy = readFileSync(new URL("../../src/proxy.ts", import.meta.url), "utf8");
  assert.match(proxy, /code: "age_required"/);
});
