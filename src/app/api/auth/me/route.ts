import { connection, NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/server/store";

/** Datos mínimos de la cuenta para el menú de usuario (correo y proveedores). 401 sin sesión. */
export async function GET() {
  await connection(); // depende de la sesión: nunca se prerenderiza (aunque falten variables al compilar)
  if (!isSupabaseConfigured()) return NextResponse.json({ mode: "local" }, { headers: { "Cache-Control": "no-store" } });
  const supabase = (await getSupabaseServerClient())!;
  const { data } = await supabase.auth.getUser();
  if (!data.user) return NextResponse.json({ error: "Inicia sesión para continuar.", code: "auth_required" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const providers = (data.user.identities ?? []).map((i) => i.provider);
  return NextResponse.json({ mode: "supabase", email: data.user.email ?? null, providers }, { headers: { "Cache-Control": "no-store" } });
}
