import { test } from "node:test";
import assert from "node:assert/strict";
import type { BillingSnapshot } from "../../src/lib/kascai/credits.ts";
import { includedLeft, offerCardView, timeCardView, timeUpgradeHelps, upgradeHelps } from "../../src/lib/kascai/locked-offer.ts";

// Catálogo vigente (0025): no se inventan cifras.
const prices = { photo: 1, audio: 1, video_5s: 5, chat_hour: 2 };
const plans = [
  { id: "basic", name: "Basic", photos: 30, audio: 10, videos: 1, chatSeconds: 72000 },
  { id: "premium", name: "Premium", photos: 60, audio: 30, videos: 5, chatSeconds: 180000 },
];
const basic = (used: Record<string, number>, available = 0): BillingSnapshot => ({ available, prices, plans, plan: { id: "basic", photos: 30, videos: 1, audio: 10, used } });
const premium = (used: Record<string, number>, available = 0): BillingSnapshot => ({ available, prices, plans, plan: { id: "premium", photos: 60, videos: 5, audio: 30, used } });
const free = (available = 0): BillingSnapshot => ({ available, prices, plans, plan: null });

test("foto con créditos: «Desbloquea esta foto de …», «Desbloquear · 1 crédito», saldo discreto y «Ver planes» si un plan añade fotos", () => {
  const v = offerCardView("photo", "Lucía", free(5));
  assert.deepEqual([v.title, v.primary, v.secondary, v.balanceLine, v.price], [
    "Desbloquea esta foto de Lucía",
    { label: "Desbloquear · 1 crédito", action: "unlock" },
    { label: "Ver planes", action: "plans" },
    "Tienes 5 créditos",
    1,
  ]);
  // Premium (el plan con más fotos): sin «Ver planes».
  assert.equal(offerCardView("photo", "Lucía", premium({ photo: 60 }, 5)).secondary, null);
});

test("foto sin créditos: «Ver planes» primero si un plan ayuda; si no, «Comprar créditos»", () => {
  const v = offerCardView("photo", "Lucía", free(0));
  assert.deepEqual([v.title, v.primary.action, v.secondary?.action], ["Desbloquea esta foto de Lucía", "plans", "buy"]);
  const p = offerCardView("photo", "Lucía", premium({ photo: 60 }, 0));
  assert.deepEqual([p.primary, p.secondary], [{ label: "Comprar créditos", action: "buy" }, null]);
});

test("vídeo con créditos: «Un vídeo de … para ti», «Desbloquear · 5 créditos», «Vídeo · 5 segundos»", () => {
  const v = offerCardView("video_5s", "Lucía", basic({ video: 1 }, 10));
  assert.deepEqual([v.title, v.caption, v.primary.label, v.secondary?.label, v.balanceLine], [
    "Un vídeo de Lucía para ti",
    "Vídeo · 5 segundos",
    "Desbloquear · 5 créditos",
    "Ver planes",
    "Tienes 10 créditos",
  ]);
  // Créditos insuficientes (4 < 5): no se ofrece desbloquear.
  const short = offerCardView("video_5s", "Lucía", basic({ video: 1 }, 4));
  assert.deepEqual([short.title, short.primary.action, short.secondary?.action], ["Desbloquea este vídeo de Lucía", "plans", "buy"]);
  // Premium sin vídeos ni créditos: solo créditos.
  assert.deepEqual(offerCardView("video_5s", "Lucía", premium({ video: 5 }, 0)).primary.action, "buy");
});

test("tras cambiar de plan: la tarjeta se recibe con lo incluido, con un toque y sin créditos", () => {
  const v = offerCardView("photo", "Lucía", basic({ photo: 3 }, 0));
  assert.deepEqual([v.included, v.primary, v.price, v.secondary], [true, { label: "Recibir foto · incluida en tu plan", action: "unlock" }, 0, null]);
  assert.equal(offerCardView("video_5s", "Lucía", premium({ video: 4 })).primary.label, "Recibir vídeo · incluido en tu plan");
  assert.equal(includedLeft("video_5s", basic({ video: 1 })), 0);
  assert.equal(includedLeft("audio", premium({ audio: 29 })), 1);
});

test("nota de voz: «Escuchar en voz · 1 crédito» con saldo; sin él, aviso breve con opciones", () => {
  assert.equal(offerCardView("audio", "Lucía", basic({ audio: 10 }, 3)).primary.label, "Escuchar en voz · 1 crédito");
  const none = offerCardView("audio", "Lucía", basic({ audio: 10 }, 0));
  assert.deepEqual([none.title, none.primary.action, none.secondary?.action], ["Has utilizado las notas de voz incluidas este mes", "plans", "buy"]);
  assert.equal(offerCardView("audio", "Lucía", premium({ audio: 30 }, 0)).primary.action, "buy");
  assert.equal(offerCardView("audio", "Lucía", premium({ audio: 2 })).primary.label, "Escuchar en voz · incluida en tu plan");
});

test("«Ver planes» solo si otro plan incluye más de esa prestación", () => {
  assert.equal(upgradeHelps("photo", free()), true);
  assert.equal(upgradeHelps("video_5s", basic({})), true);
  assert.equal(upgradeHelps("photo", premium({})), false);
  assert.equal(upgradeHelps("audio", premium({})), false);
});

test("tiempo agotado: «Añadir 1 hora · 2 créditos» con saldo; «Ver planes» si da más tiempo; sin saldo, planes primero", () => {
  const withCredits = timeCardView({ trial: false, balance: 5, hourPrice: 2, upgrade: true });
  assert.deepEqual([withCredits.title, withCredits.body, withCredits.primary, withCredits.secondary], [
    "Sigue conversando",
    "Has utilizado el tiempo incluido en tu plan.",
    { label: "Añadir 1 hora · 2 créditos", action: "unlock" },
    { label: "Ver planes", action: "plans" },
  ]);
  const none = timeCardView({ trial: true, balance: 1, hourPrice: 2, upgrade: true });
  assert.deepEqual([none.primary?.action, none.secondary?.action], ["plans", "buy"]);
  assert.deepEqual(timeCardView({ trial: false, balance: 0, hourPrice: 2, upgrade: false }).primary, { label: "Comprar créditos", action: "buy" });
  assert.equal(timeUpgradeHelps(plans, { id: "basic", includedTotal: 72000 }), true);
  assert.equal(timeUpgradeHelps(plans, { id: "premium", includedTotal: 180000 }), false);
});

test("notas de voz sin saldo suficiente: «Ver planes» primero siempre que un plan las incluya (más que el actual)", () => {
  const plansFirst = { label: "Ver planes", action: "plans" };
  const buy = { label: "Comprar créditos", action: "buy" };
  // Gratuito (prueba o sin suscripción) sin créditos: Basic y Premium incluyen notas de voz.
  let v = offerCardView("audio", "Lucía", free(0));
  assert.deepEqual([v.title, v.primary, v.secondary], ["Escucha a tu pareja con un plan de suscripción o utilizando créditos", plansFirst, buy]);
  assert.doesNotMatch(v.title, /incluidas|tu plan/);
  // Basic con las 10 notas usadas y sin créditos: Premium incluye 30 → planes primero.
  v = offerCardView("audio", "Lucía", basic({ audio: 10 }, 0));
  assert.deepEqual([v.primary, v.secondary], [plansFirst, buy]);
  // Premium agotado (ningún plan da más): solo «Comprar créditos».
  assert.equal(v.title, "Has utilizado las notas de voz incluidas este mes");
  v = offerCardView("audio", "Lucía", premium({ audio: 30 }, 0));
  assert.deepEqual([v.title, v.primary, v.secondary], ["Has utilizado las notas de voz incluidas este mes", buy, null]);
  // Catálogo en el que ningún plan incluye voz: no se ofrece un plan que no la da.
  const noVoice = plans.map((p) => ({ ...p, audio: 0 }));
  v = offerCardView("audio", "Lucía", { ...free(0), plans: noVoice });
  assert.deepEqual([v.primary, v.secondary], [buy, null]);
  // Con saldo suficiente, el toque genera la nota (1 crédito) y «Ver planes» sigue disponible si ayuda.
  v = offerCardView("audio", "Lucía", free(1));
  assert.deepEqual([v.primary, v.secondary], [{ label: "Escuchar en voz · 1 crédito", action: "unlock" }, plansFirst]);
  v = offerCardView("audio", "Lucía", basic({ audio: 10 }, 3));
  assert.deepEqual(v.secondary, plansFirst);
});
