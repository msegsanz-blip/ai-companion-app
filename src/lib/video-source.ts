/**
 * ¿Pide el usuario un vídeo a partir de una foto SUYA (una que él subió al chat)? Los vídeos solo parten de imágenes
 * generadas por Kascai, así que en ese caso se explica la limitación en lugar de animar otra imagen sin decirlo.
 * Sin modelo (gratis). Solo detecta referencias claras a fotos propias del usuario; «tu foto», «la que me mandaste»,
 * «la última foto» o «la de la playa» se refieren a fotos de la pareja.
 */
export function refersToUserPhoto(request: string): boolean {
  const t = request.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (!/\b(fotos?|imagen(es)?|selfies?|fotitos?)\b/.test(t)) return false;
  return (
    /\b(mi|mis)\s+(propias?\s+)?(fotos?|imagen(es)?|selfies?|fotitos?)\b/.test(t) ||
    /\b(fotos?|imagen|selfie|fotito)\s+(mia|mias|de mi|mio)\b/.test(t) ||
    /\b(fotos?|imagen|selfie|fotito)\s+(que|q)\s+(yo\s+)?(te\s+)?(he\s+|ha\s+)?(mande|mandado|envie|enviado|pase|pasado|subi|subido|adjunte|adjuntado|hice|hecho)\b/.test(t) ||
    /\b(fotos?|imagen|selfie)\s+(que\s+)?(te\s+)?acabo\s+de\s+(mandar|enviar|pasar|subir)\b/.test(t)
  );
}
