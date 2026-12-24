import { connection, NextResponse } from "next/server";
import { voiceProvider, faceRefineMode, mediaDebugEnabled, veniceModels, venicePhotoSafeMode, venicePortraitSafeMode, videoSettings } from "@/lib/venice/config";
import { isSupabaseConfigured } from "@/lib/server/store";
import { checkSupabaseConfig } from "@/lib/supabase/config-check";
import { diagAllowed, elevenLabsDiag } from "@/lib/elevenlabs/diag";

/**
 * Diagnóstico de la configuración en uso (protegido por la puerta de edad y,
 * en Vercel Preview, por Vercel Authentication). Nunca devuelve la clave:
 * solo si está configurada.
 */
export async function GET(request: Request) {
  // Sin esto, Next prerenderiza la ruta al compilar y mostraría la configuración del build.
  await connection();
  // TEMPORAL (diagnóstico de ElevenLabs en Preview; src/lib/elevenlabs/diag.ts). Sin el código, nada cambia.
  if (diagAllowed(request.headers.get("x-kascai-diag"))) {
    const refs = (new URL(request.url).searchParams.get("refs") ?? "").split(",");
    return NextResponse.json(await elevenLabsDiag(refs), { headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json({
    commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
    environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV,
    veniceKeyConfigured: Boolean(process.env.VENICE_API_KEY),
    models: veniceModels,
    video: videoSettings,
    safeMode: { portrait: venicePortraitSafeMode, chatPhotos: venicePhotoSafeMode },
    faceRefine: faceRefineMode,
    voiceProvider: voiceProvider ?? "sin configurar (notas de voz desactivadas)",
    sensitiveDebugLogs: mediaDebugEnabled(),
    storage: isSupabaseConfigured() ? "supabase" : "local (IndexedDB)",
    supabaseConfig: checkSupabaseConfig(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  });
}
