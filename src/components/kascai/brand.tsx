import Image from "next/image";
import Link from "next/link";

/**
 * Logotipo de Kascai: el archivo oficial, tal cual (`public/brand/kascai-logo.webp`, 2000 × 665 con fondo
 * transparente), servido sin recomprimir. Es el único punto de uso del logo en la app.
 *
 * El archivo tiene márgenes transparentes amplios: el dibujo ocupa solo la zona [389, 128] – [1602, 528]. Para que el
 * logo ocupe en pantalla lo mismo que el anterior (caja de 75,7 × 32,4 px; cabecera, márgenes y alineación sin
 * cambios) se escala la imagen entera sin deformarla y se desplaza para compensar el margen transparente: el dibujo mide
 * 74,7 px de ancho (como el anterior), empieza a 1 px del borde izquierdo y apoya su línea base donde la tenía el
 * anterior. No se recorta (sin overflow-hidden): el archivo lleva una sombra muy tenue alrededor de las letras que se
 * desvanece hasta el borde de la imagen, y cortarla dejaría un rectángulo visible. La imagen no recibe clics
 * (pointer-events-none), así que lo que sobresale de la caja no tapa nada.
 */
const SRC = { w: 2000, h: 665 };
const ART = { x: 389, y: 128, w: 1214, h: 401 };
const BOX = { w: 75.7, h: 32.4 }; // caja del logotipo anterior (px)
const ART_W = 74.7; // ancho visible del logotipo anterior (px)
const LEFT = 1; // margen izquierdo visible del anterior (px)
const BASELINE = 25.3; // línea base del anterior, desde arriba (px)
const scale = ART_W / ART.w;
const rem = (px: number) => `${(px / 16).toFixed(4)}rem`;
const IMG_STYLE = {
  width: rem(SRC.w * scale),
  height: rem(SRC.h * scale),
  left: rem(LEFT - ART.x * scale),
  top: rem(BASELINE - (ART.y + ART.h) * scale),
  maxWidth: "none",
} as const;

export function KascaiLogo({ className = "", href = "/" }: { className?: string; href?: string | null }) {
  const mark = (
    <span className={`relative inline-block shrink-0 align-middle ${className}`} style={{ width: rem(BOX.w), height: rem(BOX.h) }}>
      <Image src="/brand/kascai-logo.webp" alt={href ? "" : "Kascai"} width={SRC.w} height={SRC.h} unoptimized loading="eager" className="pointer-events-none absolute select-none" style={IMG_STYLE} draggable={false} />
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
