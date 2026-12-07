import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Cierra la sesión en este dispositivo: revoca la sesión en Supabase (`signOut` con alcance local) y borra las cookies
 * de sesión aunque Supabase no responda. No borra la cuenta, la pareja ni ningún dato guardado. La verificación de
 * edad del dispositivo se conserva (no es una credencial).
 */
export async function POST() {
  const supabase = await getSupabaseServerClient();
  let outcome = "ok";
  if (supabase) {
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) outcome = "failed";
    console.info(JSON.stringify({ event: "auth", op: "logout", outcome, status: error?.status, name: error?.name }));
  }
  const res = NextResponse.json({ ok: true, next: "/acceder" }, { headers: { "Cache-Control": "no-store", "Clear-Site-Data": '"cache"' } });
  // Garantía: ninguna cookie de sesión de Supabase sobrevive al cierre (incluidas las troceadas `.0`, `.1`…). Se borran en el
  // mismo almacén de cookies que usa signOut para que esta escritura sea la última y prevalezca.
  const store = await cookies();
  for (const c of store.getAll()) {
    if (/^sb-.+-auth-token(\.\d+)?$/.test(c.name) || /^sb-.+-auth-token-code-verifier$/.test(c.name)) {
      store.set(c.name, "", { path: "/", maxAge: 0, expires: new Date(0), httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
    }
  }
  return res;
}
