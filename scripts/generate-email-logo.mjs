// Genera public/email/kascai-logo.png para los correos a partir del logotipo OFICIAL de lofyou
// (public/brand/lofyou-logo.webp, 1322 × 433, fondo transparente; dibujo en [6, 6] – [1315, 426]).
// La ruta y el tamaño del archivo (744 × 247 px, 3× su tamaño en el correo: 248 × 82) se conservan para no cambiar
// ninguna URL. No se redibuja nada: el dibujo se escala sin deformar para ocupar la misma zona que el logotipo anterior
// (la zona visible del de Kascai en ese lienzo: 451 × 149 px desde [145, 48]), centrado en ella, y se asienta sobre el
// color de fondo de la cabecera del correo (cream, #fbf6ee). Formato PNG porque Outlook de escritorio no muestra WebP;
// fondo opaco para que el modo oscuro de algunos clientes no deje el logotipo sobre un fondo oscuro.
// Uso: node scripts/generate-email-logo.mjs
import sharp from "sharp";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const SRC = `${root}public/brand/lofyou-logo.webp`;
const OUT = `${root}public/email/kascai-logo.png`;
const CANVAS = { w: 744, h: 247 };
const OLD_SCALE = 744 / 2000; // logotipo anterior: 2000 × 665, dibujo en [389, 128] – [1602, 528]
const AREA = { x: 389 * OLD_SCALE, y: 128 * OLD_SCALE, w: 1214 * OLD_SCALE, h: 401 * OLD_SCALE };
const ART = { x: 6, y: 6, w: 1310, h: 421 };
const meta = await sharp(SRC).metadata();
if (meta.width !== 1322 || meta.height !== 433) throw new Error(`logotipo inesperado: ${meta.width}×${meta.height}`);
const scale = Math.min(AREA.w / ART.w, AREA.h / ART.h);
const w = Math.round(meta.width * scale), h = Math.round(meta.height * scale);
const logo = await sharp(SRC).resize(w, h, { kernel: "lanczos3", fit: "fill" }).png().toBuffer();
const left = Math.round(AREA.x + (AREA.w - ART.w * scale) / 2 - ART.x * scale);
const top = Math.round(AREA.y + (AREA.h - ART.h * scale) / 2 - ART.y * scale);
await sharp({ create: { width: CANVAS.w, height: CANVAS.h, channels: 3, background: "#fbf6ee" } })
  .composite([{ input: logo, left, top }])
  .png({ compressionLevel: 9, palette: false })
  .toFile(OUT);
const out = await sharp(OUT).metadata();
console.log(`${OUT}: ${out.width}×${out.height} ${out.format}; logotipo ${w}×${h} en (${left}, ${top})`);
