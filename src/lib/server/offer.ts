import "server-only";
import { cacheLife } from "next/cache";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { trialRulesFromSettings, type Offer, type OfferPack, type OfferPlan, type OfferPrice } from "@/lib/kascai/offer";
import type { Session } from "@/lib/server/store";

const TRIAL_KEYS = ["trial.chat_messages", "trial.visible_photos", "trial.blurred_photos", "partners.trial_max"];

/** Catálogo activo (planes, packs, tarifas y reglas de la prueba) leído de la base de datos. Null si no se puede leer. */
export async function readOffer(db: SupabaseClient): Promise<Offer | null> {
  const [plans, packs, prices, settings] = await Promise.all([
    db.from("plans").select("id,name,price_cents,currency,monthly_photos,monthly_audio,monthly_videos,max_partners,chat_daily_fair_use,active").eq("active", true).order("price_cents"),
    db.from("credit_packs").select("id,price_cents,currency,credits,active,sort").eq("active", true).order("sort"),
    db.from("content_prices").select("kind,credits,active").eq("active", true),
    db.from("app_settings").select("key,value").in("key", TRIAL_KEYS),
  ]);
  if (plans.error || packs.error || prices.error || settings.error || !plans.data?.length) return null;
  return {
    plans: plans.data as OfferPlan[],
    packs: (packs.data ?? []) as OfferPack[],
    prices: (prices.data ?? []) as OfferPrice[],
    trial: trialRulesFromSettings(settings.data ?? []),
  };
}

/**
 * Oferta pública para la landing (catálogo de lectura pública, clave anónima). En caché de servidor: se renueva cada
 * pocas horas sin desplegar. Si el catálogo no se puede leer, devuelve null (la landing no muestra precios en lugar de
 * inventarlos) y se vuelve a intentar en minutos.
 */
export async function publicOffer(): Promise<Offer | null> {
  "use cache";
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    cacheLife("hours");
    return null;
  }
  const offer = await readOffer(createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })).catch(() => null);
  if (offer) cacheLife("hours");
  else cacheLife("minutes");
  return offer;
}

/**
 * Estado de la prueba gratuita del usuario (decisión (f)): mensajes usados y límite, leídos del servidor.
 * Null si tiene un plan activo, si la prueba no tiene límite de mensajes o si no se puede leer (no se muestra contador).
 */
export async function trialStatus(session: Session): Promise<{ used: number; limit: number } | null> {
  const [plan, settings, state] = await Promise.all([
    session.db.rpc("billing_current_plan", { p_user: session.userId }),
    session.db.from("app_settings").select("key,value").eq("key", "trial.chat_messages"),
    session.db.from("trial_state").select("chat_messages_used").eq("user_id", session.userId).maybeSingle(),
  ]);
  if (plan.error || settings.error || state.error) return null;
  if (Array.isArray(plan.data) && plan.data[0]?.plan_id) return null;
  const limit = trialRulesFromSettings(settings.data ?? []).chatMessages;
  if (!limit) return null;
  return { used: Number(state.data?.chat_messages_used ?? 0), limit };
}
