"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/kascai/icons";
import { balanceLine, costQuote, creditsText, spendLabel } from "@/lib/kascai/credits";
import { useKeyboardViewport } from "@/components/kascai/chat/layout";

/**
 * Diálogo propio de Kascai (fase 4 UX): sustituye a `window.confirm`. En móvil es una hoja inferior; desde 640 px,
 * un diálogo centrado. Se cierra con Escape, con «Cancelar» o tocando fuera (salvo mientras procesa), mantiene el foco
 * dentro (Tab cíclico) y lo devuelve al botón que lo abrió. Al recibir el foco se cierra el teclado virtual.
 */
export function Sheet({
  title,
  onClose,
  busy = false,
  children,
  actions,
  testId,
}: {
  title: string;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
  actions: ReactNode;
  testId?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  const busyRef = useRef(busy);
  const closeRef = useRef(onClose);
  useEffect(() => {
    busyRef.current = busy;
    closeRef.current = onClose;
  });
  const keyboard = useKeyboardViewport();

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const box = ref.current;
    (box?.querySelector<HTMLElement>("[data-autofocus]") ?? box?.querySelector<HTMLElement>("button,a"))?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (!busyRef.current) closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !box) return;
      const items = [...box.querySelectorAll<HTMLElement>("a[href],button:not([disabled]),[tabindex]:not([tabindex='-1'])")];
      if (!items.length) return;
      const [first, last] = [items[0], items[items.length - 1]];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (opener?.isConnected && opener.tagName !== "TEXTAREA") opener.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div
      className="fixed inset-x-0 top-0 z-[60] flex h-dvh items-end justify-center sm:items-center sm:p-4"
      style={keyboard ? { height: keyboard.height, transform: `translateY(${keyboard.top}px)` } : undefined}
    >
      <div data-sheet-backdrop aria-hidden onClick={() => !busyRef.current && closeRef.current()} className="absolute inset-0 bg-ink/30 animate-rise" />
      <section
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="kascai-sheet-title"
        data-testid={testId}
        data-sheet
        className="relative flex max-h-[92dvh] w-full animate-rise flex-col rounded-t-[1.75rem] border-t border-line bg-paper pb-safe shadow-lift sm:max-w-md sm:rounded-[1.75rem] sm:border sm:pb-0"
      >
        <div className="flex shrink-0 items-start justify-between gap-2 px-5 pb-1 pt-4 [@media(max-height:500px)]:pt-2">
          <h2 id="kascai-sheet-title" className="pt-2 font-display text-lg font-bold leading-snug">
            {title}
          </h2>
          <button
            type="button"
            onClick={() => !busy && onClose()}
            disabled={busy}
            aria-label="Cerrar"
            className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-cream-2 disabled:opacity-40"
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-3 text-sm leading-relaxed">{children}</div>
        <div className="flex shrink-0 flex-wrap gap-2 border-t border-line/70 px-5 py-3 [&>*]:min-h-12 [@media(max-height:500px)]:py-2 [@media(max-height:500px)]:[&>*]:min-h-11">
          {actions}
        </div>
      </section>
    </div>,
    document.body,
  );
}

export const primaryButton =
  "inline-flex min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-full bg-brand px-4 font-semibold text-paper hover:bg-brand-deep disabled:opacity-60";
export const secondaryButton =
  "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-line px-5 font-semibold text-ink hover:bg-cream-2 disabled:opacity-60 sm:flex-1";

/** Resumen de coste: qué cuesta, el saldo y el saldo resultante (o lo que falta). */
export function CostBox({ price, balance, plan }: { price?: number; balance?: number | null; plan?: string }) {
  if (plan) {
    return (
      <p data-cost className="mt-3 rounded-2xl border border-line bg-cream px-4 py-3 font-semibold text-ink">
        {plan}
      </p>
    );
  }
  if (price === undefined) return null;
  const q = typeof balance === "number" ? costQuote(price, balance) : null;
  return (
    <dl data-cost className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-2xl border border-line bg-cream px-4 py-3">
      <dt className="text-ink-soft">Coste</dt>
      <dd className="text-right font-semibold text-ink">{creditsText(price)}</dd>
      <dt className="text-ink-soft">{q?.mode === "credits" ? "Saldo" : "Tu saldo"}</dt>
      <dd data-balance className={`text-right font-semibold ${q?.mode === "insufficient" ? "text-brand-deep" : "text-ink"}`}>
        {q ? (q.mode === "credits" ? `${q.balance} → ${creditsText(q.after)}` : creditsText(q.balance)) : "se descuenta de tu saldo"}
      </dd>
      {q?.mode === "insufficient" && <dd className="col-span-2 text-right text-xs text-brand-deep">{balanceLine(q)}</dd>}
    </dl>
  );
}

export type CreditAsk = {
  /** Título: la operación («Desbloquear esta foto»). */
  title: string;
  /** Qué se va a recibir y qué ocurre al confirmar. */
  body: ReactNode;
  preview?: { src: string; alt: string };
  price: number;
  /** Saldo disponible que ha dado el servidor (null si no se conoce). */
  balance: number | null;
  /** Nota bajo el coste (p. ej. «Si no se puede generar, no se cobra»). */
  note?: string;
  confirmLabel?: string;
  /**
   * Operación que se ejecuta con el diálogo abierto («Desbloqueando…»); si lanza un Error, su mensaje se muestra en
   * el diálogo y se puede reintentar. Sin `run`, el diálogo se cierra al confirmar.
   */
  run?: () => Promise<void>;
};
export type SimpleAsk = { title: string; body: ReactNode; confirmLabel: string; destructive?: boolean };

type Open = ({ type: "credits" } & CreditAsk) | ({ type: "simple" } & SimpleAsk);

/**
 * Diálogos de confirmación con promesa, como `window.confirm` pero propios: `await askCredits({...})` resuelve true si
 * se confirma (y, con `run`, si la operación terminó bien) y false si se cancela. Una sola confirmación a la vez: la
 * doble pulsación no lanza dos operaciones.
 */
export function useConfirmSheet() {
  const [open, setOpen] = useState<Open | null>(null);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const running = useRef(false);
  const current = useRef<Open | null>(null);

  const finish = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    running.current = false;
    setOpen(null);
    setState({ busy: false, error: null });
  }, []);

  const show = useCallback((o: Open) => {
    resolver.current?.(false); // una pregunta anterior sin responder se da por cancelada
    setState({ busy: false, error: null });
    running.current = false;
    current.current = o;
    setOpen(o);
    return new Promise<boolean>((resolve) => (resolver.current = resolve));
  }, []);
  const askCredits = useCallback((o: CreditAsk) => show({ type: "credits", ...o }), [show]);
  const confirm = useCallback((o: SimpleAsk) => show({ type: "simple", ...o }), [show]);

  async function accept() {
    if (!open || running.current) return; // doble pulsación: una sola operación
    running.current = true;
    if (open.type === "credits" && open.run) {
      setState({ busy: true, error: null });
      try {
        await open.run();
      } catch (e) {
        running.current = false;
        setState({ busy: false, error: e instanceof Error && e.message ? e.message : "No se ha podido completar. Inténtalo de nuevo." });
        return;
      }
    }
    if (open.type === "credits" && !open.run) {
      // Se confirma en el acto, pero el diálogo sigue visible un instante: un segundo toque no cae sobre lo de detrás.
      resolver.current?.(true);
      resolver.current = null;
      setState({ busy: true, error: null });
      const shown = open;
      setTimeout(() => current.current === shown && finish(true), 350); // si ya se abrió otra pregunta, no se cierra
      return;
    }
    finish(true);
  }

  let dialog: ReactNode = null;
  if (open?.type === "simple") {
    dialog = (
      <Sheet
        title={open.title}
        onClose={() => finish(false)}
        testId="confirm-sheet"
        actions={
          <>
            <button type="button" data-autofocus onClick={() => finish(false)} className={secondaryButton}>
              Cancelar
            </button>
            <button type="button" onClick={() => void accept()} className={open.destructive ? `${primaryButton} bg-brand-deep` : primaryButton}>
              {open.confirmLabel}
            </button>
          </>
        }
      >
        <div className="text-ink-soft">{open.body}</div>
      </Sheet>
    );
  } else if (open?.type === "credits") {
    const short = typeof open.balance === "number" && open.balance < open.price;
    dialog = (
      <Sheet
        title={open.title}
        onClose={() => finish(false)}
        busy={state.busy}
        testId="credit-sheet"
        actions={
          short ? (
            <>
              <button type="button" onClick={() => finish(false)} className={secondaryButton}>
                Ahora no
              </button>
              <Link href="/planes#creditos-h" data-autofocus className={primaryButton}>
                Comprar créditos
              </Link>
            </>
          ) : (
            <>
              <button type="button" onClick={() => finish(false)} disabled={state.busy} className={secondaryButton}>
                Cancelar
              </button>
              <button type="button" data-autofocus onClick={() => void accept()} disabled={state.busy} aria-busy={state.busy} className={primaryButton}>
                {state.busy ? "Procesando…" : state.error ? "Reintentar" : (open.confirmLabel ?? spendLabel(open.price))}
              </button>
            </>
          )
        }
      >
        <div className="flex gap-3">
          {open.preview && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={open.preview.src} alt={open.preview.alt} className="h-24 w-[4.5rem] shrink-0 rounded-xl object-cover [@media(max-height:500px)]:h-16 [@media(max-height:500px)]:w-12" />
          )}
          <div className="min-w-0 text-ink-soft">{open.body}</div>
        </div>
        <CostBox price={open.price} balance={open.balance} />
        {short ? (
          <p className="mt-2 text-xs text-ink-soft">No se ha cobrado nada. Cuando compres créditos podrás volver aquí y continuar.</p>
        ) : (
          open.note && <p className="mt-2 text-xs text-ink-soft">{open.note}</p>
        )}
        {state.error && (
          <p role="alert" className="mt-3 rounded-2xl border border-brand/25 bg-brand-soft px-3 py-2 text-brand-deep">
            {state.error}
          </p>
        )}
      </Sheet>
    );
  }
  return { askCredits, confirm, dialog, isOpen: open !== null };
}
