import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";

/** Cierra la sesión: invalida el token en Supabase y borra las cookies. Los datos de la cuenta se conservan. */
export async function POST() {
  const supabase = await getSupabaseServerClient();
  if (supabase) await supabase.auth.signOut();
  return NextResponse.json({ ok: true });
}
