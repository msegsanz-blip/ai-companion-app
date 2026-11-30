"use client";
import { createBrowserClient } from "@supabase/ssr";

/** Devuelve null mientras Supabase no esté configurado (modo demo). */
export function getSupabaseBrowserClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createBrowserClient(url, key);
}
