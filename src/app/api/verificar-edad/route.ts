import { NextResponse } from "next/server";
import { AGE_COOKIE, AGE_COOKIE_MAX_AGE, MIN_AGE, ageFromBirthdate, createAgeToken } from "@/lib/age/token";

/**
 * Verificación de edad.
 * PROVISIONAL: autodeclaración de fecha de nacimiento + aceptación de términos.
 * PRODUCCIÓN: sustituir por un proveedor de verificación (estimación facial,
 * documento de identidad o verificación bancaria) y guardar el resultado en
 * `profiles.age_verified_at` / `profiles.age_verification_method` de Supabase.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as
    | { birthdate?: string; acceptTerms?: boolean; acceptRules?: boolean }
    | null;

  if (!body?.birthdate || !body.acceptTerms || !body.acceptRules) {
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
