import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LEGAL_VERSION } from "./config";
import { scheduleWelcome } from "@/lib/email/server";

/**
 * Tareas tras un acceso correcto, con la sesión del propio usuario (RLS):
 * - registra la verificación de edad ya superada (la exige el proxy antes de /acceder);
 * - registra la aceptación de los textos legales con su versión (si la aceptó en este acceso);
 * - decide el destino: /crear si aún no tiene pareja, «Mis parejas» (/parejas) si ya la tiene. Nunca la última
 *   conversación: el chat solo se abre al elegir una pareja o con un enlace directo a ella (/chat?p=<id>).
 * - programa el correo de bienvenida si es el primer acceso (después de responder; nunca bloquea ni cambia el acceso).
 * Nunca registra el correo, el código ni los tokens.
 */
export async function afterLogin(supabase: SupabaseClient, userId: string, opts: { acceptedTerms: boolean }): Promise<"/crear" | "/parejas"> {
  await supabase.rpc("record_age_verification", { p_method: "self_declaration" });
  if (opts.acceptedTerms) {
    await supabase
      .from("legal_acceptances")
      .upsert(
        ["terms", "privacy", "adult_policy"].map((document) => ({ user_id: userId, document, version: LEGAL_VERSION })),
        { onConflict: "user_id,document,version", ignoreDuplicates: true },
      );
  }
  scheduleWelcome(userId);
  const { data } = await supabase.from("characters").select("id").eq("user_id", userId).limit(1);
  return data && data.length > 0 ? "/parejas" : "/crear";
}

/** Cookie temporal que recuerda que el usuario aceptó los términos antes de ir a Google (10 minutos). */
export const TERMS_COOKIE = "kascai_terms";
