/**
 * Comprueba que la URL de Supabase y la clave pública pertenecen al mismo proyecto.
 * Las claves JWT de Supabase llevan la referencia del proyecto en el campo `ref`; si la URL tiene una errata,
 * todas las llamadas fallan con un error de red genérico. Nunca devuelve la clave, solo el diagnóstico.
 */
export type SupabaseConfigCheck = { ok: boolean; urlRef: string | null; keyRef: string | null; problem?: string };

export function supabaseRefFromUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname;
    const m = /^([a-z0-9]{20})\.supabase\.co$/.exec(host);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

export function supabaseRefFromKey(key: string | undefined): string | null {
  const payload = key?.split(".")[1];
  if (!payload) return null; // claves nuevas (sb_publishable_…) no llevan la referencia
  try {
    const json = JSON.parse(Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    return typeof json?.ref === "string" ? json.ref : null;
  } catch {
    return null;
  }
}

export function checkSupabaseConfig(url: string | undefined, anonKey: string | undefined): SupabaseConfigCheck {
  const urlRef = supabaseRefFromUrl(url);
  const keyRef = supabaseRefFromKey(anonKey);
  if (!url || !anonKey) return { ok: false, urlRef, keyRef, problem: "faltan variables" };
  if (!urlRef) return { ok: true, urlRef, keyRef }; // dominio propio: no se puede comprobar
  if (keyRef && keyRef !== urlRef) return { ok: false, urlRef, keyRef, problem: "la URL y la clave pública son de proyectos distintos (¿errata en la URL?)" };
  return { ok: true, urlRef, keyRef };
}
