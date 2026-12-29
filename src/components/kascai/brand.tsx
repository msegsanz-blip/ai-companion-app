import Image from "next/image";
import Link from "next/link";

/**
 * Logotipo mostrado en la app (único punto de uso del logo).
 *
 * PRUEBA VISUAL (solo Preview): se muestra el logotipo de lofyou (`public/brand/lofyou-logo.webp`, 1322 × 433, fondo
 * transparente, obtenido de la imagen de referencia quitando el fondo gris claro) en lugar del de Kascai. No es un
 * cambio de marca: textos, nombre accesible, favicon y metadatos siguen siendo de Kascai, y el archivo original
 * (`public/brand/kascai-logo.webp`, 2000 × 665, dibujo en [389, 128] – [1602, 528]) se conserva para volver a él
 * cambiando solo `LOGO`.
 *
 * Misma caja (75,7 × 32,4 px), posición y alineación que el logotipo de Kascai: el dibujo se escala sin deformarlo ni
 * recortarlo para que quepa en la zona que ocupaba el de Kascai (74,7 × 24,7 px, a 1 px del borde izquierdo y desde
 * 0,6 px arriba), centrado en vertical dentro de ella. La imagen no recibe clics (pointer-events-none).
 */
const KASCAI = { src: "/brand/kascai-logo.webp", w: 2000, h: 665, art: { x: 389, y: 128, w: 1214, h: 401 } };
const LOFYOU = { src: "/brand/lofyou-logo.webp", w: 1322, h: 433, art: { x: 6, y: 6, w: 1310, h: 421 } };
const LOGO = LOFYOU;
const BOX = { w: 75.7, h: 32.4 }; // caja del logotipo (px)
const AREA = { left: 1, w: 74.7, baseline: 25.3 }; // zona visible del logotipo de Kascai (px)
const AREA_H = (KASCAI.art.h * AREA.w) / KASCAI.art.w;
const AREA_TOP = AREA.baseline - AREA_H;
const scale = Math.min(AREA.w / LOGO.art.w, AREA_H / LOGO.art.h);
const rem = (px: number) => `${(px / 16).toFixed(4)}rem`;
const IMG_STYLE = {
  width: rem(LOGO.w * scale),
  height: rem(LOGO.h * scale),
  left: rem(AREA.left + (AREA.w - LOGO.art.w * scale) / 2 - LOGO.art.x * scale),
  top: rem(AREA_TOP + (AREA_H - LOGO.art.h * scale) / 2 - LOGO.art.y * scale),
  maxWidth: "none",
} as const;

export function KascaiLogo({ className = "", href = "/" }: { className?: string; href?: string | null }) {
  const mark = (
    <span className={`relative inline-block shrink-0 align-middle ${className}`} style={{ width: rem(BOX.w), height: rem(BOX.h) }}>
      <Image src={LOGO.src} alt={href ? "" : "Kascai"} width={LOGO.w} height={LOGO.h} unoptimized loading="eager" className="pointer-events-none absolute select-none" style={IMG_STYLE} draggable={false} />
    </span>
  );
  return href ? (
    <Link href={href} aria-label="Kascai, inicio" className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand">
      {mark}
    </Link>
  ) : (
    mark
  );
}
