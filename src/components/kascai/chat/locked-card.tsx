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
        <div className="absolute inset-0 bg-gradient-to-b from-ink/10 via-ink/30 to-ink/90" />
        <span className="absolute left-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-paper/20 text-paper backdrop-blur-sm" aria-hidden>
          <Icon name="lock" className="h-4 w-4" />
        </span>
        {view.caption && (
          <span data-testid="offer-caption" className="absolute right-3 top-3 rounded-full bg-paper/20 px-2.5 py-1 text-[11px] font-medium leading-none text-paper backdrop-blur-sm">
            {view.caption}
          </span>
        )}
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
        <div className="absolute inset-x-0 bottom-0 flex min-h-[55%] flex-col justify-end px-4 pb-3 pt-6 text-paper">
          <OfferBody view={view} busy={busy} error={error} onAction={onAction} />
        </div>
      </div>
    </div>
  );
}

/**
 * Contenido común de las tarjetas bloqueadas (foto, vídeo y audio), en una sola columna centrada:
 * título · precio y saldo (una línea si cabe) · botón principal a todo el ancho · enlace secundario separado.
 * Qué botones, qué precio y qué saldo se muestran lo decide offerCardView (lib/kascai/locked-offer.ts).
 */
function OfferBody({ view, busy, error, onAction }: { view: OfferCardView; busy: boolean; error?: string | null; onAction: (action: CardAction, price: number) => void }) {
  const parts = view.balanceLine ? view.balanceLine.split(" · ") : [];
  return (
    <div className="flex w-full flex-col items-center text-center">
      <p data-testid="offer-title" className="max-w-full text-[15px] font-semibold leading-snug [text-wrap:balance]">
        {view.title}
      </p>
      {parts.length > 0 && (
        // Cada parte no se corta por dentro: si no caben juntas, el saldo pasa entero a la línea siguiente.
        <p data-testid="offer-balance" className="mt-1.5 flex flex-wrap items-center justify-center gap-x-1.5 text-[13px] leading-snug text-paper/75">
          {parts.map((part, i) => (
            <span key={i} className={`whitespace-nowrap ${i === 0 && parts.length > 1 ? "font-semibold text-paper" : ""}`}>
              {i > 0 && (
                <span aria-hidden className="mr-1.5 text-paper/50">
                  ·
                </span>
              )}
              {part}
            </span>
          ))}
        </p>
      )}
      {error && !busy && (
        <p data-testid="locked-error" className="mt-2 text-xs leading-snug text-paper/90">
          {error}
        </p>
      )}
      <button
        type="button"
        data-testid="offer-primary"
        data-action={view.primary.action}
        disabled={busy}
        onClick={() => onAction(view.primary.action, view.price)}
        className="mt-3 min-h-11 w-full rounded-full bg-paper px-4 text-sm font-semibold text-ink transition active:scale-[0.98] disabled:opacity-60"
      >
        {view.primary.label}
      </button>
      {view.secondary && (
        <button
          type="button"
          data-testid="offer-secondary"
          data-action={view.secondary.action}
          disabled={busy}
          onClick={() => onAction(view.secondary!.action, view.price)}
          className="mt-1 min-h-11 px-3 text-[13px] font-semibold text-paper underline decoration-paper/50 underline-offset-4 transition active:opacity-70 disabled:opacity-60"
        >
          {view.secondary.label}
        </button>
      )}
    </div>
  );
}

function LockedAudio({ view, busy, error, onAction }: { view: OfferCardView; busy: boolean; error?: string | null; onAction: (action: CardAction, price: number) => void }) {
  return (
    <div data-testid="locked-card" data-kind="audio" data-included={view.included ? "1" : "0"} className="relative w-64 max-w-full overflow-hidden">
      <div className="relative flex w-full flex-col gap-3 bg-ink px-4 pb-3 pt-3 text-paper">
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
        <OfferBody view={view} busy={busy} error={error} onAction={onAction} />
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
