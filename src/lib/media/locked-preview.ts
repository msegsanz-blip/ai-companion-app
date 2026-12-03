import sharp from "sharp";

/**
 * Vista previa de una foto bloqueada, generada en el SERVIDOR (nunca un filtro CSS sobre el original):
 * reducida y muy difuminada, de modo que no se puede reconstruir la imagen. El original se guarda aparte,
 * en un bucket sin acceso para el usuario, y solo se entrega tras desbloquearla.
 */
export async function makeLockedPreview(original: Uint8Array): Promise<{ bytes: Uint8Array; mime: string }> {
  const out = await sharp(original).resize({ width: 480, withoutEnlargement: true }).blur(28).webp({ quality: 55 }).toBuffer();
  return { bytes: new Uint8Array(out), mime: "image/webp" };
}
