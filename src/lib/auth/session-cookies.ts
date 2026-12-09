import "server-only";
import { cookies } from "next/headers";

/** Nombres de las cookies de sesión de Supabase (incluidas las troceadas `.0`, `.1`… y el verificador PKCE). */
export const isSupabaseSessionCookie = (name: string) => /^sb-.+-auth-token(\.\d+)?$/.test(name) || /^sb-.+-auth-token-code-verifier$/.test(name);

/** Borra todas las cookies de sesión de Supabase de esta respuesta, aunque Supabase no haya respondido. */
export async function clearSupabaseSessionCookies() {
  const store = await cookies();
  for (const c of store.getAll()) {
    if (isSupabaseSessionCookie(c.name)) {
      store.set(c.name, "", { path: "/", maxAge: 0, expires: new Date(0), httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
    }
  }
}
