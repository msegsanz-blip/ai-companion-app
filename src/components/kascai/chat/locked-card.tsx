"use client";

import { Icon } from "@/components/kascai/icons";
import type { CardAction, OfferCardView } from "@/lib/kascai/locked-offer";

/** Forma de onda ESTÁTICA (alturas fijas): solo dibujo, no hay ningún audio generado detrás. */
const WAVE = [30, 55, 40, 75, 50, 90, 65, 45, 80, 60, 95, 70, 50, 85, 40, 65, 55, 75, 35, 60, 45, 70, 30, 50];

/**
 * Tarjeta de foto, vídeo o audio bloqueado (0030). Audio: candado y forma de onda estática (nada generado ni cobrado
 * antes de pulsar); al desbloquear, el mismo mensaje pasa a mostrar el reproductor de audio de siempre.
 * Foto y vídeo: La imagen es el retrato de la pareja muy desenfocado EN EL NAVEGADOR: no hay
 * ninguna foto ni vídeo generado detrás (nada se genera ni se cobra antes de pulsar) y nunca se presenta como si lo
 * hubiera. Al desbloquear, la misma tarjeta muestra «Preparando…» y después el contenido real, en el mismo mensaje.
 */
export function LockedCard({
  kind,
  portraitUrl,
  view,
  busy,
  error,
  onAction,
}: {
  kind: "photo" | "video_5s" | "audio";
  portraitUrl: string;
  view: OfferCardView;
  busy: boolean;
  error?: string | null;
  onAction: (action: CardAction, price: number) => void;
}) {
  const video = kind === "video_5s";
  if (kind === "audio") return <LockedAudio view={view} busy={busy} error={error} onAction={onAction} />;
  return (
    <div data-testid="locked-card" data-kind={kind} data-included={view.included ? "1" : "0"} className="relative w-64 max-w-full overflow-hidden">
      <div className="relative aspect-[3/4] w-full overflow-hidden bg-ink">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={portraitUrl} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-125 object-cover opacity-90 blur-2xl saturate-125" />
        <div className="absolute inset-0 bg-gradient-to-b from-ink/10 via-ink/25 to-ink/80" />
        <span className="absolute left-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-paper/20 text-paper backdrop-blur-sm" aria-hidden>
          <Icon name="lock" className="h-4 w-4" />
        </span>
        {video && !busy && (
          <span className="absolute left-1/2 top-1/4 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-paper/25 text-paper backdrop-blur-sm" aria-hidden>
            <Icon name="play" className="ml-0.5 h-6 w-6" />
          </span>
        )}
        {busy && (
          <div role="status" className="absolute inset-x-0 top-1/4 flex -translate-y-1/2 flex-col items-center gap-2 px-6 text-center text-xs text-paper">
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-paper border-t-transparent" />
            {video ? "Preparando tu vídeo… suele tardar unos minutos. Puedes seguir conversando." : "Preparando tu foto…"}
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 flex min-h-[50%] flex-col items-center justify-center gap-3 px-3 py-4 text-center text-paper">
          {view.caption && <span className="text-[11px] font-medium uppercase tracking-wide text-paper/80">{view.caption}</span>}
          <p className="text-[15px] font-semibold leading-snug">{view.title}</p>
          {error && !busy && (
            <p data-testid="locked-error" className="text-xs leading-snug text-paper/90">
              {error}
            </p>
          )}
          <button
            type="button"
            data-testid="offer-primary"
            data-action={view.primary.action}
            disabled={busy}
            onClick={() => onAction(view.primary.action, view.price)}
            className="min-h-11 w-full rounded-full bg-paper px-4 text-sm font-semibold text-ink transition active:scale-[0.98] disabled:opacity-60"
          >
            {view.primary.label}
          </button>
          {(view.secondary || view.balanceLine) && (
            <div className={`flex min-h-8 w-full items-center gap-2 text-xs [&>span:empty]:hidden ${view.secondary && view.balanceLine ? "justify-between" : "justify-center"}`}>
              {view.secondary ? (
                <button type="button" data-testid="offer-secondary" data-action={view.secondary.action} disabled={busy} onClick={() => onAction(view.secondary!.action, view.price)} className="min-h-8 shrink-0 whitespace-nowrap font-semibold underline underline-offset-2 disabled:opacity-60">
                  {view.secondary.label}
                </button>
              ) : (
                <span />
              )}
              {view.balanceLine && <span data-testid="offer-balance" className={`text-paper/75 ${view.secondary ? "text-right" : ""}`}>{view.balanceLine}</span>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function LockedAudio({ view, busy, error, onAction }: { view: OfferCardView; busy: boolean; error?: string | null; onAction: (action: CardAction, price: number) => void }) {
  return (
    <div data-testid="locked-card" data-kind="audio" data-included={view.included ? "1" : "0"} className="relative w-64 max-w-full overflow-hidden">
      <div className="relative flex w-full flex-col gap-3 bg-ink p-3 text-paper">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper/15" aria-hidden>
            <Icon name="lock" className="h-4 w-4" />
          </span>
          <div className="flex h-10 flex-1 items-center gap-[3px]" aria-hidden>
            {WAVE.map((h, i) => (
              <span key={i} className="w-[3px] flex-1 rounded-full bg-paper/45" style={{ height: `${h}%` }} />
            ))}
          </div>
        </div>
        {busy ? (
          <div role="status" className="flex items-center gap-2 text-xs text-paper/90">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-paper border-t-transparent" />
            Preparando tu audio…
          </div>
        ) : null}
        <p className="text-[15px] font-semibold leading-snug">{view.title}</p>
        {error && !busy && (
          <p data-testid="locked-error" className="text-xs leading-snug text-paper/90">
            {error}
          </p>
        )}
        <button
          type="button"
          data-testid="offer-primary"
          data-action={view.primary.action}
          disabled={busy}
          onClick={() => onAction(view.primary.action, view.price)}
          className="min-h-11 w-full rounded-full bg-paper px-4 text-sm font-semibold text-ink transition active:scale-[0.98] disabled:opacity-60"
        >
          {view.primary.label}
        </button>
        {(view.secondary || view.balanceLine) && (
          <div className="flex min-h-8 items-center justify-between gap-2 text-xs">
            {view.secondary ? (
              <button type="button" data-testid="offer-secondary" data-action={view.secondary.action} disabled={busy} onClick={() => onAction(view.secondary!.action, view.price)} className="min-h-8 font-semibold underline underline-offset-2 disabled:opacity-60">
                {view.secondary.label}
              </button>
            ) : (
              <span />
            )}
            {view.balanceLine && <span data-testid="offer-balance" className="text-paper/75">{view.balanceLine}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Compatibilidad (mensajes anteriores a las tarjetas de audio): «Escuchar en voz · 1 crédito» en un mensaje que la pareja escribió porque no quedaban notas de voz incluidas. El
 * audio solo se genera al pulsar. Sin créditos, una línea breve con las opciones (sin ventanas ni avisos grandes).
 */
export function ListenOffer({
  view,
  busy,
  error,
  onAction,
}: {
  view: OfferCardView;
  busy: boolean;
  error?: string | null;
  onAction: (action: CardAction, price: number) => void;
}) {
  if (view.primary.action === "unlock") {
    return (
      <div data-testid="listen-offer" className="mt-1.5">
        <button
          type="button"
          data-testid="listen-button"
          disabled={busy}
          onClick={() => onAction("unlock", view.price)}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line bg-cream px-3 text-[13px] font-semibold text-brand-deep transition active:scale-95 disabled:opacity-60"
        >
          {busy ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand border-t-transparent" /> : <Icon name="voice" className="h-4 w-4 text-brand" />}
          {busy ? "Preparando la nota de voz…" : view.primary.label}
        </button>
        {error && !busy && <p data-testid="listen-error" className="mt-1 text-xs text-bubble-partner-time">{error}</p>}
      </div>
    );
  }
  return (
    <div data-testid="listen-offer" data-state="no-credits" className="mt-1.5 rounded-2xl bg-cream-2 px-3 py-2 text-[13px] leading-snug text-ink-soft">
      <p>{view.title}. Puedes seguir hablando por escrito.</p>
      <div className="mt-1 flex flex-wrap gap-x-3">
        <button type="button" data-testid="offer-primary" data-action={view.primary.action} onClick={() => onAction(view.primary.action, view.price)} className="min-h-8 font-semibold text-brand-deep underline underline-offset-2">
          {view.primary.label}
        </button>
        {view.secondary && (
          <button type="button" data-testid="offer-secondary" data-action={view.secondary.action} onClick={() => onAction(view.secondary!.action, view.price)} className="min-h-8 font-semibold text-brand-deep underline underline-offset-2">
            {view.secondary.label}
          </button>
        )}
      </div>
    </div>
  );
}
