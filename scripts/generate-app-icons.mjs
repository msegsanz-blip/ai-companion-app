// Genera los iconos de la app instalada (pantalla de inicio de iOS y Android, instalación PWA) y el favicon a partir
// del icono de lofyou, sin redibujarlo ni cambiar colores o proporciones. Uso: node scripts/generate-app-icons.mjs
//
// Original: assets/brand/lofyou_icono_app.jpg (1254 × 1254): isotipo de lofyou (degradado rosa–granate) sobre fondo
// negro. El dibujo ocupa el 84 % del alto y está desplazado ~1 % respecto al centro del lienzo; aquí solo se recentra
// (misma escala, mismo fondo). (Antes: assets/brand/lofyou_isotipo.webp y Kascai_isotipo.webp, que se conservan.)
// - iOS (apple-icon.png, 180) y «any» (192, 512): el icono tal cual, con su fondo negro.
// - Android «maskable»: el lanzador recorta el icono con su forma; todo el dibujo dentro de la zona segura (círculo
//   centrado de radio 40 % del lado), sobre el mismo fondo negro a sangre.
// - favicon.ico: 16, 32 y 48 px.
import sharp from "sharp";
import { mkdirSync, writeFileSync } from "node:fs";

const SRC = "assets/brand/lofyou_icono_app.jpg";
const INK = 40; // un píxel con algún canal > 40 es dibujo; por debajo, fondo negro (ruido del JPEG)
const BLACK = { r: 0, g: 0, b: 0, alpha: 1 };

/** Dibujo recortado (con su fondo negro alrededor) y su radio máximo desde el centro. */
async function loadArt() {
  const { data, info } = await sharp(SRC).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      if (Math.max(data[i], data[i + 1], data[i + 2]) > INK) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    }
  const pad = 6; // margen negro del propio original, para no cortar el antialias del borde
  const box = { left: x0 - pad, top: y0 - pad, width: x1 - x0 + 1 + 2 * pad, height: y1 - y0 + 1 + 2 * pad };
  const crop = await sharp(SRC).extract(box).png().toBuffer();
  let r = 0;
  const cx = (x0 + x1 + 1) / 2, cy = (y0 + y1 + 1) / 2;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = (y * w + x) * 3;
      if (Math.max(data[i], data[i + 1], data[i + 2]) > INK) r = Math.max(r, Math.hypot(x + 0.5 - cx, y + 0.5 - cy));
    }
  return { crop, box, side: w, art: [x1 - x0 + 1, y1 - y0 + 1], radius: r };
}

/** Lienzo negro cuadrado con el dibujo centrado, escalado sin deformar. */
async function render(a, size, scale) {
  const w = Math.round(a.box.width * scale), h = Math.round(a.box.height * scale);
  const scaled = await sharp(a.crop).resize(w, h, { kernel: "lanczos3", fit: "fill" }).toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background: BLACK } })
    .composite([{ input: scaled, left: Math.round((size - w) / 2), top: Math.round((size - h) / 2) }])
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toBuffer();
}

const a = await loadArt();
const same = (s) => s / a.side; // misma escala que el original
const safe = (s) => (s * 0.4 * 0.96) / a.radius; // zona segura de «maskable» con un 4 % de holgura
mkdirSync("public/icons", { recursive: true });
const out = {
  "src/app/apple-icon.png": await render(a, 180, same(180)),
  "public/icons/icon-192.png": await render(a, 192, same(192)),
  "public/icons/icon-512.png": await render(a, 512, same(512)),
  "public/icons/maskable-192.png": await render(a, 192, safe(192)),
  "public/icons/maskable-512.png": await render(a, 512, safe(512)),
};
for (const [f, b] of Object.entries(out)) writeFileSync(f, b);

// favicon.ico con PNG incrustados (16, 32, 48); los lectores de ICO exigen PNG RGBA (aquí, opaco).
const pngs = await Promise.all([16, 32, 48].map(async (s) => sharp(await render(a, s, same(s))).ensureAlpha().png({ compressionLevel: 9 }).toBuffer()));
const head = Buffer.alloc(6 + 16 * pngs.length);
head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
let off = head.length;
pngs.forEach((p, i) => {
  const s = [16, 32, 48][i], e = 6 + 16 * i;
  head.writeUInt8(s, e); head.writeUInt8(s, e + 1); head.writeUInt8(0, e + 2); head.writeUInt8(0, e + 3);
  head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6); head.writeUInt32LE(p.length, e + 8); head.writeUInt32LE(off, e + 12);
  off += p.length;
});
writeFileSync("src/app/favicon.ico", Buffer.concat([head, ...pngs]));
console.log(JSON.stringify({ source: SRC, art: a.art, radius: Math.round(a.radius), made: [...Object.keys(out), "src/app/favicon.ico"] }, null, 1));
