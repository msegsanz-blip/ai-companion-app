/**
 * Tipos de correo transaccional de Kascai y los datos que necesita cada plantilla. Los datos salen siempre del sistema
 * (Stripe y Supabase) en el momento del primer intento de envío y se guardan como instantánea para que un reintento
 * envíe exactamente lo mismo. Nunca incluyen conversaciones, nombres de parejas, imágenes ni contenido íntimo.
 */
export const EMAIL_KINDS = [
  "welcome",
  "trial_ended",
  "plan_activated",
  "plan_upgraded",
  "downgrade_scheduled",
  "downgrade_effective",
  "downgrade_canceled",
  "subscription_canceled",
  "subscription_reactivated",
  "subscription_ended",
  "payment_failed",
  "credits_purchased",
  "account_deleted",
] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];

/** Importe en céntimos y moneda (ISO, p. ej. EUR), tal como lo da Stripe. */
export type Money = { cents: number; currency: string };

export type EmailData = {
  welcome: Record<string, never>;
  /** Planes disponibles (catálogo de la base de datos) para continuar. */
  trial_ended: { trialSeconds: number | null; plans: { name: string; price: Money }[] };
  plan_activated: { planName: string; price: Money | null; interval: "month" | "year" | null; renewsAt: string | null; features: string[] };
  /**
   * Importe aplicado por la mejora según Stripe: «charged» (factura ya cobrada), «next_invoice» (prorrateo que Stripe
   * añade a la próxima factura; se indica el total previsto y su fecha) o null si Stripe no lo ha calculado todavía.
   */
  plan_upgraded: {
    planName: string;
    effectiveAt: string;
    renewsAt: string | null;
    amount: { kind: "charged"; money: Money } | { kind: "next_invoice"; money: Money; dueAt: string | null } | null;
  };
  /** keep: número de parejas que conserva (las que eligió), o null si conserva todas. Nunca nombres. */
  downgrade_scheduled: { fromName: string; toName: string; effectiveAt: string; keep: number | null };
  downgrade_effective: { planName: string; effectiveAt: string; renewsAt: string | null; features: string[] };
  downgrade_canceled: { planName: string; renewsAt: string | null };
  subscription_canceled: { planName: string; endsAt: string };
  subscription_reactivated: { planName: string; renewsAt: string | null };
  /** creditBalance: créditos disponibles al enviarse (null si no se pudo leer con seguridad). */
  subscription_ended: { planName: string; endedAt: string; creditBalance: number | null };
  /** Estado real según Stripe: el plan sigue activo mientras haya reintentos; nextAttemptAt, si Stripe lo indica. */
  payment_failed: { planName: string; amount: Money | null; nextAttemptAt: string | null };
  credits_purchased: { credits: number; amount: Money; balance: number | null };
  account_deleted: Record<string, never>;
};

export type AnyEmailData = EmailData[EmailKind];
