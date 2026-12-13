import { connection, NextResponse } from "next/server";
import { getSession, isSupabaseConfigured } from "@/lib/server/store";
import { badRequest, errorResponse } from "@/lib/server/http";
import { expireHolds } from "@/lib/server/billing";
import { loadCatalog, paymentsConfig } from "@/lib/payments/stripe";
import { trialStatus } from "@/lib/server/offer";
import { trialRulesFromSettings } from "@/lib/kascai/offer";

/** Estado de la cuenta para «Planes y créditos»: catálogo (de la base de datos), plan, saldo y movimientos. */
export async function GET() {
  await connection(); // depende de la sesión: nunca se prerenderiza
  if (!isSupabaseConfigured()) return badRequest("No disponible.", 404);
  try {
    const session = await getSession();
    const db = session.db;
    await expireHolds(session); // el saldo disponible no incluye reservas de vídeo abandonadas (M-6)
    const [catalog, wallet, sub, ledger, plan, trial, settings] = await Promise.all([
      loadCatalog(db),
      db.from("wallets").select("balance,reserved,voice_auto_credits").eq("user_id", session.userId).maybeSingle(),
      db.from("subscriptions").select("plan_id,status,current_period_start,current_period_end,cancel_at_period_end").eq("user_id", session.userId).maybeSingle(),
      db.from("wallet_ledger").select("entry_type,balance_delta,balance_after,description,created_at").eq("user_id", session.userId).neq("balance_delta", 0).order("id", { ascending: false }).limit(20),
      db.rpc("billing_current_plan", { p_user: session.userId }),
      trialStatus(session),
      db.from("app_settings").select("key,value").in("key", ["trial.chat_messages", "trial.visible_photos", "trial.blurred_photos", "partners.trial_max"]),
    ]);
    const current = Array.isArray(plan.data) ? plan.data[0] : null;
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
        // Uso automático de créditos para notas de voz (0022): autorizado una vez, se desactiva desde Cuenta.
        voiceAutoCredits: wallet.data?.voice_auto_credits === true,
        subscription: sub.data ?? null,
        activePlan: current ? { id: current.plan_id, photos: current.monthly_photos, audio: current.monthly_audio, videos: current.monthly_videos, usage } : null,
        ledger: ledger.data ?? [],
        // Prueba gratuita (fase 2 UX): reglas del catálogo y, sin plan activo, mensajes usados y límite.
        trialRules: trialRulesFromSettings(settings.data ?? []),
        trial,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(e);
  }
}
