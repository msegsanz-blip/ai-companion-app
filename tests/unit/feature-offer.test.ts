import { test } from "node:test";
import assert from "node:assert/strict";
import { snapshotFromSummary, type BillingSnapshot } from "../../src/lib/kascai/credits.ts";
import { MEDIA_DRAFT_TTL_MS, readDraft, upgradePlans } from "../../src/lib/kascai/feature-offer.ts";

// Catálogo vigente (0008 + 0025): Basic 30 fotos, 10 notas, 1 vídeo; Premium 60, 30, 5.
const plans = [
  { id: "basic", name: "Basic", photos: 30, audio: 10, videos: 1 },
  { id: "premium", name: "Premium", photos: 60, audio: 30, videos: 5 },
];
const prices = { photo: 1, audio: 1, chat_hour: 2, video_5s: 5 };
const snap = (available: number, plan: BillingSnapshot["plan"] = null, p = plans): BillingSnapshot => ({ available, prices, plan, plans: p });
const basic = (used: Partial<Record<"photo" | "video" | "audio", number>> = {}) => ({ id: "basic", photos: 30, audio: 10, videos: 1, used });
const premium = (used: Partial<Record<"photo" | "video" | "audio", number>> = {}) => ({ id: "premium", photos: 60, audio: 30, videos: 5, used });

test("upgradePlans: sin plan, los que incluyen la prestación; con plan, solo los que incluyen más", () => {
  const names = (f: "photo" | "video" | "voice", s: BillingSnapshot | null) => upgradePlans(f, s).map((p) => p.name);
  assert.deepEqual(names("photo", snap(0)), ["Basic", "Premium"]);
  assert.deepEqual(names("video", snap(0, basic({ video: 1 }))), ["Premium"]);
  assert.deepEqual(names("voice", snap(0, basic())), ["Premium"]);
  for (const f of ["photo", "video", "voice"] as const) assert.deepEqual(names(f, snap(0, premium())), [], f);
  const noVideo = plans.map((p) => ({ ...p, videos: 0 }));
  assert.deepEqual(names("video", snap(0, null, noVideo)), []);
  assert.deepEqual(names("photo", snap(0, null, [])), []);
  assert.deepEqual(names("photo", null), []);
});

test("snapshotFromSummary lee los planes activos del catálogo", () => {
  const s = snapshotFromSummary({
    wallet: { available: 4 },
    contentPrices: [{ kind: "video_5s", credits: 5 }],
    plans: [{ id: "basic", name: "Basic", monthly_photos: 30, monthly_audio: 10, monthly_videos: 1 }, { id: 3 }],
  });
  assert.deepEqual(s?.plans, [{ id: "basic", name: "Basic", photos: 30, audio: 10, videos: 1, chatSeconds: 0 }]);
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
