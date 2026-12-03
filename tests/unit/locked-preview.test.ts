import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { makeLockedPreview } from "../../src/lib/media/locked-preview.ts";

test("vista previa bloqueada: generada en servidor, pequeña, difuminada y distinta del original", async () => {
  // Imagen de prueba con detalle fino (tablero de ajedrez): el difuminado debe eliminarlo.
  const w = 800, h = 1064;
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.fill(((x >> 3) + (y >> 3)) % 2 ? 255 : 0, (y * w + x) * 3, (y * w + x) * 3 + 3);
  const original = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).webp().toBuffer();
  const preview = await makeLockedPreview(new Uint8Array(original));
  const meta = await sharp(preview.bytes).metadata();
  assert.equal(preview.mime, "image/webp");
  assert.ok((meta.width ?? 0) <= 480, "reducida");
  assert.notDeepEqual(Buffer.from(preview.bytes), original);
  const stats = await sharp(preview.bytes).stats();
  // Un tablero sin difuminar tiene desviación ~127; difuminado, el detalle desaparece.
  assert.ok(stats.channels[0].stdev < 20, `difuminada (desviación ${stats.channels[0].stdev.toFixed(1)})`);
});
