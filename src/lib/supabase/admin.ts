import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Cliente con la clave de servicio (salta RLS). SOLO servidor y SOLO para escrituras que la app ya ha
 * autorizado: sesión verificada, moderación y firma del retrato. Toda consulta debe filtrar por el
 * usuario de la sesión. La clave nunca llega al navegador (no lleva prefijo NEXT_PUBLIC_).
 */
let client: SupabaseClient | null = null;

export function getSupabaseAdminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  client ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}
