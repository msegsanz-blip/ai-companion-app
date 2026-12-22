"use client";

import Link from "next/link";
import { primaryButton, Sheet } from "@/components/kascai/sheet";
import { creditsText } from "@/lib/kascai/credits";
import type { FeatureView } from "@/lib/kascai/feature-offer";

/**
 * Ventana común «Fotos» / «Vídeos» / «Notas de voz» cuando no hay prestaciones incluidas ni créditos suficientes:
 * beneficio, coste real, saldo, lo que falta y cómo seguir (comprar créditos o, solo si existe un plan que la incluya
 * en mayor cantidad, ver planes). Compacta y sin detalles internos. `onLeave` se llama antes de ir a /planes para
 * conservar la petición del usuario.
 */
export function FeatureSheet({
  view,
  noCharge,
  writtenNote,
  activation,
  onClose,
  onLeave,
  onContinue,
}: {
  view: FeatureView;
  /** Tras un intento bloqueado: «No se ha realizado ningún cargo». */
  noCharge?: boolean;
  /** Notas de voz: «Puedes seguir conversando por escrito». */
  writtenNote?: boolean;
  /**
   * Notas de voz con créditos suficientes pero sin autorizar su uso: el botón principal lo activa (no se compra nada).
   */
  activation?: { state: "idle" | "busy" | "done" | "error"; onActivate: () => void };
  onClose: () => void;
  onLeave?: () => void;
  /** Ya hay saldo suficiente (p. ej., tras comprar en otra pestaña): repetir la petición. */
  onContinue?: () => void;
}) {
  const short = view.missing !== null && view.missing > 0;
  const canActivate = activation && !short;
  return (
    <Sheet
      title={view.title}
      onClose={onClose}
      testId="feature-sheet"
      actions={
        <div className="flex w-full flex-col gap-2" data-feature={view.feature}>
          {onContinue && !short && view.balance !== null ? (
            <button type="button" data-autofocus data-action="continue" onClick={onContinue} className={`${primaryButton} min-h-12 w-full`}>
              Continuar
            </button>
          ) : canActivate ? (
            activation.state === "done" ? (
              <button type="button" data-autofocus onClick={onClose} className={`${primaryButton} min-h-12 w-full`}>
                Entendido
              </button>
            ) : (
              <button
                type="button"
                data-autofocus
                data-action="activate"
                onClick={activation.onActivate}
                disabled={activation.state === "busy"}
                className={`${primaryButton} min-h-12 w-full`}
              >
                {activation.state === "busy" ? "Activando…" : "Usar mis créditos"}
              </button>
            )
          ) : (
            <Link href="/planes#creditos-h" data-autofocus data-action="buy" onClick={onLeave} className={`${primaryButton} min-h-12 w-full`}>
              Comprar créditos
            </Link>
          )}
          {view.upgrade && (
            <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-center text-[13px] text-ink-soft" data-upgrade>
              <span>{view.upgrade.question}</span>
              <Link href="/planes" data-action="plans" onClick={onLeave} className="inline-flex min-h-11 items-center px-1 font-semibold text-brand-deep underline underline-offset-2">
                Ver planes
              </Link>
            </div>
          )}
        </div>
      }
    >
      <p className="text-ink-soft" data-description>
        {view.description}
      </p>
      <dl data-cost className="mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 rounded-2xl border border-line bg-cream px-4 py-3">
        <dt className="text-ink-soft">Coste</dt>
        <dd data-price className="text-right font-semibold text-ink">
          {view.priceText}
        </dd>
        {view.balance !== null && (
          <>
            <dt className="text-ink-soft">Tu saldo</dt>
            <dd data-balance className="text-right font-semibold text-ink">
              {creditsText(view.balance)}
            </dd>
          </>
        )}
        {short && (
          <>
            <dt className="text-brand-deep">Te faltan</dt>
            <dd data-missing className="text-right font-semibold text-brand-deep">
              {creditsText(view.missing!)}
            </dd>
          </>
        )}
      </dl>
      {view.planLine && (
        <p data-plan-line className="mt-2 text-xs text-ink-soft">
          {view.planLine}
        </p>
      )}
      {canActivate && activation.state !== "done" && (
        <p className="mt-2 text-xs text-ink-soft">Se usarán tus créditos solo cuando no te queden notas incluidas. Puedes desactivarlo en tu perfil.</p>
      )}
      {canActivate && activation.state === "done" && (
        <p role="status" className="mt-2 text-xs text-ink">
          Activado. Las próximas respuestas podrán llegarte como nota de voz.
        </p>
      )}
      {activation?.state === "error" && (
        <p role="alert" className="mt-2 text-xs text-brand-deep">
          No se ha podido activar. Inténtalo de nuevo.
        </p>
      )}
      {writtenNote && <p className="mt-2 text-xs text-ink-soft">Puedes seguir conversando por escrito.</p>}
      {noCharge && (
        <p data-no-charge className="mt-1 text-xs text-ink-soft/80">
          No se ha realizado ningún cargo.
        </p>
      )}
    </Sheet>
  );
}
