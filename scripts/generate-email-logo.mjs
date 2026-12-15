// Genera public/email/kascai-logo.png para los correos a partir del logotipo OFICIAL (public/brand/kascai-logo.webp).
// No redibuja nada: el mismo archivo, entero (sin recortes, para no cortar su sombra tenue), escalado sin deformar
// a 744 × 247 px (3× su tamaño en el correo: 248 × 82) y asentado sobre el color de fondo de la cabecera del correo
// (cream, #fbf6ee: el fondo exterior del correo, donde va el logotipo). Formato PNG porque Outlook de escritorio no muestra WebP; fondo opaco para que el modo oscuro de
// algunos clientes no deje el logotipo (tinta oscura) sobre un fondo oscuro.
// Uso: node scripts/generate-email-logo.mjs
import sharp from "sharp";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const SRC = `${root}public/brand/kascai-logo.webp`;
const OUT = `${root}public/email/kascai-logo.png`;
const meta = await sharp(SRC).metadata();
if (meta.width !== 2000 || meta.height !== 665) throw new Error(`logotipo inesperado: ${meta.width}×${meta.height}`);
await sharp(SRC)
  .resize({ width: 744, kernel: "lanczos3" }) // alto proporcional (247 px): sin deformar
  .flatten({ background: "#fbf6ee" })
  .png({ compressionLevel: 9, palette: false })
  .toFile(OUT);
const out = await sharp(OUT).metadata();
console.log(`${OUT}: ${out.width}×${out.height} ${out.format}`);
