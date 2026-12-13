"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { KascaiLogo } from "@/components/kascai/brand";
import { Icon } from "@/components/kascai/icons";
import { AccountMenu } from "@/components/kascai/account-menu";
import { btn } from "@/components/kascai/ui";
import { PLAN_TAGLINE, PlanCard } from "@/components/kascai/plan-card";
import { SupportLink } from "@/components/kascai/support";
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
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [paid, setPaid] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/billing/summary", { cache: "no-store" });
    if (res.status === 401) return void window.location.replace("/acceder?next=/planes");
    if (!res.ok) throw new Error("No se pudo cargar tu cuenta.");
    const d = (await res.json()) as Summary;
    setData(d);
    return d;
  }, []);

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
        // Pago confirmado y aplicado: abono de créditos (granted / duplicate si ya lo aplicó el webhook) o plan sincronizado.
        const applied = (c: { outcome?: string; detail?: string } | null) => c?.outcome === "processed";
        await post("/api/billing/sync");
        if (result === "cancelado") {
          await load();
          setNotice("Pago cancelado. No se ha realizado ningún cargo.");
          return;
        }
        if (result === "ok" && sessionId) {
          setNotice("Pago recibido. Lo estamos confirmando…");
          for (let i = 0; i < 10 && !cancelled; i++) {
            if (i > 0) await new Promise((r) => setTimeout(r, 2000));
            if (applied(await post("/api/billing/confirm", { sessionId }))) {
              await load();
              setNotice("Listo: tu compra ya está disponible.");
              setPaid(true);
              return;
            }
          }
          await load();
          if (!cancelled) setNotice("Pago recibido. Si tu saldo o tu plan no se actualizan en unos minutos, recarga esta página.");
          return;
        }
        await load();
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "No se pudo cargar tu cuenta.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function go(endpoint: string, body: object | null, key: string) {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.url) throw new Error(d.error ?? "No se pudo continuar. Inténtalo de nuevo.");
      window.location.assign(d.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo continuar.");
      setBusy(null);
    }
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
          <div role="status" className="mt-5 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-cream-2 px-4 py-3 text-sm text-ink">
            <span className="flex-1">{notice}</span>
            {paid && (
              <Link href="/chat" className={`${btn.base} ${btn.brand} ${btn.size.md}`}>
                Seguir conversando
              </Link>
            )}
          </div>
        )}
        {error && <p role="alert" className="mt-5 rounded-2xl border border-brand/30 bg-brand-soft px-4 py-3 text-sm text-brand-deep">{error}</p>}
        {!data && !error && <p className="py-20 text-center text-ink-soft">Cargando…</p>}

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
                    <button type="button" disabled={!!busy || !data.paymentsEnabled} onClick={() => void go("/api/billing/portal", null, "portal")} className={`${btn.base} ${btn.ghost} ${btn.size.md} mt-4`}>
                      {busy === "portal" ? "Abriendo…" : "Cambiar de plan o cancelar"}
                    </button>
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
