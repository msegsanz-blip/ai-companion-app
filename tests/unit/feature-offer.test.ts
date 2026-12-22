import { test } from "node:test";
import assert from "node:assert/strict";
import { snapshotFromSummary, type BillingSnapshot } from "../../src/lib/kascai/credits.ts";
import {
  FEATURE_COPY,
  featureView,
  MEDIA_DRAFT_TTL_MS,
  readDraft,
  upgradePlans,
  VOICE_HINT_SNOOZE_MS,
  voiceHintAllowed,
  voiceHintDismissal,
} from "../../src/lib/kascai/feature-offer.ts";

// Catálogo vigente (0008 + 0025): Basic 30 fotos, 10 notas, 1 vídeo; Premium 60, 30, 5.
const plans = [
  { id: "basic", name: "Basic", photos: 30, audio: 10, videos: 1 },
  { id: "premium", name: "Premium", photos: 60, audio: 30, videos: 5 },
];
const prices = { photo: 1, audio: 1, chat_hour: 2, video_5s: 5 };
const snap = (available: number, plan: BillingSnapshot["plan"] = null, p = plans): BillingSnapshot => ({ available, prices, plan, plans: p });
const basic = (used: Partial<Record<"photo" | "video" | "audio", number>> = {}) => ({ id: "basic", photos: 30, audio: 10, videos: 1, used });
const premium = (used: Partial<Record<"photo" | "video" | "audio", number>> = {}) => ({ id: "premium", photos: 60, audio: 30, videos: 5, used });

test("títulos y descripciones exactos de las tres ventanas", () => {
  assert.equal(FEATURE_COPY.photo.title, "Fotos");
  assert.equal(FEATURE_COPY.video.title, "Vídeos");
  assert.equal(FEATURE_COPY.voice.title, "Notas de voz");
  assert.match(FEATURE_COPY.photo.description, /^Tu pareja puede enviarte fotos personalizadas con la escena que tú elijas/);
  assert.match(FEATURE_COPY.video.description, /^Tu pareja puede enviarte vídeos personalizados de unos 5 segundos, con la escena que tú elijas/);
  assert.match(FEATURE_COPY.voice.description, /^Escucha a tu pareja con notas de voz personalizadas/);
  for (const c of Object.values(FEATURE_COPY)) assert.doesNotMatch(c.description, /última foto|anima|modelo|referencia/i);
});

test("sin plan y sin créditos: coste real, saldo 0, faltan y ambos planes", () => {
  const v = featureView("video", snap(0));
  assert.equal(v.priceText, "5 créditos por vídeo");
  assert.equal(v.balance, 0);
  assert.equal(v.missing, 5);
  assert.deepEqual(v.upgrade?.plans, ["Basic", "Premium"]);
  assert.equal(v.upgrade?.question, "¿Prefieres tener vídeos incluidos en tu suscripción?");
  assert.equal(v.planLine, null);
  const f = featureView("photo", snap(0));
  assert.equal(f.priceText, "1 crédito por foto");
  assert.equal(f.missing, 1);
  assert.equal(featureView("voice", snap(0)).priceText, "1 crédito por nota");
});

test("con plan agotado: dice lo usado y solo ofrece planes que incluyen más", () => {
  const v = featureView("video", snap(2, basic({ video: 1 })));
  assert.equal(v.missing, 3);
  assert.equal(v.planLine, "Has usado el vídeo incluido en tu plan este mes.");
  assert.deepEqual(v.upgrade?.plans, ["Premium"]);
  const a = featureView("voice", snap(0, basic({ audio: 10 })));
  assert.equal(a.planLine, "Has usado las 10 notas de voz incluidas en tu plan este mes.");
  assert.deepEqual(a.upgrade?.plans, ["Premium"]);
  assert.equal(featureView("video", snap(0, premium({ video: 5 }))).planLine, "Has usado los 5 vídeos incluidos en tu plan este mes.");
});

test("prueba gratuita agotada: lo dice sin plan", () => {
  assert.equal(featureView("photo", snap(0), { reason: "limit_reached" }).planLine, "Has usado las fotos de la prueba gratuita.");
  assert.equal(featureView("photo", snap(0), { reason: "insufficient_credits" }).planLine, null);
});

test("con el plan que más incluye: no se ofrece un cambio de plan engañoso", () => {
  for (const f of ["photo", "video", "voice"] as const) {
    assert.equal(featureView(f, snap(0, premium({ photo: 60, video: 5, audio: 30 }))).upgrade, null, f);
    assert.deepEqual(upgradePlans(f, snap(0, premium())), []);
  }
});

test("ningún plan incluye la prestación: sin «Ver planes»", () => {
  const noVideo = plans.map((p) => ({ ...p, videos: 0 }));
  assert.equal(featureView("video", snap(0, null, noVideo)).upgrade, null);
  assert.deepEqual(featureView("photo", snap(0, null, noVideo)).upgrade?.plans, ["Basic", "Premium"]);
  assert.equal(featureView("photo", snap(0, null, [])).upgrade, null);
  assert.equal(featureView("photo", null).upgrade, null);
});

test("el precio y el saldo del 402 mandan; con créditos suficientes no faltan", () => {
  const v = featureView("video", snap(9), { price: 5, balance: 3 });
  assert.equal(v.balance, 3);
  assert.equal(v.missing, 2);
  assert.equal(featureView("video", snap(9)).missing, 0);
  assert.equal(featureView("photo", null).balance, null);
  assert.equal(featureView("photo", null).missing, null);
  assert.equal(featureView("photo", null).priceText, "1 crédito por foto");
});

test("snapshotFromSummary lee los planes activos del catálogo", () => {
  const s = snapshotFromSummary({
    wallet: { available: 4 },
    contentPrices: [{ kind: "video_5s", credits: 5 }],
    plans: [{ id: "basic", name: "Basic", monthly_photos: 30, monthly_audio: 10, monthly_videos: 1 }, { id: 3 }],
  });
  assert.deepEqual(s?.plans, [{ id: "basic", name: "Basic", photos: 30, audio: 10, videos: 1 }]);
});

test("aviso de voz: cerrado no reaparece 24 h por el mismo motivo; sí por otro o pasado el plazo", () => {
  const t = 1_000_000;
  const d = voiceHintDismissal("no_credits", t);
  assert.equal(voiceHintAllowed("no_credits", null, t), true);
  assert.equal(voiceHintAllowed("no_credits", d, t + 60_000), false);
  assert.equal(voiceHintAllowed("needs_activation", d, t + 60_000), true);
  assert.equal(voiceHintAllowed("no_credits", d, t + VOICE_HINT_SNOOZE_MS), true);
  assert.equal(voiceHintAllowed("no_credits", "{roto", t), true);
});

test("petición conservada: misma pareja, caduca y tolera datos rotos", () => {
  const raw = JSON.stringify({ partnerId: "p1", feature: "video", text: "en la playa", at: 100 });
  assert.equal(readDraft(raw, "p1", 200)?.text, "en la playa");
  assert.equal(readDraft(raw, null, 200)?.partnerId, "p1");
  assert.equal(readDraft(raw, "p2", 200), null);
  assert.equal(readDraft(raw, "p1", 100 + MEDIA_DRAFT_TTL_MS + 1), null);
  assert.equal(readDraft("x", "p1", 0), null);
  assert.equal(readDraft(null, "p1", 0), null);
});
