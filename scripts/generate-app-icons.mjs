// Genera los iconos de la app instalada (pantalla de inicio de iOS y Android, instalación PWA) a partir del isotipo
// de lofyou, sin redibujarlo ni cambiar sus colores o proporciones. Uso: node scripts/generate-app-icons.mjs
//
// Original: assets/brand/lofyou_isotipo.webp (275 × 325, fondo transparente): la «o» con degradado del logotipo de
// lofyou, extraída de la imagen de referencia quitando el fondo y la letra vecina. Su hueco central es TRANSPARENTE.
// (Antes: assets/brand/Kascai_isotipo.webp, 1290 × 1219, que se conserva.) Por eso:
// - iOS (apple-icon.png) rellena de negro la transparencia de los iconos: se compone sobre blanco opaco.
// - Android «maskable»: el lanzador recorta el icono con su forma (círculo, squircle, gota…) y exige fondo opaco a
//   sangre; el isotipo cabe entero en la zona segura (círculo centrado de radio 40 % del lado).
// - «any» (instalación en escritorio y lanzadores sin máscara): transparente, como el original.
// Limpieza: el original trae ruido casi invisible (opacidad ≤ 4/255) disperso por el lienzo; se elimina para que no
// ensucie el encuadre ni deje bruma alrededor. El antialias de los bordes (opacidad > 4) se conserva tal cual.
import sharp from "sharp";
import { mkdirSync } from "node:fs";

const SRC = "assets/brand/lofyou_isotipo.webp";
const NOISE = 4; // opacidad máxima del ruido que se elimina (de 255)
const WHITE = { r: 255, g: 255, b: 255, alpha: 1 };
const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };

/** Isotipo limpio y recortado a su dibujo, en RGBA crudo. */
async function loadArt() {
  const { data, info } = await sharp(SRC).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] <= NOISE) data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0;
      else { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    }
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const crop = Buffer.alloc(cw * ch * 4);
  for (let y = 0; y < ch; y++) data.copy(crop, y * cw * 4, ((y + y0) * w + x0) * 4, ((y + y0) * w + x1 + 1) * 4);
  // Distancia máxima de un píxel visible al centro del recorte (para la zona segura de «maskable»).
  let r = 0;
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) if (crop[(y * cw + x) * 4 + 3] > NOISE) r = Math.max(r, Math.hypot(x + 0.5 - cw / 2, y + 0.5 - ch / 2));
  return { crop, cw, ch, radius: r, box: [x0, y0, x1, y1] };
}

/** Compone el isotipo centrado en un lienzo cuadrado, escalado sin deformar (misma escala en ambos ejes). */
async function render(art, size, scale, background, out) {
  const w = Math.round(art.cw * scale), h = Math.round(art.ch * scale);
  const scaled = await sharp(art.crop, { raw: { width: art.cw, height: art.ch, channels: 4 } }).resize(w, h, { kernel: "lanczos3", fit: "fill" }).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background } })
    .composite([{ input: scaled, left: Math.round((size - w) / 2), top: Math.round((size - h) / 2) }])
    .png({ compressionLevel: 9 })
    .toFile(out);
  return { out, size, art: `${w}×${h}` };
}

const art = await loadArt();
const big = Math.max(art.cw, art.ch);
mkdirSync("public/icons", { recursive: true });
const made = [];
// iOS: fondo blanco; el isotipo ocupa el 72 % del lado (margen para las esquinas redondeadas de iOS).
made.push(await render(art, 180, (180 * 0.72) / big, WHITE, "src/app/apple-icon.png"));
// «any»: transparente, el isotipo ocupa el 86 % del lado.
for (const s of [192, 512]) made.push(await render(art, s, (s * 0.86) / big, CLEAR, `public/icons/icon-${s}.png`));
// «maskable»: fondo blanco a sangre; todo el dibujo dentro del círculo seguro (radio 40 % del lado), con un 4 % de holgura.
for (const s of [192, 512]) made.push(await render(art, s, (s * 0.4 * 0.96) / art.radius, WHITE, `public/icons/maskable-${s}.png`));
console.log(JSON.stringify({ source: SRC, artBox: art.box, art: `${art.cw}×${art.ch}`, made }, null, 1));
