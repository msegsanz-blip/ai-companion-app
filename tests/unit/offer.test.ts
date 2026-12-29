import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  COMMON_FEATURES,
  POPULAR_LABEL,
  POPULAR_PLAN_ID,
  creditPricesLine,
  durationText,
  euros,
  partnersByPlanText,
  planFeatures,
  plansFaqText,
  trialFeatures,
  trialRulesFromSettings,
  type Offer,
} from "../../src/lib/kascai/offer.ts";
import { supportEmail } from "../../src/lib/kascai/support.ts";

// Mismos valores que las migraciones 0008/0019/0025 (los datos reales salen de la base de datos).
const OFFER: Offer = {
  plans: [
    { id: "basic", name: "Basic", price_cents: 999, currency: "EUR", monthly_photos: 30, monthly_audio: 10, monthly_videos: 1, max_partners: 2, monthly_chat_seconds: 72000 },
    { id: "premium", name: "Premium", price_cents: 1999, currency: "EUR", monthly_photos: 60, monthly_audio: 30, monthly_videos: 5, max_partners: 3, monthly_chat_seconds: 180000 },
  ],
  packs: [
    { id: "pack_10", price_cents: 1000, currency: "EUR", credits: 50 },
    { id: "pack_20", price_cents: 2000, currency: "EUR", credits: 110 },
  ],
  prices: [
    { kind: "photo", credits: 1 },
    { kind: "audio", credits: 1 },
    { kind: "chat_hour", credits: 2 },
    { kind: "video_5s", credits: 5 },
  ],
  trial: trialRulesFromSettings([
    { key: "trial.chat_seconds", value: 1800 },
    { key: "trial.visible_photos", value: 1 },
    { key: "trial.blurred_photos", value: 3 },
    { key: "partners.trial_max", value: 1 },
  ]),
};

const nbsp = (s: string) => s.replace(/\u00a0/g, " ");

test("precios en euros con formato español", () => {
  assert.equal(nbsp(euros(999)), "9,99 €");
  assert.equal(nbsp(euros(1000)), "10 €");
  assert.equal(nbsp(euros(0)), "0 €");
});

test("prestaciones de los planes salen de sus columnas (0025: horas, notas, vídeos), sin inventar", () => {
  assert.deepEqual(planFeatures(OFFER.plans[0]), [
    "Hasta 2 parejas activas",
    "20 horas de conversación al mes",
    "30 fotos al mes",
    "10 notas de voz al mes",
    "1 vídeo de 5 s al mes",
  ]);
  assert.deepEqual(planFeatures(OFFER.plans[1]), [
    "Hasta 3 parejas activas",
    "50 horas de conversación al mes",
    "60 fotos al mes",
    "30 notas de voz al mes",
    "5 vídeos de 5 s al mes",
  ]);
  for (const f of [...planFeatures(OFFER.plans[0]), ...planFeatures(OFFER.plans[1])]) {
    assert.doesNotMatch(f, /memoria/i, "la memoria no es exclusiva de pago");
    assert.doesNotMatch(f, /mensajes|sin límite/i, "el chat se mide en horas, no en mensajes");
  }
});

test("duraciones legibles", () => {
  assert.equal(durationText(72000), "20 horas");
  assert.equal(durationText(1800), "30 minutos");
  assert.equal(durationText(5400), "1 hora y 30 minutos");
});

test("prueba gratuita: reglas de app_settings (30 min)", () => {
  assert.deepEqual(OFFER.trial, { chatSeconds: 1800, freePhotos: 1, previewPhotos: 3, partners: 1 });
  assert.deepEqual(trialFeatures(OFFER.trial), ["1 pareja", "30 minutos de conversación", "Tu primera foto, gratis", "Más tiempo, fotos, notas de voz y vídeos, con créditos"]);
  assert.equal(trialRulesFromSettings([]).chatSeconds, null, "sin ajuste: sin cifra inventada");
  assert.match(COMMON_FEATURES, /memoria/);
});

test("tarifas de créditos (sin audio largo) y textos de la FAQ", () => {
  const line = creditPricesLine(OFFER.prices);
  assert.equal(line, "1 hora más de conversación: 2 créditos · Foto: 1 crédito · Nota de voz (hasta 20 s): 1 crédito · Vídeo de 5 s: 5 créditos");
  assert.doesNotMatch(line, /larga/);
  assert.equal(partnersByPlanText(OFFER), "1 pareja con la prueba gratuita, hasta 2 con Basic y hasta 3 con Premium");
  const faq = nbsp(plansFaqText(OFFER));
  assert.match(faq, /30 minutos de conversación/);
  assert.match(faq, /Basic \(9,99 € al mes, 20 horas de conversación\) o Premium \(19,99 € al mes, 50 horas de conversación\)/);
  assert.match(faq, /desde 10 €; con 2 créditos añades 1 hora más de conversación, que no caduca/);
  assert.match(faq, /las pausas no/);
  assert.doesNotMatch(faq, /mensajes|no están disponibles|muy pronto/i);
});

test("etiqueta del plan destacado", () => {
  assert.equal(POPULAR_PLAN_ID, "basic");
  assert.equal(POPULAR_LABEL, "Popular");
});

test("correo de soporte: info@lofyou.com por defecto; la variable, solo si es válida", () => {
  assert.equal(supportEmail(undefined), "info@lofyou.com");
  assert.equal(supportEmail(""), "info@lofyou.com");
  assert.equal(supportEmail("no-es-un-correo"), null);
  assert.equal(supportEmail("  ayuda@ejemplo.test "), "ayuda@ejemplo.test");
});

test("FAQ (rediseño/F4): voz bajo petición, sin gasto automático, bajadas con retención y sin textos anteriores", () => {
  // content.ts importa sin extensión (resolución de Next): se comprueba su texto.
  const all = readFileSync("src/lib/kascai/content.ts", "utf8") + nbsp(plansFaqText(OFFER));
  assert.doesNotMatch(all, /Usar mis créditos automáticamente/);
  assert.doesNotMatch(all, /Utilizar mis créditos para notas de voz adicionales/);
  assert.match(all, /pulsas «Escuchar en voz»: cuesta \$\{voiceCredits\(offer\)\}/);
  assert.match(all, /Nunca se gastan créditos sin que lo pidas/);
  assert.match(all, /solo se cobra si la nota se genera/);
  assert.match(all, /final del periodo que ya has pagado/);
  assert.match(all, /Las demás se eliminan definitivamente ese día/);
  assert.match(all, /no se pueden recuperar/);
  assert.match(all, /Eliminar una pareja es definitivo/);
  assert.doesNotMatch(all, /puedes recuperarlas|podrás recuperar/);
  assert.match(all, /los créditos no caducan y solo se gastan cuando tú lo eliges, con el coste a la vista/);
  assert.doesNotMatch(all, /quedan bloqueadas|hasta 3 parejas; para crear|no para enviar más mensajes|nota larga/);
});
