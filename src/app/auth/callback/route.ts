import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/server/store";
import { afterLogin, TERMS_COOKIE } from "@/lib/auth/post-login";

/**
 * Retorno de OAuth (Google; Apple cuando se active). Canjea el código PKCE por la sesión, registra edad y
 * términos, y lleva a /crear o a «Mis parejas». Si falla, vuelve a /acceder con un aviso, sin detalles técnicos.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  if (!isSupabaseConfigured() || !code) return NextResponse.redirect(new URL("/acceder?error=oauth", url));

  const supabase = (await getSupabaseServerClient())!;
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) {
    console.info(JSON.stringify({ event: "auth", op: "oauth_callback", outcome: "failed", code: error?.code }));
    return NextResponse.redirect(new URL("/acceder?error=oauth", url));
  }
  const store = await cookies();
  const next = await afterLogin(supabase, data.user.id, { acceptedTerms: store.get(TERMS_COOKIE)?.value === "1" });
  store.delete(TERMS_COOKIE);
  console.info(JSON.stringify({ event: "auth", op: "oauth_callback", outcome: "ok", next }));
  return NextResponse.redirect(new URL(next, url));
}
