import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { localStripeHost } from "../../src/lib/payments/stripe-local.ts";
import { RETENTION_DAYS, purgeDate } from "../../src/lib/kascai/retention.ts";
import { isPublicPath } from "../../src/lib/age/public-paths.ts";

test("Stripe simulado: solo direcciones locales http y nunca en Vercel", () => {
  assert.deepEqual(localStripeHost("http://127.0.0.1:3905", false), { host: "127.0.0.1", port: 3905, protocol: "http" });
  assert.deepEqual(localStripeHost("http://localhost:4000", false), { host: "localhost", port: 4000, protocol: "http" });
  assert.equal(localStripeHost(undefined, false), null);
  assert.equal(localStripeHost("https://api.stripe.com", false), null);
  assert.equal(localStripeHost("http://evil.example:3905", false), null);
  assert.equal(localStripeHost("http://127.0.0.1.evil.example", false), null);
  assert.equal(localStripeHost("no es una url", false), null);
  assert.equal(localStripeHost("http://127.0.0.1:3905", true), null, "en Vercel (Preview/Producción) se ignora");
});

test("retención: 7 días exactos desde la retirada", () => {
  assert.equal(RETENTION_DAYS, 7);
  assert.equal(purgeDate("2026-12-14T10:00:00.000Z"), "2026-12-21T10:00:00.000Z");
});

test("purga: tarea programada sin cookies (fuera de la verificación de edad), protegida por CRON_SECRET y desactivada por defecto", () => {
  assert.equal(isPublicPath("/api/partners/purge-retired"), true);
  assert.equal(isPublicPath("/api/partners"), false);
  const src = readFileSync("src/app/api/partners/purge-retired/route.ts", "utf8");
  assert.match(src, /process\.env\.PARTNER_PURGE_ENABLED === "true"/);
  assert.match(src, /timingSafeEqual/);
  for (const f of ["vercel.json", "vercel.ts"]) {
    let cfg = "";
    try { cfg = readFileSync(f, "utf8"); } catch { /* sin configuración de crons */ }
    assert.doesNotMatch(cfg, /purge-retired/, "no está programada en ningún cron");
  }
});

test("bajada: nunca inmediata ni con prorrateo; la retirada solo al ser efectiva", () => {
  const dg = readFileSync("src/lib/payments/downgrade.ts", "utf8");
  assert.match(dg, /proration_behavior: "none"/);
  assert.match(dg, /end_behavior: "release"/);
  assert.match(dg, /end_date: item\.current_period_end/);
  const ret = readFileSync("src/lib/server/retention.ts", "utf8");
  assert.match(ret, /status === "canceled" \|\| status === "expired"/);
});

test("sin recuperación para el usuario: ni ruta, ni botón, ni lista de retiradas", () => {
  assert.equal(existsSync("src/app/api/partners/[id]/restore/route.ts"), false);
  const parejas = readFileSync("src/app/parejas/page.tsx", "utf8");
  assert.doesNotMatch(parejas, /Recuperar|restore|retired/);
  assert.doesNotMatch(readFileSync("src/app/api/partners/route.ts", "utf8"), /listRetired|retentionDays/);
  const sheet = readFileSync("src/components/kascai/downgrade-sheet.tsx", "utf8");
  assert.match(sheet, /No se podrá recuperar/);
  assert.doesNotMatch(sheet, /podrás recuperar|retentionDays/);
});

test("portal de Stripe: solo subir al plan superior, sin cambiar la cantidad; las bajadas se programan y se hacen en /planes", () => {
  const src = readFileSync(new URL("../../scripts/stripe-setup.mjs", import.meta.url), "utf8");
  assert.match(src, /const upgradeTargets = plans\.filter\(\(p\) => p\.price_cents === topPrice\)/);
  assert.match(src, /products: upgradeTargets\.map\(/);
  assert.doesNotMatch(src, /products: plans\.map\(/);
  assert.match(src, /adjustable_quantity: \{ enabled: false \}/);
  assert.match(src, /schedule_at_period_end: \{ conditions: \[\{ type: "decreasing_item_amount" \}\] \}/);
  assert.match(src, /mode: "at_period_end"/);
  assert.match(src, /Solo se admite una clave de Stripe en modo TEST/);
  // En /planes la bajada abre la selección de parejas (nunca el portal).
  const planes = readFileSync(new URL("../../src/app/planes/plans-client.tsx", import.meta.url), "utf8");
  assert.match(planes, /isDowngrade \? openDowngrade\(p\)/);
});
