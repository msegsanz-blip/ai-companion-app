import "server-only";
import { NextResponse } from "next/server";
import type { Session } from "@/lib/server/store";
import { StoreError } from "@/lib/server/store";
import { timeStatusFromRow, type TimeStatus } from "@/lib/kascai/quotas";
import { noteTrialTime, sweepEmails } from "@/lib/email/server";

/**
 * Cuotas por tiempo, horas adicionales y registro de consumo (migración 0025). Siempre con el usuario de la sesión
 * verificada. La base de datos decide; aquí solo se llama y se traducen los resultados.
 */

const first = <T>(rows: T[] | T | null): T | null => (Array.isArray(rows) ? (rows[0] ?? null) : rows);
const log = (data: Record<string, unknown>) => console.info(JSON.stringify({ event: "quota", ...data }));

async function rpc<T>(session: Session, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await session.db.rpc(fn, { p_user: session.userId, ...args });
  if (error) {
    log({ fn, outcome: "error", code: error.code });
    throw new StoreError("No se pudo comprobar tu tiempo de conversación. Inténtalo de nuevo.", 503);
  }
  return data as T;
}

/* --------------------------------------------------------------------------- Tiempo de conversación */

/** Cuota incluida (plan o prueba) y horas adicionales que quedan. */
export async function chatTimeStatus(session: Session): Promise<TimeStatus> {
  const row = first(await rpc<Record<string, unknown>[]>(session, "chat_time_status"));
  const s = timeStatusFromRow(row);
  if (!s) throw new StoreError("No se pudo comprobar tu tiempo de conversación. Inténtalo de nuevo.", 503);
  noteTrialTime(session.db, session.userId, s); // correo de fin de prueba (una vez; después de responder)
  sweepEmails(); // reintentos de correos pendientes con la actividad del chat (como mucho uno por minuto; después de responder)
  return s;
}

export type TickResult = { outcome: "counted" | "idle" | "exhausted"; counted: number };

/**
 * Suma tiempo efectivo. heartbeat: el navegador está visible y el usuario activo; message: el servidor entregó una
 * respuesta (su espera cuenta hasta el margen). Nunca bloquea la conversación si falla: devuelve null.
 */
export async function chatTick(session: Session, event: "heartbeat" | "message"): Promise<TickResult | null> {
  try {
    const r = first(await rpc<{ outcome: TickResult["outcome"]; counted: number }[]>(session, "chat_time_tick", { p_event: event }));
    return r ? { outcome: r.outcome, counted: r.counted } : null;
  } catch {
    return null;
  }
}

/** Marca que la IA empieza a responder (la espera solo cuenta hasta 15 s y solo si la respuesta llega). */
export const aiBegin = (session: Session) => rpc<null>(session, "chat_ai_begin").catch(() => null);
/** La respuesta se entregó: el exceso de espera sobre el margen no se cuenta. */
export const aiEnd = (session: Session) => rpc<null>(session, "chat_ai_end").catch(() => null);
/** La respuesta no se entregó: su espera no se cuenta. */
export const aiAbort = (session: Session) => rpc<null>(session, "chat_ai_abort").catch(() => null);

export type HourPurchase = {
  outcome: "purchased" | "completed" | "confirmation_required" | "insufficient_credits" | "unavailable";
  credits: number;
  extraRemaining: number;
};

/** Compra de 1 hora adicional con créditos: solo con confirmación expresa; una vez por clave. */
export async function buyHour(session: Session, idempotencyKey: string, confirm: boolean): Promise<HourPurchase> {
  const r = first(
    await rpc<{ outcome: HourPurchase["outcome"]; credits: number; extra_remaining: number }[]>(session, "chat_buy_hour", {
      p_idempotency_key: idempotencyKey,
      p_confirm_credits: confirm,
    }),
  );
  if (!r) throw new StoreError("No se pudo comprar el tiempo adicional.", 503);
  log({ fn: "chat_buy_hour", outcome: r.outcome, credits: r.credits });
  return { outcome: r.outcome, credits: r.credits, extraRemaining: r.extra_remaining };
}

/** Respuesta 402 cuando no queda tiempo de conversación (nada se ha generado ni cobrado). */
export function timeExhaustedResponse(time: TimeStatus, ref: string) {
  const message =
    time.state === "trial"
      ? "Has usado los 30 minutos de tu prueba gratuita. Vuestra conversación se guarda: elige un plan o usa créditos para seguir."
      : time.state === "credits_only"
        ? "No te queda tiempo de conversación. Puedes usar créditos para añadir una hora o elegir un plan."
        : "Has usado el tiempo de conversación de tu plan este mes. Puedes añadir una hora con créditos o cambiar de plan.";
  return NextResponse.json({ error: message, code: "payment_required", reason: "time_exhausted", time, ref }, { status: 402 });
}

/* ------------------------------------------------------------------------------ Registro de consumo */

export type UsageOp = "chat_turn" | "photo" | "portrait" | "voice" | "video" | "asr" | "memory" | "moderation";

/**
 * Abre una operación en usage_events (límite de frecuencia y freno de abuso por coste). Devuelve el resultado de la
 * base de datos; si el registro falla, deja pasar (null): un fallo del registro nunca impide usar lo contratado.
 */
export async function usageBegin(session: Session, op: UsageOp, key: string, characterId?: string | null) {
  try {
    return await rpc<"ok" | "duplicate" | "rate_limited" | "cost_blocked">(session, "usage_begin", {
      p_op: op,
      p_idempotency_key: key.slice(0, 200),
      p_character: characterId ?? null,
    });
  } catch {
    return null;
  }
}

/** Respuesta 429 de los límites de frecuencia y del freno de abuso (sin cobro ni generación). */
export function usageLimitResponse(outcome: "rate_limited" | "cost_blocked", ref: string) {
  const message =
    outcome === "rate_limited"
      ? "Vas muy rápido. Espera un momento y vuelve a intentarlo."
      : "Hemos pausado la generación en tu cuenta por un uso inusual. Escríbenos a soporte si crees que es un error.";
  return NextResponse.json({ error: message, code: outcome, ref }, { status: 429 });
}

export type UsageResult = {
  outcome: "ok" | "failed" | "refunded" | "blocked";
  source?: "trial" | "plan" | "extra" | "credits" | "none";
  units?: number;
  credits?: number;
  tokensIn?: number;
  tokensOut?: number;
  costUsd?: number | null;
  holdId?: string | null;
};

/** Cierra una operación (una sola vez). Nunca lanza: el registro no puede romper una respuesta ya entregada. */
export async function usageFinish(session: Session, key: string, r: UsageResult) {
  try {
    await rpc<string>(session, "usage_finish", {
      p_idempotency_key: key.slice(0, 200),
      p_outcome: r.outcome,
      p_source: r.source ?? null,
      p_units: r.units ?? null,
      p_credits: r.credits ?? null,
      p_tokens_in: r.tokensIn ?? null,
      p_tokens_out: r.tokensOut ?? null,
      p_cost_usd: r.costUsd ?? null,
      p_hold: r.holdId ?? null,
    });
  } catch {
    /* registrado en rpc */
  }
}

/** Origen del cobro de una reserva, en el vocabulario de usage_events. */
export const sourceOf = (s: string | null | undefined): UsageResult["source"] =>
  s === "plan" ? "plan" : s === "credits" ? "credits" : s === "trial_visible" || s === "trial_blurred" ? "trial" : "none";
