import sharp from "sharp";

/**
 * Huella perceptiva (dHash de 64 bits) para detectar una foto generada que sale casi IGUAL que una imagen anterior (el
 * retrato de referencia o la foto previa). Los modelos de edición a veces devuelven la imagen de entrada con cambios
 * mínimos en lugar de la escena pedida (auditoría de fotos, 2027-01-02). Solo compara estructura en escala de grises a
 * 9×8: dos fotos de la misma persona en escenas distintas quedan lejos; una copia recodificada o apenas retocada, cerca.
 * No guarda ni envía nada: se calcula en memoria en el servidor.
 */
export async function dHash(bytes: Uint8Array): Promise<bigint> {
  const px = await sharp(bytes).rotate().greyscale().resize(9, 8, { fit: "fill" }).raw().toBuffer();
  let h = BigInt(0);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      h = (h << BigInt(1)) | (px[y * 9 + x] > px[y * 9 + x + 1] ? BigInt(1) : BigInt(0));
    }
  }
  return h;
}

/** Bits distintos entre dos huellas (0 = idénticas, 64 = opuestas). */
export function hammingDistance(a: bigint, b: bigint): number {
  let x = a ^ b;
  let n = 0;
  while (x) {
    n += Number(x & BigInt(1));
    x >>= BigInt(1);
  }
  return n;
}

/**
 * Hasta cuántos bits distintos se considera «casi la misma imagen». Estricto a propósito: solo copias o variaciones
 * mínimas. Con la misma escena y otra pose («una más») la estructura cambia bastante más.
 */
export const NEAR_DUPLICATE_BITS = 6;

/** ¿La imagen nueva es casi igual que alguna de las anteriores? Devuelve la distancia mínima (o null sin comparación). */
export async function nearestDistance(candidate: Uint8Array, previous: Uint8Array[]): Promise<number | null> {
  if (!previous.length) return null;
  const c = await dHash(candidate);
  let best: number | null = null;
  for (const p of previous) {
    const d = hammingDistance(c, await dHash(p));
    if (best === null || d < best) best = d;
  }
  return best;
}
