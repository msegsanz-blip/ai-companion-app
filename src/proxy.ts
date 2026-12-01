import { NextResponse, type NextRequest } from "next/server";
import { AGE_COOKIE, verifyAgeToken } from "@/lib/age/token";
import { isPublicPath } from "@/lib/age/public-paths";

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
  if (ok) return NextResponse.next();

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
