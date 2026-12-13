"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { KascaiLogo } from "@/components/kascai/brand";
import { Icon } from "@/components/kascai/icons";
import { AccountMenu } from "@/components/kascai/account-menu";
import { btn } from "@/components/kascai/ui";
import { PLAN_TAGLINE, PlanCard } from "@/components/kascai/plan-card";
import { SupportLink } from "@/components/kascai/support";
import { SupportCode } from "@/components/kascai/error-screen";
import { messageFor, statusMessage, supportCodeFrom } from "@/lib/kascai/errors";
import { PAYMENT_RETURN_TEXT, type PaymentReturnState } from "@/lib/payments/return-state";
import { COMMON_FEATURES, POPULAR_PLAN_ID, creditPricesLine, euros, planFeatures, trialView, type OfferPack, type OfferPlan, type TrialRules } from "@/lib/kascai/offer";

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
  trial?: { used: number; limit: number } | null;
};

const date = (iso: string) => new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" });
/** Las descripciones del libro de movimientos usan el tipo técnico de contenido (photo, audio…): se muestran en español. */
const ledgerText = (d: string) =>
  d.replace(/\b(audio_long|video_5s|photo|audio|video)\b/g, (k) => ({ photo: "foto", audio: "nota de voz", audio_long: "nota de voz larga", video: "vídeo", video_5s: "vídeo de 5 s" })[k] ?? k);
const credits = (n: number) => `${n} ${n === 1 ? "crédito" : "créditos"}`;

/** Planes y créditos: el navegador solo elige; precios, saldo y derechos los decide y comprueba el servidor. */
export default function PlansPage() {
  const [data, setData] = useState<Summary | null>(null);
  /** Error de una acción (abrir Checkout o el portal): aviso sobre la página, que sigue visible. */
  const [error, setError] = useState<{ message: string; code: string | null } | null>(null);
  /** Error al cargar la cuenta (UX-038): bloque recuperable con «Reintentar», nunca una página en blanco. */
  const [loadError, setLoadError] = useState<{ message: string; code: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** Estado del pago al volver de Stripe (UX-022): lo decide el servidor, nunca los parámetros de la URL. */
  const [payment, setPayment] = useState<{ state: PaymentReturnState | "checking"; sessionId: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/billing/summary", { cache: "no-store" }).catch(() => null);
      if (res?.status === 401) return void window.location.replace("/acceder?next=/planes");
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
          return ((await r?.json().catch(() => null)) ?? null) as { outcome?: string; detail?: string } | null;
        };
        await post("/api/billing/sync");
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

  const sub = data?.subscription;
  const subActive = !!sub && ["active", "past_due"].includes(sub.status) && new Date(sub.current_period_end) > new Date();
  const currentPlan = data?.plans.find((p) => p.id === sub?.plan_id);
  const used = (kind: string) => data?.activePlan?.usage.find((u) => u.kind === kind)?.used ?? 0;

  return (
    <div className="min-h-dvh bg-cream text-ink">
      <header className="border-b border-line/70 bg-cream/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5">
          <KascaiLogo />
          <div className="flex items-center gap-2">
            <Link href="/chat" className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>Ir al chat</Link>
            <AccountMenu />
          </div>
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
              <Link href="/chat" className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
                Volver al chat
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
                <p className="mt-3 text-sm text-ink-soft">Los créditos no caducan y se usan cuando se acaba lo incluido en tu plan, siempre con confirmación previa.</p>
              </div>
              <div className="rounded-[1.75rem] border border-line bg-paper p-6 shadow-soft">
                <p className="text-sm text-ink-soft">Tu plan</p>
                {subActive && currentPlan ? (
                  <>
                    <p className="mt-1 font-display text-4xl font-bold" data-testid="current-plan">{currentPlan.name}</p>
                    <p className="mt-1 text-sm text-ink-soft">
                      {sub!.status === "past_due"
                        ? "Hay un problema con el último pago. Actualiza tu método de pago para no perder el plan."
                        : sub!.cancel_at_period_end
                          ? `Cancelado: sigue activo hasta el ${date(sub!.current_period_end)}.`
                          : `Se renueva el ${date(sub!.current_period_end)}.`}
                    </p>
                    {data.activePlan && (
                      <ul className="mt-3 space-y-1 text-sm">
                        <li>Fotos: {used("photo")} de {data.activePlan.photos} este mes</li>
                        {data.activePlan.audio > 0 && <li>Notas de voz: {used("audio")} de {data.activePlan.audio}</li>}
                        {data.activePlan.videos > 0 && <li>Vídeos: {used("video")} de {data.activePlan.videos}</li>}
                      </ul>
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
                    <p className="mt-1 font-display text-4xl font-bold" data-testid="current-plan">Prueba gratuita</p>
                    <TrialStatus trial={data.trial} unlimited={data.plans.every((p) => !p.chat_daily_fair_use)} />
                  </>
                )}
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
              <div className="mt-6 grid items-stretch gap-6 md:grid-cols-2">
                {data.plans.map((p) => {
                  const isCurrent = subActive && sub!.plan_id === p.id;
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
                          disabled={!!busy || !data.paymentsEnabled || isCurrent}
                          onClick={() => void go(subActive ? "/api/billing/portal" : "/api/billing/checkout", subActive ? null : { type: "plan", id: p.id }, p.id)}
                          className={`${btn.base} ${isCurrent ? btn.ghost : p.id === POPULAR_PLAN_ID ? btn.brand : btn.primary} ${btn.size.md} w-full`}
                        >
                          {busy === p.id ? "Abriendo…" : isCurrent ? "Plan actual" : subActive ? `Cambiar a ${p.name}` : `Suscribirme a ${p.name}`}
                        </button>
                      }
                    />
                  );
                })}
              </div>
              <p className="mt-3 text-xs text-ink-soft">Puedes cancelar cuando quieras: el plan sigue activo hasta el final del periodo pagado. Al cambiar de plan se prorratea la diferencia.</p>
              <p className="mt-1 text-xs text-ink-soft">
                Al contratar aceptas las{" "}
                <Link href="/legal/contratacion" className="underline underline-offset-2">
                  condiciones de contratación
                </Link>
                .
              </p>
            </section>

            {/* Créditos */}
            <section className="mt-10" aria-labelledby="creditos-h">
              <h2 id="creditos-h" className="font-display text-2xl font-bold">Comprar créditos</h2>
              <p className="mt-1 text-sm text-ink-soft">Compra única, sin suscripción. Sirven para fotos, notas de voz y vídeos; no para enviar mensajes.</p>
              {data.packs.length === 0 && <EmptyCatalog what="Ahora mismo no hay paquetes de créditos disponibles." onRetry={() => void load()} />}
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                {data.packs.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={!!busy || !data.paymentsEnabled}
                    onClick={() => void go("/api/billing/checkout", { type: "pack", id: p.id }, p.id)}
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
        <p className="mt-12 text-center text-xs text-ink-soft">
          <SupportLink prefix="¿Dudas sobre tu plan o un pago? Escríbenos a " />
        </p>
      </main>
    </div>
  );
}

/** Resultado del pago al volver de Stripe (UX-022): confirmado solo con la verificación del servidor. */
function PaymentBanner({ state, busy, onCheck }: { state: PaymentReturnState | "checking"; busy: boolean; onCheck?: () => void }) {
  const tone = state === "confirmed" ? "border-emerald-600/30 bg-emerald-50" : state === "unconfirmed" ? "border-brand/30 bg-brand-soft" : "border-line bg-cream-2";
  return (
    <div role="status" aria-live="polite" data-testid="payment-state" data-state={state} className={`mt-5 rounded-2xl border px-4 py-3 text-sm text-ink ${tone}`}>
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
        <p className="flex-1">
          {state === "confirmed" && <strong className="font-semibold">Pago confirmado. </strong>}
          {state === "confirmed" ? "Tu compra ya está disponible." : PAYMENT_RETURN_TEXT[state]}
        </p>
        {state === "confirmed" && (
          <Link href="/chat" className={`${btn.base} ${btn.brand} ${btn.size.md}`}>
            Seguir conversando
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

/** Prueba gratuita en «Tu plan» (decisión (f)): mensajes restantes, siempre visible mientras no haya plan. */
function TrialStatus({ trial, unlimited }: { trial?: { used: number; limit: number } | null; unlimited: boolean }) {
  const v = trialView(trial);
  if (!v) return <p className="mt-1 text-sm text-ink-soft">Sin suscripción. Puedes comprar créditos sin suscribirte.</p>;
  return (
    <div className="mt-2" data-testid="trial-status">
      <p className="text-sm font-medium text-ink">
        {v.exhausted ? `Has usado los ${v.limit} mensajes de tu prueba` : `Te ${v.remaining === 1 ? "queda 1 mensaje" : `quedan ${v.remaining} mensajes`} de ${v.limit}`}
      </p>
      <div
        className="mt-2 h-2 overflow-hidden rounded-full bg-cream-2"
        role="progressbar"
        aria-label="Mensajes de prueba usados"
        aria-valuemin={0}
        aria-valuemax={v.limit}
        aria-valuenow={v.used}
      >
        <div className="h-full rounded-full bg-brand" style={{ width: `${(v.used / v.limit) * 100}%` }} />
      </div>
      <p className="mt-2 text-sm text-ink-soft">
        {v.exhausted
          ? "Tu pareja y vuestra conversación se guardan. Elige un plan para seguir hablando justo donde lo dejasteis."
          : `Con un plan, ${unlimited ? "mensajes sin límite diario" : "muchos más mensajes"}. Los créditos sirven para fotos, notas de voz y vídeos.`}
      </p>
    </div>
  );
}
