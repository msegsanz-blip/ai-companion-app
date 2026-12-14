import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { AGE_COOKIE, verifyAgeToken } from "@/lib/age/token";
import { isKnownAppPath, isPublicPath } from "@/lib/age/public-paths";
import { isAccountRequiredPath } from "@/lib/auth/config";
import { hasSessionCookie } from "@/lib/auth/session-cookie";
import { deploymentMode } from "@/lib/deployment";
import { isSameOriginRequest, needsOriginCheck } from "@/lib/request-origin";

/**
 * Puerta de acceso para adultos: crear pareja, chat y todas las APIs exigen una
 * cookie de verificación de edad válida y firmada. La landing ("/" exacto), las
 * páginas legales y la propia verificación son públicas (ver isPublicPath).
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // CSRF: las APIs que modifican datos o generan costes solo aceptan peticiones del propio sitio.
  if (needsOriginCheck(request.method, pathname) && !isSameOriginRequest(request.headers)) {
    console.info(JSON.stringify({ event: "security", op: "origin_check", outcome: "blocked", method: request.method, path: pathname }));
    return NextResponse.json({ error: "Petición no permitida.", code: "origin" }, { status: 403 });
  }
  // Tras declararse menor, la puerta de edad muestra directamente el bloqueo (no un formulario que no sirve).
  if (pathname === "/verificar-edad" && request.cookies.get("age_blocked")?.value === "1") {
    return NextResponse.redirect(new URL("/bloqueado", request.url));
  }
  // Portada con sesión: se sirve su variante estática con la cabecera de usuario (la dirección sigue siendo «/»). Solo
  // mira si existe la cookie de sesión; no autentica (ver src/lib/auth/session-cookie.ts).
  if (pathname === "/" && hasSessionCookie(request.cookies.getAll())) {
    const url = request.nextUrl.clone();
    url.pathname = "/inicio-con-sesion";
    return NextResponse.rewrite(url);
  }
  if (isPublicPath(pathname)) return NextResponse.next(); // sin contenido privado ni llamadas de pago
  // Ruta que no existe: se muestra la 404 en español sin pasar por la puerta de edad (UX-031). La 404 es estática y
  // sin contenido privado; las rutas reales (y cualquier variante codificada de ellas) siguen protegidas.
  if (!isKnownAppPath(pathname)) return NextResponse.next();
  // Configuración incompleta (o Vercel sin Supabase): nunca se abre en modo local, sin cuentas ni cobros.
  if (deploymentMode() === "misconfigured") {
    console.error(JSON.stringify({ event: "security", op: "deployment_mode", outcome: "misconfigured", path: pathname }));
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Servicio no disponible temporalmente.", code: "unavailable" }, { status: 503 });
    return new NextResponse("Kascai no está disponible temporalmente. Inténtalo más tarde.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }

  if (request.cookies.get("age_blocked")?.value === "1") {
    return NextResponse.redirect(new URL("/bloqueado", request.url));
  }

  const ok = await verifyAgeToken(request.cookies.get(AGE_COOKIE)?.value);
  if (ok) return accountGate(request);

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Verificación de edad requerida", code: "age_required" }, { status: 403 });
  }
  const url = new URL("/verificar-edad", request.url);
  // Se conserva la consulta (p. ej. /acceder?modo=registro) para volver exactamente a la acción elegida.
  url.searchParams.set("next", pathname + request.nextUrl.search);
  return NextResponse.redirect(url);
}

export const config = {
  // Todo pasa por la puerta de edad, incluidas las imágenes privadas de /api/media.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

/**
 * Con cuentas (Supabase configurado): renueva la sesión en cada petición y exige haber iniciado sesión en
 * /crear, /chat y las APIs privadas. La identidad se valida con Supabase Auth (getUser), no solo por la cookie.
 * Sin Supabase (solo fuera de Vercel, ver deploymentMode), la app sigue en modo local de desarrollo.
 */
async function accountGate(request: NextRequest) {
  if (deploymentMode() === "local") return NextResponse.next();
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
