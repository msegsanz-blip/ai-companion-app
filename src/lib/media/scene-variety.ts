import type { ChatMessage } from "@/lib/types";

/**
 * Variedad entre fotos (prueba real 2027-01-02): con la misma petición, el compositor devolvía el MISMO texto de escena
 * y el generador, con el mismo prompt, la misma composición con cambios menores. Aquí, sin red: las escenas de las
 * fotos ya enviadas y la comparación de una escena nueva con ellas.
 */

/** Escenas de las últimas fotos enviadas por la pareja (de la más antigua a la más reciente). */
export function previousPhotoScenes(history: ChatMessage[], max = 5): string[] {
  return history
    .filter((m) => m.role === "assistant" && m.kind === "image" && m.status !== "failed" && typeof m.scene === "string" && m.scene.trim())
    .slice(-max)
    .map((m) => m.scene!.trim());
}

const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2),
  );

/** Parecido entre dos escenas (Jaccard de palabras, 0 a 1). */
export function sceneSimilarity(a: string, b: string): number {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return common / (A.size + B.size - common);
}

/** A partir de aquí, la escena se considera repetida (mismo plano descrito casi con las mismas palabras). */
export const REPEATED_SCENE_SIMILARITY = 0.8;

/** La escena anterior que la nueva repite, o null. */
export function repeatedScene(scene: string, previous: string[], threshold = REPEATED_SCENE_SIMILARITY): string | null {
  let best: { s: string; v: number } | null = null;
  for (const p of previous) {
    const v = sceneSimilarity(scene, p);
    if (!best || v > best.v) best = { s: p, v };
  }
  return best && best.v >= threshold ? best.s : null;
}
