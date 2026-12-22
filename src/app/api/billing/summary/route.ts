import { connection, NextResponse } from "next/server";
import { getSession, isSupabaseConfigured } from "@/lib/server/store";
import { badRequest, errorResponse } from "@/lib/server/http";
import { expireHolds } from "@/lib/server/billing";
import { loadCatalog, paymentsConfig } from "@/lib/payments/stripe";
import { trialRulesFromSettings } from "@/lib/kascai/offer";
import { chatTimeStatus } from "@/lib/server/quotas";
import { listPartners } from "@/lib/server/store";

/**
 * Estado de la cuenta para «Planes y créditos» y el chat: catálogo (de la base de datos), plan, saldo, movimientos y
 * consumo del periodo (0025): tiempo de conversación (incluido y horas adicionales), imágenes, notas de voz, vídeos y
 * parejas. Todas las cuotas son de la cuenta: las parejas las comparten.
 */
export async function GET() {
  await connection(); // depende de la sesión: nunca se prerenderiza
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  try {
    const session = await getSession();
    const db = session.db;
    await expireHolds(session); // el saldo disponible no incluye reservas de vídeo abandonadas (M-6)
    const [catalog, wallet, sub, ledger, plan, time, settings, trialRow, partners] = await Promise.all([
      loadCatalog(db),
      db.from("wallets").select("balance,reserved,voice_auto_credits,media_auto_credits").eq("user_id", session.userId).maybeSingle(),
      db.from("subscriptions").select("plan_id,status,current_period_start,current_period_end,cancel_at_period_end").eq("user_id", session.userId).maybeSingle(),
      db.from("wallet_ledger").select("entry_type,balance_delta,balance_after,description,created_at").eq("user_id", session.userId).neq("balance_delta", 0).order("id", { ascending: false }).limit(20),
      db.rpc("billing_current_plan", { p_user: session.userId }),
      chatTimeStatus(session).catch(() => null),
      db.from("app_settings").select("key,value").in("key", ["trial.chat_seconds", "trial.visible_photos", "trial.blurred_photos", "partners.trial_max"]),
      db.from("trial_state").select("visible_photos_used").eq("user_id", session.userId).maybeSingle(),
      listPartners(session).catch(() => null),
    ]);
    const current = Array.isArray(plan.data) ? plan.data[0] : null;
    const trialRules = trialRulesFromSettings(settings.data ?? []);
    let usage: { kind: string; used: number }[] = [];
    if (current) {
      const u = await db.from("usage_counters").select("kind,used").eq("user_id", session.userId).eq("period_start", current.period_start);
      usage = u.data ?? [];
    }
    return NextResponse.json(
      {
        paymentsEnabled: paymentsConfig().enabled,
        testMode: true,
        plans: catalog.plans.filter((p) => p.active),
        packs: catalog.packs.filter((p) => p.active),
        contentPrices: catalog.contentPrices.filter((p) => p.active),
        wallet: { balance: wallet.data?.balance ?? 0, reserved: wallet.data?.reserved ?? 0, available: (wallet.data?.balance ?? 0) - (wallet.data?.reserved ?? 0) },
        // Permiso anterior solo para notas de voz (0022); la autorización general la activa también.
        voiceAutoCredits: wallet.data?.voice_auto_credits === true,
        // «Usar mis créditos automáticamente» (0029): fotos, vídeos y notas de voz. Si solo está voiceAutoCredits, es el
        // permiso anterior, exclusivamente para voz.
        autoCredits: wallet.data?.media_auto_credits === true,
        subscription: sub.data ?? null,
        activePlan: current ? { id: current.plan_id, photos: current.monthly_photos, audio: current.monthly_audio, videos: current.monthly_videos, usage } : null,
        ledger: ledger.data ?? [],
        trialRules,
        // Tiempo de conversación (0025): plan o prueba, y horas adicionales (no caducan). null si no se pudo leer.
        time,
        // Prueba disponible: su imagen gratis (las difuminadas no se cuentan aquí: no son una cuota).
        trialPhotos: time?.state === "trial" ? { used: Math.min(Number(trialRow.data?.visible_photos_used ?? 0), trialRules.freePhotos), total: trialRules.freePhotos } : null,
        partners: partners ? { state: partners.state, held: partners.held, allowance: partners.planLimit, active: partners.activeCount, selectionRequired: partners.selectionRequired } : null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(e);
  }
}
