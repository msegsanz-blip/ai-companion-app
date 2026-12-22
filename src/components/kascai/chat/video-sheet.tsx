"use client";

import { useRef, useState } from "react";
import { CostBox, primaryButton, secondaryButton, Sheet } from "@/components/kascai/sheet";
import { balanceLine, mentionsSpecificPhoto, spendLabel, type Quote } from "@/lib/kascai/credits";

/**
 * Antes de pedir un vídeo (fase 4 UX, UX-017): qué se va a recibir, cuánto dura, cuánto tarda y qué cuesta (cuota del
 * plan o créditos, con el saldo resultante). Sin saldo suficiente, el chat muestra en su lugar la ventana común
 * «Vídeos» (FeatureSheet). Si el usuario pide expresamente animar una foto que sigue bloqueada, se dice ANTES y se
 * ofrece desbloquearla. Las reglas de procedencia no cambian (las aplica el servidor).
 */
export function VideoSheet({
  name,
  detail,
  latest,
  portraitUrl,
  quote,
  loading,
  billed,
  onClose,
  onUnlock,
  onConfirm,
}: {
  name: string;
  detail: string;
  latest: { mediaUrl?: string; locked?: boolean } | null;
  portraitUrl: string;
  quote: Quote | null;
  loading: boolean;
  /** Con cuenta (se cobra); en modo local no hay créditos. */
  billed: boolean;
  onClose: () => void;
  onUnlock: () => void;
  onConfirm: (q: Quote | null) => void;
}) {
  const sent = useRef(false); // doble pulsación: una sola petición
  const [requested, setRequested] = useState(false);
  // Sin escena descrita (se reutilizaría la última foto) o pidiendo «esta foto», con la última foto aún bloqueada: se
  // avisa antes. Con una escena nueva descrita no hace falta ninguna foto previa.
  const lockedLatest = Boolean(latest?.locked) && !mentionsSpecificPhoto(detail) && (!detail.trim() || /\b(esta|esa|la|última|ultima)\s+foto\b/i.test(detail));
  const preview = lockedLatest ? (latest?.mediaUrl ?? portraitUrl) : portraitUrl;
  const confirm = () => {
    if (sent.current) return;
    sent.current = true;
    setRequested(true);
    onConfirm(quote);
  };

  let actions;
  if (lockedLatest) {
    actions = (
      <>
        <button type="button" onClick={onClose} className={secondaryButton}>
          Cancelar
        </button>
        <button type="button" data-autofocus onClick={onUnlock} className={primaryButton}>
          Desbloquear foto
        </button>
      </>
    );
  } else {
    actions = (
      <>
        <button type="button" onClick={onClose} className={secondaryButton}>
          Cancelar
        </button>
        <button type="button" data-autofocus onClick={confirm} disabled={(billed && loading) || requested} className={primaryButton}>
          {requested ? "Pidiendo…" : quote?.mode === "credits" && !quote.auto ? spendLabel(quote.price) : "Pedir vídeo"}
        </button>
      </>
    );
  }

  return (
    <Sheet title="Pedir un vídeo" onClose={onClose} testId="video-sheet" actions={actions}>
      <div className="flex gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={preview}
          alt={lockedLatest ? "Foto bloqueada de la conversación" : `Retrato de ${name}`}
          className={`h-24 w-[4.5rem] shrink-0 rounded-xl object-cover [@media(max-height:500px)]:h-16 [@media(max-height:500px)]:w-12 ${lockedLatest ? "blur-[2px]" : ""}`}
        />
        <div className="min-w-0 text-ink-soft">
          <p>
            <strong className="text-ink">{name} te enviará un vídeo personalizado de unos 5 segundos</strong>
            {detail ? <>: «{detail.slice(0, 80)}»</> : <>. Describe la escena que quieras en el cuadro de texto.</>}
          </p>
          <p className="mt-1">Tarda unos minutos; puedes seguir conversando mientras tanto.</p>
        </div>
      </div>

      {lockedLatest ? (
        <p data-video-blocked className="mt-3 rounded-2xl border border-gold/50 bg-gold/10 px-4 py-3 text-ink">
          Esa foto sigue bloqueada. Desbloquéala primero para poder animarla, o pide antes otra foto. No se ha cobrado nada.
        </p>
      ) : !billed ? null : loading ? (
        <p className="mt-3 rounded-2xl border border-line bg-cream px-4 py-3 text-ink-soft">Consultando tu saldo…</p>
      ) : quote?.mode === "plan" ? (
        <CostBox plan={balanceLine(quote)} />
      ) : quote ? (
        <>
          <CostBox price={quote.price} balance={quote.balance} />
          <p className="mt-2 text-xs text-ink-soft">
            {quote.mode === "credits" && quote.auto ? (
              <span data-auto-credits className="block font-semibold text-ink">
                Uso automático de créditos activado: no te pediremos confirmarlo.{" "}
              </span>
            ) : null}
            Solo se cobra si el vídeo se entrega: si no se puede generar, se devuelve la reserva.
          </p>
        </>
      ) : (
        <p className="mt-3 text-xs text-ink-soft">Si hace falta usar créditos, verás el coste y tu saldo antes de que se cobre nada.</p>
      )}
    </Sheet>
  );
}
