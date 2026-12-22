"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { KascaiLogo } from "@/components/kascai/brand";
import { Icon } from "@/components/kascai/icons";
import { UserHeaderActions } from "@/components/kascai/user-header-actions";
import { btn } from "@/components/kascai/ui";
import { PLAN_TAGLINE, PlanCard } from "@/components/kascai/plan-card";
import { SupportLink } from "@/components/kascai/support";
import { SupportCode } from "@/components/kascai/error-screen";
import { messageFor, statusMessage, supportCodeFrom } from "@/lib/kascai/errors";
import { PAYMENT_RETURN_TEXT, type PaymentReturnState } from "@/lib/payments/return-state";
import { COMMON_FEATURES, POPULAR_PLAN_ID, creditPricesLine, euros, planFeatures, trialFeatures, type Offer, type OfferPack, type OfferPlan, type TrialRules } from "@/lib/kascai/offer";
import { partnersLine, timeStatusFromJson, usageRows, type AccountState } from "@/lib/kascai/quotas";
import { useConfirmSheet } from "@/components/kascai/sheet";
import { AutoCreditsToggle } from "@/components/kascai/auto-credits-toggle";
import { DowngradeSheet } from "@/components/kascai/downgrade-sheet";
import type { PartnersResponse } from "@/lib/client/api";
import { PURCHASE_CONSENT } from "@/lib/legal/consent";
import { MEDIA_DRAFT_KEY, readDraft } from "@/lib/kascai/feature-offer";

type Plan = OfferPlan;
type Pack = OfferPack;
type Summary = {
  paymentsEnabled: boolean;
  testMode: boolean;
  plans: Plan[];
  packs: Pack[];
  contentPrices: { kind: string; credits: number }[];
  wallet: { balance: number; reserved: number; available: number };
  subscription: { plan_id: string; status: string; current_period_end: string; cancel_at_period_end: boolean } | null;
  activePlan: { id: string; photos: number; audio: number; videos: number; usage: { kind: string; used: number }[] } | null;
  ledger: { entry_type: string; balance_delta: number; balance_after: number; description: string; created_at: string }[];
  trialRules?: TrialRules;
  /** Tiempo de conversación (0025), interpretado con timeStatusFromJson. */
  time?: unknown;
  trialPhotos?: { used: number; total: number } | null;
  partners?: { state: AccountState; held: number; allowance: number; active: number; selectionRequired: boolean } | null;
  /** Permiso anterior solo para notas de voz (0022); se conserva hasta que se autorice el uso general. */
  voiceAutoCredits?: boolean;
  autoCredits?: boolean;
};

const date = (iso: string) => new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" });
/** Las descripciones del libro de movimientos usan el tipo técnico de contenido (photo, audio…): se muestran en español. */
const ledgerText = (d: string) =>
  d.replace(/\b(audio(?:_\w+)?|video_5s|photo|video)\b/g, (k) => ({ photo: "foto", video: "vídeo", video_5s: "vídeo de 5 s" })[k] ?? (k.startsWith("audio") ? "nota de voz" : k));
const credits = (n: number) => `${n} ${n === 1 ? "crédito" : "créditos"}`;

/**
 * Sin sesión (o sin la verificación de edad) las APIs de la cuenta responden 401 o 403 «age_required»: la página se
 * muestra entonces a un visitante, con el catálogo público.
 */
async function isVisitorResponse(res: Response): Promise<boolean> {
  if (res.status === 401) return true;
  if (res.status !== 403) return false;
  const body = (await res.clone().json().catch(() => null)) as { code?: unknown } | null;
  return body?.code === "age_required";
}

/**
 * Planes y créditos: el navegador solo elige; precios, saldo y derechos los decide y comprueba el servidor.
 * `offer` es el catálogo público (el mismo de la landing) para los visitantes sin sesión.
 */
export default function PlansPage({ offer }: { offer: Offer | null }) {
  const [data, setData] = useState<Summary | null>(null);
  /** Visitante sin sesión: ve los tres planes y los precios; el registro solo se pide al pulsar para contratar. */
  const [visitor, setVisitor] = useState(false);
  /** Error de una acción (abrir Checkout o el portal): aviso sobre la página, que sigue visible. */
  const [error, setError] = useState<{ message: string; code: string | null } | null>(null);
  /** Error al cargar la cuenta (UX-038): bloque recuperable con «Reintentar», nunca una página en blanco. */
  const [loadError, setLoadError] = useState<{ message: string; code: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** Estado del pago al volver de Stripe (UX-022): lo decide el servidor, nunca los parámetros de la URL. */
  const [payment, setPayment] = useState<{ state: PaymentReturnState | "checking"; sessionId: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const { askCredits, confirm, dialog } = useConfirmSheet();
  /** Bajada programada al final del periodo pagado (F4): la informa el servidor tras consultar Stripe. */
  const [scheduled, setScheduled] = useState<{ plan: string; at: string } | null>(null);
  const [downgrade, setDowngrade] = useState<{ target: Plan; partners: PartnersResponse["partners"] } | null>(null);
  /** Aceptación de las condiciones de contratación antes de ir a Stripe (obligatoria; también la exige el servidor). */
  const [acceptPlan, setAcceptPlan] = useState(false);
  const [acceptPack, setAcceptPack] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/billing/summary", { cache: "no-store" }).catch(() => null);
      if (res && (await isVisitorResponse(res))) {
        setVisitor(true);
        setLoadError(null);
        return;
      }
      if (!res?.ok) {
        const body = res ? await res.json().catch(() => ({})) : {};
        setLoadError({ message: res ? messageFor(res.status, (body as { error?: unknown }).error) : statusMessage(0), code: supportCodeFrom(body) });
        return;
      }
      const d = (await res.json().catch(() => null)) as Summary | null;
      if (!d || !Array.isArray(d.plans) || !Array.isArray(d.packs)) {
        setLoadError({ message: statusMessage(500), code: null });
        return;
      }
      setLoadError(null);
      setData(d);
      return d;
    } finally {
      setLoading(false);
    }
  }, []);

  /**
   * Comprueba el pago en el servidor (que consulta Stripe y registra el beneficio). Reintenta mientras esté pendiente
   * o falle la conexión; se detiene en cuanto el servidor lo confirma o dice que no existe.
   */
  const checkPayment = useCallback(
    async (sessionId: string, isCancelled: () => boolean = () => false) => {
      setPayment({ state: "checking", sessionId });
      let state: PaymentReturnState = "unconfirmed";
      for (let i = 0; i < 10 && !isCancelled(); i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, 2000));
        const r = await fetch("/api/billing/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId }) }).catch(() => null);
        const body = ((await r?.json().catch(() => null)) ?? null) as { state?: PaymentReturnState } | null;
        // Sin respuesta o error del servidor: no se sabe nada; se sigue intentando.
        if (!r || r.status >= 500 || !body?.state) {
          if (r?.status === 401) return void window.location.replace("/acceder?next=/planes");
          continue;
        }
        state = body.state;
        if (state === "confirmed" || state === "unconfirmed") break;
      }
      if (isCancelled()) return;
      await load();
      setPayment({ state, sessionId });
    },
    [load],
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get("pago");
    const sessionId = params.get("session_id");
    if (result) window.history.replaceState(null, "", "/planes");
    let cancelled = false;
    (async () => {
      try {
        // El servidor consulta a Stripe: confirma el pago al volver de Checkout y sincroniza la suscripción (cambios o
        // cancelaciones hechos en el portal). Es idempotente y no depende de que el webhook haya llegado.
        const post = async (url: string, body?: object) => {
          const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
          return ((await r?.json().catch(() => null)) ?? null) as { outcome?: string; detail?: string; scheduled?: { plan: string; at: string } | null } | null;
        };
        const synced = await post("/api/billing/sync");
        if (!cancelled) setScheduled(synced?.scheduled ?? null);
        if (result === "cancelado") {
          await load();
          setNotice(PAYMENT_RETURN_TEXT.cancelled);
          return;
        }
        // Vuelta de Checkout: solo se muestra «Pago confirmado» cuando el servidor lo ha verificado (UX-022).
        if (result === "ok" && sessionId) return await checkPayment(sessionId, () => cancelled);
        if (result === "ok") {
          await load();
          setPayment({ state: "unconfirmed", sessionId: "" });
          return;
        }
        await load();
      } catch {
        if (!cancelled) setLoadError({ message: statusMessage(500), code: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [load, checkPayment]);

  async function go(endpoint: string, body: object | null, key: string) {
    setBusy(key);
    setError(null);
    const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    const d = ((await res?.json().catch(() => null)) ?? {}) as { url?: unknown; error?: unknown };
    if (res?.status === 401) return void window.location.replace("/acceder?next=/planes");
    if (res?.ok && typeof d.url === "string") return void window.location.assign(d.url);
    setError({ message: res ? messageFor(res.ok ? 500 : res.status, d.error) : statusMessage(0), code: supportCodeFrom(d) });
    setBusy(null);
  }

  /**
   * Bajar de plan (F4): no es inmediata ni se hace en el portal. Se programa para el final del periodo pagado y, si
   * sobran parejas, el usuario elige expresamente cuáles conserva y confirma la eliminación definitiva de las demás.
   */
  async function openDowngrade(target: Plan) {
    setBusy(target.id);
    setError(null);
    const r = await fetch("/api/partners", { cache: "no-store" }).catch(() => null);
    const d = ((await r?.json().catch(() => null)) ?? null) as PartnersResponse | null;
    setBusy(null);
    if (!r?.ok || !d) return void setError({ message: statusMessage(r?.status ?? 0), code: null });
    setDowngrade({ target, partners: d.partners });
  }

  async function cancelDowngrade() {
    if (!scheduled) return;
    const target = data?.plans.find((p) => p.id === scheduled.plan)?.name ?? "el nuevo plan";
    const ok = await confirm({
      title: "Anular el cambio de plan",
      body: `Seguirás con tu plan actual y no pasarás a ${target}. No se eliminará ninguna pareja.`,
      confirmLabel: "Anular el cambio",
    });
    if (!ok) return;
    setBusy("cancel-downgrade");
    setError(null);
    const r = await fetch("/api/billing/downgrade/cancel", { method: "POST" }).catch(() => null);
    const d = ((await r?.json().catch(() => null)) ?? {}) as { error?: unknown };
    setBusy(null);
    if (!r?.ok) return void setError({ message: r ? messageFor(r.status, d.error) : statusMessage(0), code: supportCodeFrom(d) });
    setScheduled(null);
    setNotice("Has anulado el cambio de plan. Sigues con tu plan actual y todas tus parejas.");
    await load();
  }

  /** Añadir 1 hora de conversación con créditos (confirmación propia con coste y saldo; nunca automática). */
  async function buyHour() {
    const price = data?.contentPrices.find((p) => p.kind === "chat_hour")?.credits;
    if (typeof price !== "number" || !data) return;
    const key = crypto.randomUUID();
    const ok = await askCredits({
      title: "Añadir 1 hora de conversación",
      body: "Se suma a tu tiempo de conversación y no caduca. Se usa cuando se acaba lo incluido en tu plan o en tu prueba.",
      price,
      balance: data.wallet.available,
      confirmLabel: `Añadir 1 hora · ${price} créditos`,
      run: async () => {
        const r = await fetch("/api/chat/hour", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idempotencyKey: key, confirmCredits: true, expectedCredits: price }) }).catch(() => null);
        const body = ((await r?.json().catch(() => null)) ?? {}) as { error?: unknown };
        if (!r?.ok) throw new Error(r?.status === 402 && typeof body.error === "string" ? body.error : "No se ha podido añadir el tiempo. No se ha cobrado nada; inténtalo de nuevo.");
      },
    });
    if (ok) {
      await load();
      setNotice("Has añadido 1 hora de conversación. No caduca.");
    }
  }

  const sub = data?.subscription;
  const subActive = !!sub && ["active", "past_due"].includes(sub.status) && new Date(sub.current_period_end) > new Date();
  const currentPlan = data?.plans.find((p) => p.id === sub?.plan_id);
  const time = timeStatusFromJson(data?.time);
  const state: AccountState = time?.state ?? (subActive ? "plan" : "trial");
  const rows = data ? usageRows(time, data.activePlan, data.trialPhotos) : [];
  const hourPrice = data?.contentPrices.find((p) => p.kind === "chat_hour")?.credits;
  const partnersText = data?.partners ? partnersLine(data.partners) : null;
  const lowOrOut = rows.filter((r) => r.low || r.exhausted);

  if (visitor) return <VisitorPlans offer={offer} />;

  return (
    <div className="min-h-dvh bg-cream text-ink">
      <header className="relative z-20 border-b border-line/70 bg-cream/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5">
          <KascaiLogo />
          <UserHeaderActions />
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 pb-16 pt-8 md:pt-12">
        <h1 className="font-display text-3xl font-bold tracking-tight md:text-4xl">Planes y créditos</h1>
        {data?.testMode && (
          <p className="mt-3 inline-flex items-center gap-2 rounded-full border border-line bg-paper px-3 py-1 text-[13px] font-medium text-ink-soft">
            <Icon name="shield" className="h-4 w-4 text-brand" /> Modo de prueba: no se realiza ningún cobro real
          </p>
        )}

        {notice && (
          <div role="status" className="mt-5 rounded-2xl border border-line bg-cream-2 px-4 py-3 text-sm text-ink">
            {notice}
          </div>
        )}
        {payment && <PaymentBanner state={payment.state} busy={payment.state === "checking"} onCheck={payment.sessionId ? () => void checkPayment(payment.sessionId) : undefined} />}
        {error && (
          <div role="alert" className="mt-5 rounded-2xl border border-brand/30 bg-brand-soft px-4 py-3 text-sm text-brand-deep">
            {error.message}
            <SupportCode code={error.code} className="mt-1" />
          </div>
        )}
        {!data && loadError && (
          <div role="alert" data-testid="planes-load-error" className="mt-8 rounded-[1.75rem] border border-line bg-paper p-6 text-center shadow-soft">
            <p className="font-display text-xl font-bold">No hemos podido cargar tus planes y créditos</p>
            <p className="mt-2 text-sm text-ink-soft">{loadError.message}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-3">
              <button type="button" disabled={loading} onClick={() => void load()} className={`${btn.base} ${btn.primary} ${btn.size.md}`}>
                {loading ? "Cargando…" : "Reintentar"}
              </button>
              <Link href="/parejas" className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
                Ir a Mis parejas
              </Link>
            </div>
            <SupportCode code={loadError.code} className="mt-3" />
          </div>
        )}
        {!data && !loadError && <p className="py-20 text-center text-ink-soft">Cargando…</p>}

        {data && (
          <>
            {/* Saldo y plan actual */}
            <section className="mt-6 grid gap-4 md:grid-cols-2">
              <div className="rounded-[1.75rem] border border-line bg-paper p-6 shadow-soft">
                <p className="text-sm text-ink-soft">Tu saldo</p>
                <p className="mt-1 font-display text-4xl font-bold" data-testid="balance">{credits(data.wallet.available)}</p>
                {data.wallet.reserved > 0 && <p className="mt-1 text-xs text-ink-soft">{credits(data.wallet.reserved)} reservados para contenido en preparación.</p>}
                <p className="mt-3 text-sm text-ink-soft">
                  Los créditos no caducan y se usan cuando se acaba lo incluido en tu plan. Siempre te pedimos confirmación antes, salvo en fotos,
                  vídeos y notas de voz si has activado «Usar mis créditos automáticamente».
                </p>
              </div>
              <div className="rounded-[1.75rem] border border-line bg-paper p-6 shadow-soft">
                <p className="text-sm text-ink-soft">Tu plan</p>
                {subActive && currentPlan ? (
                  <>
                    <p className="mt-1 font-display text-4xl font-bold" data-testid="current-plan">{currentPlan.name}</p>
                    <p className="mt-1 text-sm text-ink-soft">
                      {sub!.status === "past_due"
                        ? "Hay un problema con el último pago. Actualiza tu método de pago para no perder el plan. No se elimina nada de tu cuenta."
                        : sub!.cancel_at_period_end
                          ? `Cancelado: sigue activo hasta el ${date(sub!.current_period_end)}.`
                          : `Se renueva el ${date(sub!.current_period_end)}.`}
                    </p>
                    {scheduled && (
                      <div data-testid="scheduled-change" className="mt-3 rounded-2xl border border-line bg-cream-2 px-3 py-2 text-sm text-ink">
                        <p>
                          El {date(scheduled.at)} pasarás a <strong>{data.plans.find((p) => p.id === scheduled.plan)?.name ?? scheduled.plan}</strong>. Hasta
                          entonces sigues con {currentPlan.name}.
                        </p>
                        <button
                          type="button"
                          data-testid="cancel-downgrade"
                          disabled={!!busy}
                          onClick={() => void cancelDowngrade()}
                          className="mt-1 text-sm font-semibold text-brand-deep underline underline-offset-2"
                        >
                          {busy === "cancel-downgrade" ? "Anulando…" : "Anular el cambio"}
                        </button>
                      </div>
                    )}
                    <div className="mt-4 flex flex-wrap gap-2">
                      {/* Impago (UX-023): el portal se abre directamente en «Actualizar método de pago». */}
                      {sub!.status === "past_due" && (
                        <button
                          type="button"
                          data-testid="update-payment-method"
                          disabled={!!busy || !data.paymentsEnabled}
                          onClick={() => void go("/api/billing/portal", { flow: "payment_method_update" }, "payment-method")}
                          className={`${btn.base} ${btn.brand} ${btn.size.md}`}
                        >
                          {busy === "payment-method" ? "Abriendo…" : "Actualizar método de pago"}
                        </button>
                      )}
                      <button type="button" disabled={!!busy || !data.paymentsEnabled} onClick={() => void go("/api/billing/portal", null, "portal")} className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
                        {busy === "portal" ? "Abriendo…" : "Cambiar de plan o cancelar"}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="mt-1 font-display text-4xl font-bold" data-testid="current-plan">{state === "credits_only" ? "Sin suscripción" : "Prueba gratuita"}</p>
                    <p className="mt-1 text-sm text-ink-soft">
                      {state === "credits_only"
                        ? "Conservas todas tus parejas y conversaciones. Puedes seguir con créditos (una pareja a la vez) o elegir un plan."
                        : "Sin tarjeta. Cuando la termines, tu pareja y vuestra conversación se guardan."}
                    </p>
                  </>
                )}
              </div>
            </section>

            {/* Tu consumo (0025): cuotas de la cuenta, compartidas por todas las parejas */}
            <section className="mt-4 rounded-[1.75rem] border border-line bg-paper p-6 shadow-soft" aria-labelledby="consumo-h" data-testid="usage-panel">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="consumo-h" className="font-display text-xl font-bold">Tu consumo</h2>
                <p className="text-xs text-ink-soft">
                  {state === "plan" && time?.periodEnd
                    ? `Se renueva el ${date(time.periodEnd)} · lo incluido no se acumula`
                    : state === "trial"
                      ? "Prueba gratuita: una sola vez por cuenta"
                      : "Sin suscripción: con créditos"}
                </p>
              </div>
              {lowOrOut.length > 0 && (
                <p role="status" data-testid="usage-warning" className="mt-3 rounded-2xl border border-brand/30 bg-brand-soft px-3 py-2 text-sm text-brand-deep">
                  {lowOrOut.some((r) => r.exhausted)
                    ? `Has agotado: ${lowOrOut.filter((r) => r.exhausted).map((r) => r.label.toLowerCase()).join(", ")}. Puedes seguir con créditos o ampliar tu plan.`
                    : `Te queda poco de: ${lowOrOut.map((r) => r.label.toLowerCase()).join(", ")}. Puedes seguir con créditos o ampliar tu plan.`}
                </p>
              )}
              <ul className="mt-4 grid gap-4 sm:grid-cols-2">
                {rows.map((r) => (
                  <li key={r.key} data-usage={r.key}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="font-medium text-ink">{r.label}</span>
                      <span className={`font-semibold ${r.exhausted ? "text-brand-deep" : "text-ink"}`}>{r.value}</span>
                    </div>
                    {r.total > 0 && (
                      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-cream-2" role="progressbar" aria-label={`${r.label}: usado`} aria-valuemin={0} aria-valuemax={r.total} aria-valuenow={r.used}>
                        <div className={`h-full rounded-full ${r.exhausted || r.low ? "bg-brand-deep" : "bg-brand"}`} style={{ width: `${Math.min(100, (r.used / r.total) * 100)}%` }} />
                      </div>
                    )}
                    {r.note && <p className="mt-1 text-xs text-ink-soft">{r.note}</p>}
                  </li>
                ))}
                <li data-usage="credits">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-medium text-ink">Créditos</span>
                    <span className="font-semibold text-ink">{credits(data.wallet.available)}</span>
                  </div>
                  <p className="mt-1 text-xs text-ink-soft">No caducan. Te pedimos confirmación antes de usarlos (salvo si has activado el uso automático).</p>
                </li>
                {partnersText && (
                  <li data-usage="partners">
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="font-medium text-ink">Parejas</span>
                      <span className="text-right font-semibold text-ink">{partnersText}</span>
                    </div>
                    {data.partners?.selectionRequired && (
                      <Link href="/parejas" className="mt-1 inline-block text-xs font-semibold text-brand-deep underline underline-offset-2">
                        Elegir en «Mis parejas»
                      </Link>
                    )}
                  </li>
                )}
              </ul>
              <p className="mt-4 text-xs text-ink-soft">
                Solo cuenta el tiempo en que conversáis (las pausas y la app en segundo plano no). Todas tus parejas comparten las mismas cuotas.
              </p>
              {typeof hourPrice === "number" && (
                <div className="mt-4 flex flex-wrap gap-2">
                  <button type="button" data-testid="buy-hour" onClick={() => void buyHour()} className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
                    Añadir 1 hora · {credits(hourPrice)}
                  </button>
                </div>
              )}
              {/* Uso automático de créditos (fotos, vídeos y notas de voz): solo si el usuario lo activa aquí. */}
              <div className="mt-5 border-t border-line/70 pt-4">
                <AutoCreditsToggle
                  enabled={data.autoCredits === true}
                  voiceOnly={data.voiceAutoCredits === true}
                  prices={Object.fromEntries(data.contentPrices.filter((p) => ["photo", "video_5s", "audio"].includes(p.kind)).map((p) => [p.kind, p.credits]))}
                />
              </div>
            </section>

            {!data.paymentsEnabled && (
              <p className="mt-6 rounded-2xl border border-line bg-cream-2 px-4 py-3 text-sm">Los pagos no están disponibles en este momento.</p>
            )}

            {/* Planes */}
            <section className="mt-10" aria-labelledby="planes-h">
              <h2 id="planes-h" className="font-display text-2xl font-bold">Suscripciones</h2>
              <p className="mt-1 text-sm text-ink-soft">{COMMON_FEATURES}</p>
              {data.plans.length === 0 && <EmptyCatalog what="Ahora mismo no hay suscripciones disponibles." onRetry={() => void load()} />}
              {!subActive && data.plans.length > 0 && <PurchaseConsent testId="consent-plan" text={PURCHASE_CONSENT.plan} checked={acceptPlan} onChange={setAcceptPlan} />}
              <div className="mt-6 grid items-stretch gap-6 md:grid-cols-3">
                {data.trialRules && (
                  <PlanCard
                    testId="plan-trial"
                    name="Prueba gratuita"
                    price={euros(0)}
                    period="sin tarjeta"
                    tagline={PLAN_TAGLINE.trial}
                    features={trialFeatures(data.trialRules)}
                    current={state === "trial"}
                    action={
                      <button type="button" disabled className={`${btn.base} ${btn.ghost} ${btn.size.md} w-full`}>
                        {state === "trial" ? "Plan actual" : "Ya utilizada"}
                      </button>
                    }
                  />
                )}
                {data.plans.map((p) => {
                  const isCurrent = subActive && sub!.plan_id === p.id;
                  // Bajada (plan más barato): se programa al final del periodo con selección de parejas; nunca en el portal.
                  const isDowngrade = subActive && !!currentPlan && !isCurrent && p.price_cents < currentPlan.price_cents;
                  const isScheduled = scheduled?.plan === p.id;
                  const blocked = isDowngrade && (!!scheduled || sub!.cancel_at_period_end || sub!.status !== "active");
                  return (
                    <PlanCard
                      key={p.id}
                      testId={`plan-${p.id}`}
                      name={p.name}
                      price={euros(p.price_cents, p.currency)}
                      period="al mes"
                      tagline={PLAN_TAGLINE[p.id]}
                      features={planFeatures(p)}
                      popular={p.id === POPULAR_PLAN_ID}
                      current={isCurrent}
                      action={
                        <button
                          type="button"
                          data-action={isDowngrade ? "downgrade" : undefined}
                          disabled={!!busy || !data.paymentsEnabled || isCurrent || blocked || (!subActive && !acceptPlan)}
                          onClick={() =>
                            void (isDowngrade ? openDowngrade(p) : go(subActive ? "/api/billing/portal" : "/api/billing/checkout", subActive ? null : { type: "plan", id: p.id, accept: true }, p.id))
                          }
                          className={`${btn.base} ${isCurrent ? btn.ghost : p.id === POPULAR_PLAN_ID ? btn.brand : btn.primary} ${btn.size.md} w-full`}
                        >
                          {busy === p.id ? "Abriendo…" : isCurrent ? "Plan actual" : isScheduled ? "Cambio programado" : subActive ? `Cambiar a ${p.name}` : `Suscribirme a ${p.name}`}
                        </button>
                      }
                    />
                  );
                })}
              </div>
              <p className="mt-3 text-xs text-ink-soft">Puedes cancelar cuando quieras: el plan sigue activo hasta el final del periodo pagado y no se elimina ninguna pareja. Si subes de plan, se prorratea la diferencia; si bajas, el cambio se aplica al final del periodo pagado.</p>
              {subActive && (
                <p className="mt-1 text-xs text-ink-soft">
                  Los cambios de plan se rigen por las{" "}
                  <Link href="/legal/contratacion#cambios" className="underline underline-offset-2">
                    condiciones de contratación
                  </Link>
                  .
                </p>
              )}
            </section>

            {/* Créditos */}
            <section className="mt-10" aria-labelledby="creditos-h">
              <h2 id="creditos-h" className="font-display text-2xl font-bold">Comprar créditos</h2>
              <p className="mt-1 text-sm text-ink-soft">Compra única, sin suscripción. Sirven para añadir horas de conversación, fotos, notas de voz y vídeos.</p>
              {data.packs.length === 0 && <EmptyCatalog what="Ahora mismo no hay paquetes de créditos disponibles." onRetry={() => void load()} />}
              {data.packs.length > 0 && <PurchaseConsent testId="consent-pack" text={PURCHASE_CONSENT.pack} checked={acceptPack} onChange={setAcceptPack} />}
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                {data.packs.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={!!busy || !data.paymentsEnabled || !acceptPack}
                    onClick={() => void go("/api/billing/checkout", { type: "pack", id: p.id, accept: true }, p.id)}
                    className="rounded-[1.5rem] border border-line bg-paper p-5 text-left shadow-soft transition hover:border-brand disabled:opacity-60"
                    aria-label={`Comprar ${credits(p.credits)} por ${euros(p.price_cents, p.currency)}`}
                  >
                    <p className="font-display text-2xl font-bold">{credits(p.credits)}</p>
                    <p className="mt-1 text-ink-soft">{busy === p.id ? "Abriendo…" : euros(p.price_cents, p.currency)}</p>
                  </button>
                ))}
              </div>
              {data.contentPrices.length > 0 && (
                <p className="mt-3 text-xs text-ink-soft">
                  {creditPricesLine(data.contentPrices)}. Desbloquear una foto cuesta lo mismo que una foto.
                </p>
              )}
            </section>

            {/* Movimientos */}
            <section className="mt-10" aria-labelledby="mov-h">
              <h2 id="mov-h" className="font-display text-2xl font-bold">Movimientos</h2>
              {data.ledger.length === 0 ? (
                <p className="mt-2 text-sm text-ink-soft">Aún no hay movimientos de créditos.</p>
              ) : (
                <ul className="mt-3 divide-y divide-line/70 rounded-[1.5rem] border border-line bg-paper text-sm">
                  {data.ledger.map((l, i) => (
                    <li key={i} className="flex items-center justify-between gap-4 px-5 py-3">
                      <span>
                        {ledgerText(l.description)}
                        <span className="block text-xs text-ink-soft">{new Date(l.created_at).toLocaleString("es-ES")}</span>
                      </span>
                      <span className={`shrink-0 font-semibold ${l.balance_delta > 0 ? "text-emerald-700" : "text-ink"}`}>
                        {l.balance_delta > 0 ? "+" : ""}{l.balance_delta}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
        {dialog}
        {downgrade && data && sub && currentPlan && (
          <DowngradeSheet
            currentName={currentPlan.name}
            target={{ id: downgrade.target.id, name: downgrade.target.name, price: euros(downgrade.target.price_cents, downgrade.target.currency), maxPartners: downgrade.target.max_partners ?? 1 }}
            periodEnd={sub.current_period_end}
            partners={downgrade.partners}
            onClose={() => setDowngrade(null)}
            onDone={(r) => {
              setDowngrade(null);
              setScheduled({ plan: downgrade.target.id, at: r.at });
              setNotice(
                `Cambio programado: el ${date(r.at)} pasarás a ${downgrade.target.name}.` +
                  (r.retired.length ? ` Ese día se eliminará${r.retired.length > 1 ? "n" : ""} definitivamente ${r.retired.join(", ")}.` : ""),
              );
            }}
          />
        )}
        <p className="mt-12 text-center text-xs text-ink-soft">
          <SupportLink prefix="¿Dudas sobre tu plan o un pago? Escríbenos a " />
        </p>
      </main>
    </div>
  );
}

/** Resultado del pago al volver de Stripe (UX-022): confirmado solo con la verificación del servidor. */
/** Casilla de aceptación previa a la compra: obligatoria, sin marcar por defecto, con enlace a las condiciones. */
function PurchaseConsent({ testId, text, checked, onChange }: { testId: string; text: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label data-testid={testId} className="mt-4 flex cursor-pointer items-start gap-3 rounded-2xl border border-line bg-paper p-4 text-sm leading-relaxed">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-brand" />
      <span className="text-ink">
        {text}{" "}
        <Link href="/legal/contratacion" target="_blank" className="font-medium text-brand-deep underline underline-offset-2">
          Leer las condiciones
        </Link>
      </span>
    </label>
  );
}

function PaymentBanner({ state, busy, onCheck }: { state: PaymentReturnState | "checking"; busy: boolean; onCheck?: () => void }) {
  // Vino del chat con una foto o un vídeo pendiente: tras pagar, vuelve a esa pareja con la petición en el cuadro.
  const [back, setBack] = useState<string | null>(null);
  useEffect(() => {
    try {
      const d = readDraft(sessionStorage.getItem(MEDIA_DRAFT_KEY), null, Date.now());
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (d) setBack(`/chat?p=${encodeURIComponent(d.partnerId)}`);
    } catch {}
  }, []);
  const tone = state === "confirmed" ? "border-emerald-600/30 bg-emerald-50" : state === "unconfirmed" ? "border-brand/30 bg-brand-soft" : "border-line bg-cream-2";
  return (
    <div role="status" aria-live="polite" data-testid="payment-state" data-state={state} className={`mt-5 rounded-2xl border px-4 py-3 text-sm text-ink ${tone}`}>
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
        <p className="flex-1">
          {state === "confirmed" && <strong className="font-semibold">Pago confirmado. </strong>}
          {state === "confirmed" ? "Tu compra ya está disponible." : PAYMENT_RETURN_TEXT[state]}
        </p>
        {state === "confirmed" && (
          <Link href={back ?? "/parejas"} data-action={back ? "back-to-chat" : undefined} className={`${btn.base} ${btn.brand} ${btn.size.md}`}>
            {back ? "Volver al chat" : "Ir a Mis parejas"}
          </Link>
        )}
        {(state === "pending" || state === "unconfirmed") && onCheck && (
          <button type="button" disabled={busy} onClick={onCheck} className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
            Comprobar de nuevo
          </button>
        )}
      </div>
      {state === "unconfirmed" && <SupportLink className="mt-1 block text-xs text-ink-soft" prefix="Si necesitas ayuda con un cobro, escríbenos a " />}
    </div>
  );
}

/** Sección del catálogo sin artículos (UX-038): se explica y se ofrece reintentar, nunca un hueco vacío. */
function EmptyCatalog({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div data-testid="empty-catalog" className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-cream-2 px-4 py-3 text-sm text-ink-soft">
      <span className="flex-1">{what} Vuelve a intentarlo en unos minutos.</span>
      <button type="button" onClick={onRetry} className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
        Reintentar
      </button>
    </div>
  );
}

/**
 * /planes para visitantes: los tres planes (prueba gratuita, Basic y Premium) con sus prestaciones completas y los
 * packs de créditos, del catálogo público. Sin datos de cuenta; cada acción lleva al registro.
 */
function VisitorPlans({ offer }: { offer: Offer | null }) {
  const signup = "/acceder";
  return (
    <div className="min-h-dvh bg-cream text-ink" data-testid="planes-visitor">
      <header className="relative z-20 border-b border-line/70 bg-cream/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5">
          <KascaiLogo />
          <Link href={signup} data-testid="visitor-login" className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
            Entrar
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-5 pb-16 pt-8 md:pt-12">
        <h1 className="font-display text-3xl font-bold tracking-tight md:text-4xl">Planes y créditos</h1>
        <p className="mt-2 text-ink-soft">Consulta los planes sin registrarte. Solo te pediremos crear una cuenta cuando quieras empezar o contratar.</p>
        {!offer ? (
          <div role="alert" data-testid="planes-load-error" className="mt-8 rounded-[1.75rem] border border-line bg-paper p-6 text-center shadow-soft">
            <p className="font-display text-xl font-bold">No hemos podido cargar los planes</p>
            <p className="mt-2 text-sm text-ink-soft">Vuelve a intentarlo en unos minutos.</p>
            <button type="button" onClick={() => window.location.reload()} className={`${btn.base} ${btn.primary} ${btn.size.md} mt-4`}>
              Reintentar
            </button>
          </div>
        ) : (
          <>
            <section className="mt-10" aria-labelledby="planes-h">
              <h2 id="planes-h" className="font-display text-2xl font-bold">Suscripciones</h2>
              <p className="mt-1 text-sm text-ink-soft">{COMMON_FEATURES}</p>
              <div className="mt-6 grid items-stretch gap-6 md:grid-cols-3">
                <PlanCard
                  testId="plan-trial"
                  name="Prueba gratuita"
                  price={euros(0)}
                  period="sin tarjeta"
                  tagline={PLAN_TAGLINE.trial}
                  features={trialFeatures(offer.trial)}
                  action={
                    <Link href={signup} data-action="signup" className={`${btn.base} ${btn.ghost} ${btn.size.md} w-full`}>
                      Empezar gratis
                    </Link>
                  }
                />
                {offer.plans.map((p) => (
                  <PlanCard
                    key={p.id}
                    testId={`plan-${p.id}`}
                    name={p.name}
                    price={euros(p.price_cents, p.currency)}
                    period="al mes"
                    tagline={PLAN_TAGLINE[p.id]}
                    features={planFeatures(p)}
                    popular={p.id === POPULAR_PLAN_ID}
                    action={
                      <Link href={signup} data-action="signup" className={`${btn.base} ${p.id === POPULAR_PLAN_ID ? btn.brand : btn.primary} ${btn.size.md} w-full`}>
                        Suscribirme a {p.name}
                      </Link>
                    }
                  />
                ))}
              </div>
              <p className="mt-3 text-xs text-ink-soft">
                La prueba gratuita es una sola vez por cuenta y no pide tarjeta. Puedes cancelar cuando quieras: el plan sigue activo hasta el final del
                periodo pagado y no se elimina ninguna pareja. Si bajas de plan, el cambio se aplica al final del periodo pagado.
              </p>
              <p className="mt-1 text-xs text-ink-soft">
                Antes de pagar te pediremos que aceptes las{" "}
                <Link href="/legal/contratacion" className="underline underline-offset-2">
                  condiciones de contratación
                </Link>
                .
              </p>
            </section>
            {offer.packs.length > 0 && (
              <section className="mt-10" aria-labelledby="creditos-h">
                <h2 id="creditos-h" className="font-display text-2xl font-bold">Créditos</h2>
                <p className="mt-1 text-sm text-ink-soft">Compra única, sin suscripción. Sirven para añadir horas de conversación, fotos, notas de voz y vídeos.</p>
                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  {offer.packs.map((p) => (
                    <Link
                      key={p.id}
                      href={signup}
                      data-action="signup"
                      data-pack={p.id}
                      className="rounded-[1.5rem] border border-line bg-paper p-5 text-left shadow-soft transition hover:border-brand"
                      aria-label={`${credits(p.credits)} por ${euros(p.price_cents, p.currency)}: crea tu cuenta para comprar`}
                    >
                      <p className="font-display text-2xl font-bold">{credits(p.credits)}</p>
                      <p className="mt-1 text-ink-soft">{euros(p.price_cents, p.currency)}</p>
                    </Link>
                  ))}
                </div>
                {offer.prices.length > 0 && <p className="mt-3 text-xs text-ink-soft">{creditPricesLine(offer.prices)}. Desbloquear una foto cuesta lo mismo que una foto.</p>}
              </section>
            )}
          </>
        )}
        <p className="mt-12 text-center text-xs text-ink-soft">
          <SupportLink prefix="¿Dudas sobre los planes? Escríbenos a " />
        </p>
      </main>
    </div>
  );
}
