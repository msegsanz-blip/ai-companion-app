import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { asrCost, imageCost, sumCosts, tokensCost, ttsCost, videoCost } from "../../src/lib/server/costs.ts";
import { audioDurationSeconds, mp3DurationSeconds, shortenForDuration } from "../../src/lib/voice/duration.ts";
import { formatDuration, partnersLine, timeStatusFromJson, timeStatusFromRow, timeView, benefitRows, type TimeStatus } from "../../src/lib/kascai/quotas.ts";
import { ACTIVITY_WINDOW_MS, HEARTBEAT_MS, shouldBeat } from "../../src/lib/client/heartbeat.ts";

/* ----------------------------------------------------------------------------- Costes estimados */

test("costes: tarifas de la auditoría; modelo desconocido → null (no se inventa)", () => {
  assert.equal(tokensCost("qwen3-6-35b-a3b", { in: 1_000_000, out: 0 }), 0.1);
  assert.equal(tokensCost("qwen3-6-35b-a3b", { in: 2000, out: 300 }), 0.0005);
  assert.equal(tokensCost("gemma-4-uncensored", { in: 1_000_000, out: 1_000_000 }), 0.715); // lo factura glm-5-3-flash-uncensored
  assert.equal(tokensCost("modelo-nuevo", { in: 10, out: 10 }), null);
  assert.equal(tokensCost("qwen3-6-35b-a3b", { in: Number.NaN, out: 1 }), null);
  assert.equal(imageCost("seedream-v5-5"), 0.03);
  assert.equal(imageCost("seedream-v5-5-edit", 2), 0.06);
  assert.equal(imageCost("qwen-edit-uncensored"), 0.04);
  assert.equal(imageCost("otro"), null);
  assert.equal(videoCost("wan-2.6-flash-image-to-video"), 0.28);
  assert.equal(videoCost("otro"), null);
  assert.equal(ttsCost("tts-gemini-3-1-flash", 220), 0.04125);
  assert.equal(asrCost("openai/whisper-large-v3", 60), 0.006);
  assert.equal(asrCost("openai/whisper-large-v3", -5), 0);
  assert.equal(sumCosts(0.01, null, 0.02), 0.03);
  assert.equal(sumCosts(null, undefined), null);
});

/* ----------------------------------------------------------------------- Duración de la nota de voz */

// Fotograma MPEG-1 capa III, 128 kbps, 44,1 kHz: FF FB 90 xx.
const mp3 = (seconds: number, id3 = 0) => {
  const audio = Math.round((128_000 / 8) * seconds);
  const b = new Uint8Array(id3 + audio);
  if (id3) {
    b.set([0x49, 0x44, 0x33, 4, 0, 0], 0);
    const size = id3 - 10;
    b.set([(size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f], 6);
  }
  b.set([0xff, 0xfb, 0x90, 0x64], id3);
  return b;
};

test("duración MP3: cabecera de 128 kbps, con y sin etiqueta ID3; formato desconocido → null", () => {
  assert.equal(mp3DurationSeconds(mp3(20)), 20);
  assert.ok(Math.abs(mp3DurationSeconds(mp3(12.5, 2048))! - 12.5) < 0.01, "la etiqueta ID3 no cuenta como audio");
  assert.equal(mp3DurationSeconds(new Uint8Array(1000)), null);
  assert.equal(audioDurationSeconds(mp3(3), "audio/mpeg"), 3);
  assert.equal(audioDurationSeconds(mp3(3), "audio/webm"), null);
  // MPEG-2 capa III a 64 kbps (FF F3 80): otra tabla de tasas.
  const v2 = new Uint8Array(8000 * 4);
  v2.set([0xff, 0xf3, 0x80, 0x64]);
  assert.equal(mp3DurationSeconds(v2), 4);
});

test("duración MP3: las muestras reales de voz se miden y caben en 20 s", () => {
  const dir = new URL("../../public/voices/", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".mp3")).slice(0, 4);
  assert.ok(files.length > 0);
  for (const f of files) {
    const s = mp3DurationSeconds(new Uint8Array(readFileSync(new URL(f, dir))));
    assert.ok(s !== null && s > 0.5 && s < 20, `${f}: ${s}`);
  }
  // Comparación con ffprobe (muestras regeneradas con Gemini 3.8 Flash TTS, medidas el 2026-12-21): ±0,1 s.
  for (const [f, ref] of [["achird.mp3", 4.08], ["algieba.mp3", 4.224], ["autonoe.mp3", 5.16]] as const) {
    const s = mp3DurationSeconds(new Uint8Array(readFileSync(new URL(f, dir))))!;
    assert.ok(Math.abs(s - ref) < 0.1, `${f}: ${s} frente a ${ref}`);
  }
});

test("nota de voz: un solo formato de hasta 20 s; reintento con texto más corto, siempre en final de frase o palabra", () => {
  const text = "Hola, cariño. Hoy he pensado mucho en ti. Me encantaría verte esta noche y contarte todo lo que me ha pasado. Te echo de menos.";
  assert.equal(shortenForDuration(text, 18, 20), text, "si ya cabe, no se toca");
  const short = shortenForDuration(text, 30, 20);
  assert.ok(short.length < text.length * 0.65, short);
  assert.match(short, /[.!?…]$/);
  assert.ok(text.startsWith(short.replace(/…$/, "")));
  const words = shortenForDuration("palabra ".repeat(60).trim(), 40, 20);
  assert.match(words, /palabra…$/);
  assert.doesNotMatch(words, /palab…|pal…/);
});

/* ------------------------------------------------------------------------- Tiempo de conversación */

const T = (o: Partial<TimeStatus>): TimeStatus => ({
  state: "plan",
  planId: "basic",
  periodEnd: null,
  includedTotal: 72000,
  includedUsed: 0,
  includedRemaining: 72000,
  extraRemaining: 0,
  totalRemaining: 72000,
  ...o,
});

test("estado de tiempo: filas de la base de datos y JSON del servidor; datos inválidos → null", () => {
  const row = { state: "trial", plan_id: null, period_end: null, included_total: 1800, included_used: 600, included_remaining: 1200, extra_remaining: 0, total_remaining: 1200 };
  const s = timeStatusFromRow(row)!;
  assert.deepEqual(s, { state: "trial", planId: null, periodEnd: null, includedTotal: 1800, includedUsed: 600, includedRemaining: 1200, extraRemaining: 0, totalRemaining: 1200 });
  assert.deepEqual(timeStatusFromJson(JSON.parse(JSON.stringify(s))), s);
  assert.equal(timeStatusFromRow({ ...row, state: "otro" }), null);
  assert.equal(timeStatusFromRow({ ...row, total_remaining: "x" }), null);
  assert.equal(timeStatusFromJson(null), null);
});

test("formato de duraciones", () => {
  assert.equal(formatDuration(180000), "50 h");
  assert.equal(formatDuration(4800), "1 h 20 min");
  assert.equal(formatDuration(1500), "25 min");
  assert.equal(formatDuration(30), "menos de 1 min");
  assert.equal(formatDuration(0), "0 min");
  assert.equal(formatDuration(-5), "0 min");
});

test("aviso de tiempo (rediseño): con ≈10 % restante o agotado; con horas extra, cuando también se acaban", () => {
  assert.equal(timeView(null), null);
  assert.equal(timeView(T({}))!.showInChat, false);
  // 20 h incluidas: el aviso sale con 2 h o menos (no con 3 h 20 min).
  assert.equal(timeView(T({ includedUsed: 60000, includedRemaining: 12000, totalRemaining: 12000 }))!.low, false);
  const low = timeView(T({ includedUsed: 66000, includedRemaining: 6000, totalRemaining: 6000 }))!;
  assert.deepEqual([low.low, low.lowText, low.text], [true, "Te queda poco tiempo de conversación este mes", "Te quedan 1 h 40 min de conversación"]);
  assert.equal(timeView(T({ includedUsed: 66000, includedRemaining: 6000, extraRemaining: 7200, totalRemaining: 13200 }))!.low, false);
  assert.equal(timeView(T({ includedUsed: 72000, includedRemaining: 0, extraRemaining: 500, totalRemaining: 500 }))!.low, true);
  // Prueba de 30 min: el aviso, con 3 min o menos.
  const trial = timeView(T({ state: "trial", planId: null, includedTotal: 1800, includedUsed: 1300, includedRemaining: 500, totalRemaining: 500 }))!;
  assert.deepEqual([trial.low, trial.text], [false, "Te quedan 8 min de tu prueba gratuita"]);
  const trialLow = timeView(T({ state: "trial", includedTotal: 1800, includedUsed: 1650, includedRemaining: 150, totalRemaining: 150 }))!;
  assert.deepEqual([trialLow.low, trialLow.lowText], [true, "Te queda poco tiempo de tu prueba gratuita"]);
  // Solo horas añadidas (sin plan): aviso con 6 min o menos.
  assert.equal(timeView(T({ state: "credits_only", planId: null, includedTotal: 0, includedRemaining: 0, extraRemaining: 300, totalRemaining: 300 }))!.low, true);
  const end = timeView(T({ state: "trial", includedTotal: 1800, includedUsed: 1800, includedRemaining: 0, totalRemaining: 0 }))!;
  assert.deepEqual([end.exhausted, end.showInChat, end.text], [true, true, "Has usado los 30 minutos de tu prueba gratuita"]);
  assert.equal(timeView(T({ includedUsed: 72000, includedRemaining: 0, totalRemaining: 0 }))!.text, "Has utilizado el tiempo incluido en tu plan");
});

test("Mis prestaciones: lo disponible con su total; lo no incluido, sin más", () => {
  const rows = benefitRows(T({ includedUsed: 45000, includedRemaining: 27000, extraRemaining: 3600, totalRemaining: 30600 }), {
    photos: 30,
    audio: 10,
    videos: 1,
    usage: [{ kind: "photo", used: 25 }, { kind: "audio", used: 10 }],
  });
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.deepEqual([by.chat.label, by.chat.value, by.chat.detail], ["Conversación", "8 h 30 min disponibles", "de 20 h incluidas este mes · 1 h añadidas con créditos (no caducan)"]);
  assert.deepEqual([by.photo.value, by.photo.detail], ["5 disponibles", "de 30 incluidas este mes"]);
  assert.deepEqual([by.audio.value, by.audio.detail], ["0 disponibles", "de 10 incluidas este mes"]);
  assert.deepEqual([by.video.value, by.video.detail], ["1 disponible", "de 1 incluido este mes"]);
  const trial = benefitRows(T({ state: "trial", planId: null, includedTotal: 1800, includedUsed: 0, includedRemaining: 1800, totalRemaining: 1800 }), null, { used: 0, total: 1 });
  assert.deepEqual(trial.map((r) => [r.key, r.value, r.detail]), [
    ["chat", "30 min disponibles", "de 30 min incluidas en tu prueba gratuita"],
    ["photo", "1 disponible", "de 1 incluida en tu prueba gratuita"],
    ["audio", "No incluidas", null],
    ["video", "No incluidos", null],
  ]);
  const co = benefitRows(T({ state: "credits_only", planId: null, includedTotal: 0, includedRemaining: 0, totalRemaining: 0 }), null);
  assert.deepEqual([co[0].value, co[0].detail], ["Sin tiempo disponible", null]);
});

test("parejas: «X de Y» solo cuando procede; credits_only y elección pendiente", () => {
  assert.equal(partnersLine({ held: 0, allowance: 2, active: 0, state: "plan" }), null);
  assert.equal(partnersLine({ held: 2, allowance: 3, active: 2, state: "plan" }), "2 de 3 parejas en tu plan");
  assert.equal(partnersLine({ held: 3, allowance: 2, active: 2, state: "plan" }), "2 de 2 parejas activas en tu plan");
  assert.equal(partnersLine({ held: 3, allowance: 2, active: 0, state: "plan" }), "Elige 2 parejas para seguir en tu plan");
  assert.equal(partnersLine({ held: 1, allowance: 1, active: 1, state: "trial" }), "1 de 1 pareja en tu prueba");
  assert.equal(partnersLine({ held: 3, allowance: 1, active: 1, state: "credits_only" }), "1 pareja activa con créditos · el resto se conservan");
  assert.equal(partnersLine({ held: 3, allowance: 1, active: 0, state: "credits_only" }), "Elige 1 pareja para seguir con créditos");
});

/* ---------------------------------------------------------------------------------------- Latido */

test("latido: solo con la pestaña visible y actividad en el último minuto", () => {
  assert.equal(HEARTBEAT_MS, 15_000);
  assert.ok(HEARTBEAT_MS < 20_000, "el servidor solo cuenta huecos de hasta 20 s");
  const now = 1_000_000;
  assert.equal(shouldBeat({ visible: true, lastActivity: now - 5_000, now }), true);
  assert.equal(shouldBeat({ visible: false, lastActivity: now - 5_000, now }), false, "segundo plano o pantalla apagada");
  assert.equal(shouldBeat({ visible: true, lastActivity: now - ACTIVITY_WINDOW_MS - 1, now }), false, "inactividad");
});
