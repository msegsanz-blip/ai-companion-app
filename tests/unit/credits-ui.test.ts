import { test } from "node:test";
import assert from "node:assert/strict";
import {
  balanceLine,
  costQuestion,
  costQuote,
  creditsText,
  latestPartnerPhoto,
  mentionsSpecificPhoto,
  quote,
  snapshotFromSummary,
  spendLabel,
  unlockLabel,
  voicePriceText,
  type BillingSnapshot,
} from "../../src/lib/kascai/credits.ts";

const prices = { photo: 1, audio: 1, chat_hour: 2, video_5s: 5 };
const snap = (available: number, plan: BillingSnapshot["plan"] = null): BillingSnapshot => ({ available, prices, plan });

test("créditos: plural y pregunta con concordancia (UX-013)", () => {
  assert.equal(creditsText(1), "1 crédito");
  assert.equal(creditsText(0), "0 créditos");
  assert.equal(creditsText(5), "5 créditos");
  assert.equal(costQuestion("desbloquear esta foto", 1), "Desbloquear esta foto cuesta 1 crédito. ¿Quieres usarlo?");
  assert.equal(costQuestion("este vídeo", 5), "Este vídeo cuesta 5 créditos. ¿Quieres usarlos?");
  assert.equal(spendLabel(1), "Usar 1 crédito");
  assert.equal(spendLabel(5), "Usar 5 créditos");
});

test("créditos: saldo antes y después, o lo que falta (0, 1 y 10 créditos)", () => {
  assert.deepEqual(costQuote(1, 10), { mode: "credits", price: 1, balance: 10, after: 9 });
  assert.deepEqual(costQuote(1, 1), { mode: "credits", price: 1, balance: 1, after: 0 });
  assert.deepEqual(costQuote(1, 0), { mode: "insufficient", price: 1, balance: 0, missing: 1 });
  assert.deepEqual(costQuote(5, 2), { mode: "insufficient", price: 5, balance: 2, missing: 3 });
  assert.equal(balanceLine(costQuote(1, 10)), "Saldo: 10 → 9 créditos");
  assert.equal(balanceLine(costQuote(1, 1)), "Saldo: 1 → 0 créditos");
  assert.equal(balanceLine(costQuote(1, 0)), "Tienes 0 créditos; te falta 1 crédito.");
  assert.equal(balanceLine(costQuote(5, 2)), "Tienes 2 créditos; te faltan 3 créditos.");
});

test("créditos: cuota del plan antes que créditos, como el servidor", () => {
  const premium = { id: "premium", photos: 60, videos: 5, audio: 30, used: { video: 4, photo: 60 } };
  assert.deepEqual(quote("video_5s", snap(0, premium)), { mode: "plan", left: 1, total: 5 });
  assert.equal(balanceLine({ mode: "plan", left: 1, total: 5 }), "Incluido en tu plan · te queda 1 de 5 este mes");
  // Fotos del plan agotadas → créditos
  assert.deepEqual(quote("photo", snap(3, premium)), { mode: "credits", price: 1, balance: 3, after: 2 });
  // Basic no incluye vídeos → créditos
  const basic = { id: "basic", photos: 30, videos: 0, audio: 0, used: {} };
  assert.deepEqual(quote("video_5s", snap(4, basic)), { mode: "insufficient", price: 5, balance: 4, missing: 1 });
  assert.deepEqual(quote("photo", snap(0, basic)), { mode: "plan", left: 30, total: 30 });
  // Sin datos o sin precio: no se inventa nada
  assert.equal(quote("photo", null), null);
  assert.equal(quote("video_5s", { available: 9, prices: {}, plan: null }), null);
});

test("créditos: botón de la foto bloqueada con el precio visible (UX-012)", () => {
  assert.equal(unlockLabel(null), "Desbloquear");
  assert.equal(unlockLabel(costQuote(1, 0)), "Desbloquear · 1 crédito");
  assert.equal(unlockLabel(costQuote(2, 9)), "Desbloquear · 2 créditos");
  assert.equal(unlockLabel({ mode: "plan", left: 3, total: 30 }), "Desbloquear · incluida en tu plan");
});

test("créditos: estado del servidor (/api/billing/summary)", () => {
  const s = snapshotFromSummary({
    wallet: { balance: 12, reserved: 5, available: 7 },
    contentPrices: [{ kind: "photo", credits: 1 }, { kind: "video_5s", credits: 5 }, { kind: "video_10s", credits: 10 }],
    activePlan: { id: "premium", photos: 60, audio: 30, videos: 5, usage: [{ kind: "video", used: 2 }] },
  });
  assert.deepEqual(s, { available: 7, prices: { photo: 1, video_5s: 5 }, plan: { id: "premium", photos: 60, videos: 5, audio: 30, used: { video: 2 } }, plans: [], auto: false });
  assert.equal(snapshotFromSummary({ wallet: { available: 3 }, contentPrices: [], autoCredits: true })?.auto, true);
  assert.equal(snapshotFromSummary({ error: "x" }), null);
  assert.equal(snapshotFromSummary(null), null);
});

test("vídeo: última foto de la pareja y referencias explícitas", () => {
  const msgs = [
    { id: "1", role: "assistant", kind: "image", mediaUrl: "/a", locked: false },
    { id: "2", role: "user", kind: "image", mediaUrl: "/mia" },
    { id: "3", role: "assistant", kind: "image", mediaUrl: "/b", locked: true },
    { id: "4", role: "assistant", kind: "text", status: "failed" },
    { id: "5", role: "assistant", kind: "image", status: "failed" },
  ];
  assert.equal(latestPartnerPhoto(msgs)?.id, "3");
  assert.equal(latestPartnerPhoto([{ id: "x", role: "user", kind: "image", mediaUrl: "/u" }]), null);
  assert.equal(mentionsSpecificPhoto("anima la primera foto"), true);
  assert.equal(mentionsSpecificPhoto("saludando"), false);
});

test("voz: precio de las notas desde el catálogo", () => {
  // 0025: un solo formato de nota (hasta 20 s), sin precio de «audio largo».
  assert.equal(voicePriceText(prices, 1), "1 crédito por nota");
  assert.equal(voicePriceText(undefined, 1), "1 crédito por nota");
  assert.equal(voicePriceText({ audio: 2 }, 1), "2 créditos por nota");
});

test("uso automático de créditos (0029): el presupuesto lo indica solo cuando se pagaría con créditos", () => {
  const base = { available: 9, prices, plan: null, auto: true };
  assert.deepEqual(quote("video_5s", base), { mode: "credits", price: 5, balance: 9, after: 4, auto: true });
  assert.equal(quote("video_5s", { ...base, available: 2 })?.mode, "insufficient");
  assert.equal((quote("video_5s", { ...base, auto: false }) as { auto?: boolean }).auto, undefined);
  const plan = { id: "basic", photos: 30, videos: 1, audio: 10, used: {} };
  assert.equal(quote("video_5s", { ...base, plan })?.mode, "plan");
});
