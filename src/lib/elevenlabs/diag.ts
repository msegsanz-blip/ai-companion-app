import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * DIAGNÓSTICO TEMPORAL de ElevenLabs en Vercel Preview (autorizado por el titular el 2026-12-24). Se retira al terminar.
 * - Solo en Preview (`VERCEL_ENV=preview`) y solo con el código de un solo uso cuyo SHA-256 está aquí (el código no está
 *   en el repositorio). Además, Preview está protegido por Vercel Authentication.
 * - Solo llamadas GRATUITAS a ElevenLabs: catálogo de modelos, ficha de una voz y dos peticiones de diálogo que
 *   ElevenLabs rechaza por validación (texto vacío): no generan audio ni consumen créditos.
 * - Nunca devuelve la clave: solo si existe, su longitud y si tiene el prefijo y los espacios esperados.
 * - Avisos de voz: solo el campo `notice` (código, motivo, etapa) de las referencias pedidas; nunca el contenido.
 */
const TOKEN_SHA256 = "d15c5632550fab820be538c1037648ef77754b4c3f1bd0663bf5b1a1304b614a";

export function diagAllowed(token: string | null): boolean {
  if (process.env.VERCEL_ENV !== "preview" || !token) return false;
  const got = createHash("sha256").update(token).digest();
  return timingSafeEqual(got, Buffer.from(TOKEN_SHA256, "hex"));
}

type Probe = { status: number | null; code?: string; type?: string; message?: string; ok?: boolean; ms: number };

async function probe(path: string, init: RequestInit, key: string): Promise<Probe> {
  const t0 = Date.now();
  try {
    const res = await fetch(`https://api.elevenlabs.io${path}`, { ...init, headers: { ...(init.headers ?? {}), "xi-api-key": key }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
    const body = await res.text();
    let detail: { status?: string; code?: string; type?: string; message?: string } | undefined;
    try {
      const j = JSON.parse(body) as { detail?: typeof detail | string };
      detail = typeof j.detail === "string" ? { message: j.detail } : j.detail;
    } catch {}
    return { status: res.status, ok: res.ok, code: detail?.status ?? detail?.code, type: detail?.type, message: detail?.message?.replace(/\s+/g, " ").slice(0, 200), ms: Date.now() - t0 };
  } catch (e) {
    return { status: null, message: e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 200) : "error", ms: Date.now() - t0 };
  }
}

export async function elevenLabsDiag(refs: string[]) {
  const raw = process.env.ELEVENLABS_API_KEY;
  const key = raw?.trim() ?? "";
  const keyInfo = { present: Boolean(raw), length: raw?.length ?? 0, trimmedLength: key.length, startsWithSk: key.startsWith("sk_"), hasInnerWhitespace: /\s/.test(key), quoted: /^["']|["']$/.test(key) };
  const json = { "Content-Type": "application/json" };
  const probes = key
    ? {
        models: await probe("/v1/models", {}, key),
        voice: await probe("/v1/voices/KDG2CWzkFgcZz4Vqbu8m", {}, key),
        dialogueEmptyText: await probe("/v1/text-to-dialogue?output_format=mp3_44100_128", { method: "POST", headers: json, body: JSON.stringify({ model_id: "eleven_v4", inputs: [{ text: "", voice_id: "KDG2CWzkFgcZz4Vqbu8m" }] }) }, key),
        dialogueNoInputs: await probe("/v1/text-to-dialogue", { method: "POST", headers: json, body: JSON.stringify({ model_id: "eleven_v4", inputs: [] }) }, key),
      }
    : null;
  let notices: unknown = null;
  const clean = refs.filter((r) => /^[0-9a-f]{8}$/.test(r)).slice(0, 10);
  const admin = getSupabaseAdminClient();
  if (clean.length && admin) {
    const { data, error } = await admin.from("messages").select("notice, created_at").in("notice->>ref", clean);
    notices = error ? { error: error.message.slice(0, 160) } : (data ?? []).map((r) => ({ at: r.created_at, notice: r.notice }));
  }
  return { keyInfo, probes, notices };
}
