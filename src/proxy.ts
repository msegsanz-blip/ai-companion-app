import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { AGE_COOKIE, verifyAgeToken } from "@/lib/age/token";
import { isPublicPath } from "@/lib/age/public-paths";
import { isAccountRequiredPath } from "@/lib/auth/config";

/**
 * Puerta de acceso para adultos: crear pareja, chat y todas las APIs exigen una
 * cookie de verificación de edad válida y firmada. La landing ("/" exacto), las
 * páginas legales y la propia verificación son públicas (ver isPublicPath).
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (isPublicPath(pathname)) return NextResponse.next();

  if (request.cookies.get("age_blocked")?.value === "1") {
    return NextResponse.redirect(new URL("/bloqueado", request.url));
  }

  const ok = await verifyAgeToken(request.cookies.get(AGE_COOKIE)?.value);
  if (ok) return accountGate(request);

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Verificación de edad requerida" }, { status: 403 });
  }
  const url = new URL("/verificar-edad", request.url);
  url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}

export const config = {
  // Todo pasa por la puerta de edad, incluidas las imágenes privadas de /api/media.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

const supabaseConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY && process.env.SUPABASE_SERVICE_ROLE_KEY);

/**
 * Con cuentas (Supabase configurado): renueva la sesión en cada petición y exige haber iniciado sesión en
 * /crear, /chat y las APIs privadas. La identidad se valida con Supabase Auth (getUser), no solo por la cookie.
 * Sin Supabase, la app sigue en modo local (temporal).
 */
async function accountGate(request: NextRequest) {
  if (!supabaseConfigured()) return NextResponse.next();
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookieOptions: { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const { pathname } = request.nextUrl;
  const { data } = await supabase.auth.getUser();
  if (data.user || !isAccountRequiredPath(pathname)) return response;
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Inicia sesión para continuar.", code: "auth_required" }, { status: 401 });
  const url = new URL("/acceder", request.url);
  url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}
