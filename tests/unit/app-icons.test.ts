import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import sharp from "sharp";

const root = (p: string) => new URL(`../../${p}`, import.meta.url);
const src = (p: string) => readFileSync(root(p), "utf8");
const ICONS = [
  { file: "src/app/apple-icon.png", size: 180, opaque: true },
  { file: "public/icons/icon-192.png", size: 192, opaque: true },
  { file: "public/icons/icon-512.png", size: 512, opaque: true },
  { file: "public/icons/maskable-192.png", size: 192, opaque: true },
  { file: "public/icons/maskable-512.png", size: 512, opaque: true },
];
const ORIGINAL_RATIO = 888 / 1054; // dibujo del isotipo en el original (assets/brand/lofyou_icono_app.jpg), sin márgenes

async function pixels(file: string) {
  const { data, info } = await sharp(readFileSync(root(file))).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}

test("iconos PNG cuadrados en los tamaños de iOS y Android, con la proporción del isotipo original", async () => {
  for (const icon of ICONS) {
    const meta = await sharp(readFileSync(root(icon.file))).metadata();
    assert.equal(meta.format, "png", icon.file);
    assert.equal(meta.width, icon.size, icon.file);
    assert.equal(meta.height, icon.size, icon.file);
    const { data, w, h } = await pixels(icon.file);
    // Encuadre del dibujo: píxeles del color de marca (degradado rosa–burdeos: rojo dominante sobre el verde).
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (data[i + 3] > 128 && data[i] > 100 && data[i] - data[i + 1] > 70) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      }
    const ratio = (x1 - x0 + 1) / (y1 - y0 + 1);
    assert.ok(Math.abs(ratio - ORIGINAL_RATIO) < 0.03, `${icon.file}: proporción ${ratio.toFixed(3)}`);
    // Centrado (±2 px) y sin tocar los bordes del lienzo (sin recortes).
    assert.ok(Math.abs((x0 + x1) / 2 - (w - 1) / 2) <= 2 && Math.abs((y0 + y1) / 2 - (h - 1) / 2) <= 2, `${icon.file}: centrado`);
    assert.ok(x0 > 0 && y0 > 0 && x1 < w - 1 && y1 < h - 1, `${icon.file}: recortado`);
    // Fondo negro opaco, como el original: esquinas.
    for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) {
      const i = (y * w + x) * 4;
      assert.deepEqual([...data.subarray(i, i + 4)], [0, 0, 0, 255], `${icon.file}: esquina no negra`);
    }
  }
});

test("maskable: todo el isotipo dentro de la zona segura (círculo de radio 40 % del lado)", async () => {
  for (const file of ["public/icons/maskable-192.png", "public/icons/maskable-512.png"]) {
    const { data, w, h } = await pixels(file);
    let max = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (Math.max(data[i], data[i + 1], data[i + 2]) > 40) max = Math.max(max, Math.hypot(x + 0.5 - w / 2, y + 0.5 - h / 2)); // dibujo
      }
    assert.ok(max <= 0.4 * w, `${file}: ${max.toFixed(1)} > ${0.4 * w}`);
  }
});

test("favicon.ico: 16, 32 y 48 px con el isotipo sobre negro", async () => {
  const ico = readFileSync(root("src/app/favicon.ico"));
  assert.equal(ico.readUInt16LE(2), 1);
  const sizes = [];
  for (let i = 0; i < ico.readUInt16LE(4); i++) {
    const e = 6 + 16 * i, png = ico.subarray(ico.readUInt32LE(e + 12), ico.readUInt32LE(e + 12) + ico.readUInt32LE(e + 8));
    const meta = await sharp(png).metadata();
    assert.equal(meta.format, "png");
    sizes.push(meta.width);
  }
  assert.deepEqual(sizes, [16, 32, 48]);
});

test("manifiesto e iOS: iconos «any» y «maskable», apple-touch-icon, nombre «lofyou» y sin pantalla completa", () => {
  const m = src("src/app/manifest.ts");
  for (const s of [192, 512]) {
    assert.match(m, new RegExp(`src: "/icons/icon-${s}\\.png", sizes: "${s}x${s}", type: "image/png", purpose: "any"`));
    assert.match(m, new RegExp(`src: "/icons/maskable-${s}\\.png", sizes: "${s}x${s}", type: "image/png", purpose: "maskable"`));
  }
  assert.match(m, /name: "lofyou"/);
  assert.match(m, /short_name: "lofyou"/);
  assert.match(m, /start_url: "\/parejas"/);
  const layout = src("src/app/layout.tsx");
  assert.match(layout, /"apple-mobile-web-app-title": "lofyou"/);
  assert.doesNotMatch(layout, /appleWebApp\s*:/); // añadiría mobile-web-app-capable (pantalla completa en iOS)
});
