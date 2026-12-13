import { test } from "node:test";
import assert from "node:assert/strict";
import {
  COMMON_FEATURES,
  POPULAR_LABEL,
  POPULAR_PLAN_ID,
  creditPricesLine,
  euros,
  partnersByPlanText,
  planFeatures,
  plansFaqText,
  trialFeatures,
  trialRulesFromSettings,
  trialView,
  type Offer,
} from "../../src/lib/kascai/offer.ts";
import { supportEmail } from "../../src/lib/kascai/support.ts";

// Mismos valores que las migraciones 0008/0019 (los datos reales salen de la base de datos).
const OFFER: Offer = {
  plans: [
    { id: "basic", name: "Basic", price_cents: 999, currency: "EUR", monthly_photos: 30, monthly_audio: 0, monthly_videos: 0, max_partners: 2, chat_daily_fair_use: null },
    { id: "premium", name: "Premium", price_cents: 1999, currency: "EUR", monthly_photos: 60, monthly_audio: 30, monthly_videos: 5, max_partners: 3, chat_daily_fair_use: null },
  ],
  packs: [
    { id: "pack_10", price_cents: 1000, currency: "EUR", credits: 50 },
    { id: "pack_20", price_cents: 2000, currency: "EUR", credits: 110 },
  ],
  prices: [
    { kind: "photo", credits: 1 },
    { kind: "audio", credits: 1 },
    { kind: "audio_long", credits: 2 },
    { kind: "video_5s", credits: 5 },
  ],
  trial: trialRulesFromSettings([
    { key: "trial.chat_messages", value: 50 },
    { key: "trial.visible_photos", value: 1 },
    { key: "trial.blurred_photos", value: 3 },
    { key: "partners.trial_max", value: 1 },
  ]),
};

const nbsp = (s: string) => s.replace(/ /g, " ");

test("precios en euros con formato español", () => {
  assert.equal(nbsp(euros(999)), "9,99 €");
  assert.equal(nbsp(euros(1000)), "10 €");
  assert.equal(nbsp(euros(0)), "0 €");
});

test("prestaciones de los planes salen de sus columnas, sin inventar", () => {
  assert.deepEqual(planFeatures(OFFER.plans[0]), [
    "Hasta 2 parejas activas",
    "Mensajes sin límite diario (uso razonable)",
    "30 fotos al mes",
    "Sus notas de voz, con créditos",
    "Vídeos, con créditos",
  ]);
  assert.deepEqual(planFeatures(OFFER.plans[1]), [
    "Hasta 3 parejas activas",
    "Mensajes sin límite diario (uso razonable)",
    "60 fotos al mes",
    "30 notas de voz suyas al mes",
    "5 vídeos de 5 s al mes",
  ]);
  assert.ok(planFeatures({ ...OFFER.plans[0], chat_daily_fair_use: 200 }).includes("Hasta 200 mensajes al día"));
  for (const f of [...planFeatures(OFFER.plans[0]), ...planFeatures(OFFER.plans[1])]) assert.doesNotMatch(f, /memoria/i, "la memoria no es exclusiva de pago");
});

test("prueba gratuita: reglas de app_settings", () => {
  assert.deepEqual(OFFER.trial, { chatMessages: 50, freePhotos: 1, previewPhotos: 3, partners: 1 });
  assert.deepEqual(trialFeatures(OFFER.trial), ["1 pareja", "50 mensajes de prueba", "Tu primera foto, gratis", "Más fotos, notas de voz y vídeos, con créditos"]);
  assert.equal(trialRulesFromSettings([]).chatMessages, null, "sin ajuste: sin cifra inventada");
  assert.match(COMMON_FEATURES, /memoria/);
});

test("tarifas de créditos y textos de la FAQ", () => {
  assert.equal(creditPricesLine(OFFER.prices), "Foto: 1 crédito · Nota de voz: 1 crédito (2 si es larga) · Vídeo de 5 s: 5 créditos");
  assert.equal(partnersByPlanText(OFFER), "1 pareja con la prueba gratuita, hasta 2 con Basic y hasta 3 con Premium");
  const faq = nbsp(plansFaqText(OFFER));
  assert.match(faq, /50 mensajes/);
  assert.match(faq, /Basic \(9,99 € al mes\) y Premium \(19,99 € al mes\)/);
  assert.match(faq, /desde 10 €/);
  assert.doesNotMatch(faq, /no están disponibles|muy pronto/i);
});

test("etiqueta del plan destacado", () => {
  assert.equal(POPULAR_PLAN_ID, "basic");
  assert.equal(POPULAR_LABEL, "Popular");
});

test("contador de prueba: visible desde el 80 % y agotado al llegar al límite", () => {
  assert.equal(trialView(null), null);
  assert.equal(trialView({ used: 0, limit: 0 }), null);
  assert.equal(trialView({ used: 39, limit: 50 })!.showInChat, false);
  const v = trialView({ used: 40, limit: 50 })!;
  assert.equal(v.showInChat, true);
  assert.equal(v.remaining, 10);
  assert.equal(v.text, "Te quedan 10 mensajes de prueba");
  assert.equal(trialView({ used: 49, limit: 50 })!.text, "Te queda 1 mensaje de prueba");
  const end = trialView({ used: 55, limit: 50 })!;
  assert.equal(end.exhausted, true);
  assert.equal(end.remaining, 0);
});

test("correo de soporte: solo si está configurado y es válido", () => {
  assert.equal(supportEmail(undefined), null);
  assert.equal(supportEmail(""), null);
  assert.equal(supportEmail("no-es-un-correo"), null);
  assert.equal(supportEmail("  ayuda@ejemplo.test "), "ayuda@ejemplo.test");
});
