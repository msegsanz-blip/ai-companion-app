import { NextResponse } from "next/server";
import { AGE_COOKIE, AGE_COOKIE_MAX_AGE, MIN_AGE, ageFromBirthdate, createAgeToken } from "@/lib/age/token";

/**
 * Puerta de edad por AUTODECLARACIÓN (decisión de lanzamiento: sin proveedor externo de verificación).
 * No es una verificación efectiva de edad y no debe presentarse así: el usuario declara su fecha de
 * nacimiento y su mayoría de edad y acepta las normas de contenido. Al iniciar sesión se registra en
 * `profiles.age_verification_method = 'self_declaration'`. Los menores quedan bloqueados (cookie
 * `age_blocked`, un año) y, con esa cookie, esta ruta no vuelve a emitir el acceso.
 * `acceptTerms` se admite como nombre anterior de `declareAdult` (pruebas y clientes antiguos).
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as
    | { birthdate?: string; declareAdult?: boolean; acceptTerms?: boolean; acceptRules?: boolean }
    | null;

  if (isBlocked(request)) {
    return NextResponse.json({ error: "underage" }, { status: 403 });
  }

  if (!body?.birthdate || !(body.declareAdult ?? body.acceptTerms) || !body.acceptRules) {
    return NextResponse.json({ error: "Completa todos los campos." }, { status: 400 });
  }

  const age = ageFromBirthdate(body.birthdate);
  if (age === null || age > 120) {
    return NextResponse.json({ error: "Fecha de nacimiento no válida." }, { status: 400 });
  }

  const secure = process.env.NODE_ENV === "production";

  if (age < MIN_AGE) {
    const res = NextResponse.json({ error: "underage" }, { status: 403 });
    // Bloqueo persistente para impedir reintentos inmediatos cambiando la fecha.
    res.cookies.set("age_blocked", "1", { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: 60 * 60 * 24 * 365 });
    return res;
  }

  let token: string;
  try {
    token = await createAgeToken("self_declaration");
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Servidor mal configurado: falta AGE_GATE_SECRET." }, { status: 500 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(AGE_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: AGE_COOKIE_MAX_AGE,
  });
  return res;
}

function isBlocked(request: Request): boolean {
  const cookie = request.headers.get("cookie") ?? "";
  return cookie.split(";").some((c) => c.trim() === "age_blocked=1");
}
