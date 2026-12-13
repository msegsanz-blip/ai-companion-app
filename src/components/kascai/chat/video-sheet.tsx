"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { CostBox, primaryButton, secondaryButton, Sheet } from "@/components/kascai/sheet";
import { balanceLine, mentionsSpecificPhoto, spendLabel, type Quote } from "@/lib/kascai/credits";

/**
 * Antes de pedir un vídeo (fase 4 UX, UX-017): de qué imagen parte, cuánto dura, cuánto tarda y qué cuesta (cuota
 * del plan o créditos, con el saldo resultante). Si la última foto de la pareja sigue bloqueada, se dice ANTES y se
 * ofrece desbloquearla, en lugar de cobrar, fallar y devolver. Las reglas de procedencia no cambian: el servidor solo
 * anima el retrato o fotos que haya generado Kascai, nunca fotos del usuario.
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
  const lockedLatest = Boolean(latest?.locked) && !mentionsSpecificPhoto(detail);
  const source = latest ? "la última foto que te ha enviado" : "su retrato";
  const preview = latest?.mediaUrl ?? portraitUrl;
  const short = quote?.mode === "insufficient";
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
  } else if (short) {
    actions = (
      <>
        <Link href="/planes" className={secondaryButton}>
          Ver planes
        </Link>
        <Link href="/planes#creditos-h" data-autofocus className={primaryButton}>
          Comprar créditos
        </Link>
      </>
    );
  } else {
    actions = (
      <>
        <button type="button" onClick={onClose} className={secondaryButton}>
          Cancelar
        </button>
        <button type="button" data-autofocus onClick={confirm} disabled={(billed && loading) || requested} className={primaryButton}>
          {requested ? "Pidiendo…" : quote?.mode === "credits" ? spendLabel(quote.price) : "Pedir vídeo"}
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
          alt={latest ? "Última foto de la conversación" : `Retrato de ${name}`}
          className={`h-24 w-[4.5rem] shrink-0 rounded-xl object-cover [@media(max-height:500px)]:h-16 [@media(max-height:500px)]:w-12 ${lockedLatest ? "blur-[2px]" : ""}`}
        />
        <div className="min-w-0 text-ink-soft">
          <p>
            <strong className="text-ink">Vídeo corto, de unos 5 segundos,</strong> animando {source}
            {detail ? <> con lo que has escrito: «{detail.slice(0, 80)}»</> : null}.
          </p>
          <p className="mt-1">Tarda unos minutos; puedes seguir conversando mientras tanto.</p>
        </div>
      </div>
      <p className="mt-2 text-xs text-ink-soft">
        Puedes pedir otra foto suya escribiéndolo (por ejemplo, «la primera foto»). Solo se animan su retrato y fotos que te haya enviado {name},
        nunca fotos tuyas.
      </p>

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
            {short ? "No se ha cobrado nada." : "Solo se cobra si el vídeo se entrega: si no se puede generar, se devuelve la reserva."}
          </p>
        </>
      ) : (
        <p className="mt-3 text-xs text-ink-soft">Si hace falta usar créditos, verás el coste y tu saldo antes de que se cobre nada.</p>
      )}
    </Sheet>
  );
}
