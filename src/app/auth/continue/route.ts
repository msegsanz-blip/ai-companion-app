import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/server/store";

/** Usuario con sesión: lleva a «Mis parejas» si ya tiene pareja o a /crear si no (decidido en el servidor; nunca al último chat). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  if (!isSupabaseConfigured()) return NextResponse.redirect(new URL("/crear", url));
  const supabase = (await getSupabaseServerClient())!;
  const { data } = await supabase.auth.getUser();
  if (!data.user) return NextResponse.redirect(new URL("/acceder", url));
  const { data: chars } = await supabase.from("characters").select("id").eq("user_id", data.user.id).limit(1);
  return NextResponse.redirect(new URL(chars && chars.length > 0 ? "/parejas" : "/crear", url));
}
