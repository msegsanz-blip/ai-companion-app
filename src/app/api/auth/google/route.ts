import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/server/store";
import { authProviders } from "@/lib/auth/config";
import { TERMS_COOKIE } from "@/lib/auth/post-login";

/**
 * Inicia el acceso con Google (OAuth con PKCE gestionado por Supabase). El verificador PKCE queda en una cookie;
 * Google devuelve al usuario a /auth/callback. Solo disponible cuando AUTH_GOOGLE_ENABLED=true (configuración verificada).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  if (!isSupabaseConfigured() || !authProviders().google) return NextResponse.redirect(new URL("/acceder?error=provider", url));
  if (url.searchParams.get("terms") !== "1") return NextResponse.redirect(new URL("/acceder?error=terms", url));

  const supabase = (await getSupabaseServerClient())!;
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${url.origin}/auth/callback`, skipBrowserRedirect: true, queryParams: { prompt: "select_account" } },
  });
  if (error || !data.url) {
    console.info(JSON.stringify({ event: "auth", op: "oauth_start", provider: "google", outcome: "failed", code: error?.code }));
    return NextResponse.redirect(new URL("/acceder?error=oauth", url));
  }
  const res = NextResponse.redirect(data.url);
  res.cookies.set(TERMS_COOKIE, "1", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 600 });
  return res;
}
