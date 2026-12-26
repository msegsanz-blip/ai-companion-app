"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Icon } from "@/components/kascai/icons";
import { keyboardViewport, nearBottom } from "@/lib/kascai/chat-ui";
import { caretDiagState } from "@/components/kascai/chat/caret-diag";

/**
 * Área visible con el teclado abierto en iPhone (Safari no redimensiona la página): el chat se ajusta a ella para que
 * el cuadro de texto y el último mensaje queden encima del teclado. En el resto de casos devuelve null (altura 100dvh).
 */
export function useKeyboardViewport() {
  const [vp, setVp] = useState<{ height: number; top: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const next = keyboardViewport(vv, window.innerHeight);
      setVp((prev) => (prev?.height === next?.height && prev?.top === next?.top ? prev : next));
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);
  return vp;
}

// TEMPORAL (diagnóstico del cursor, variante D): con el cuadro enfocado, la lista baja sin animación.
const instantWhileTyping = () => caretDiagState.instantScroll && document.activeElement?.tagName === "TEXTAREA";

/**
 * Desplazamiento del chat: se sigue el último mensaje solo si el usuario ya está al final (o acaba de enviar algo).
 * Si está leyendo mensajes antiguos, lo que llega o termina de cargar (fotos, vídeos) no le mueve la vista. Al abrir
 * otra conversación se coloca al final sin animación.
 */
export function useChatScroll(key: string | null, items: { length: number; lastIsMine: boolean }, pending: unknown) {
  const scrollRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const shownKey = useRef<string | null>(null);
  const count = useRef(0);
  // Mientras dura un desplazamiento animado de la propia app, sus eventos «scroll» no cuentan como lectura del usuario
  // (si no, el contenido que termina de cargar durante la animación dejaría la vista a medias).
  const animating = useRef(false);
  const animTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Alto visible del área: si cambia (teclado, giro, avisos), el «scroll» que provoca el navegador no es del usuario.
  const viewHeight = useRef(0);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !key) return;
    if (shownKey.current !== key) {
      shownKey.current = key;
      count.current = items.length;
      stick.current = true;
      viewHeight.current = el.clientHeight;
      el.scrollTop = el.scrollHeight;
      return;
    }
    if (items.length > count.current && items.lastIsMine) stick.current = true;
    count.current = items.length;
    if (!stick.current) return;
    animating.current = true;
    clearTimeout(animTimer.current);
    animTimer.current = setTimeout(() => {
      animating.current = false;
      if (stick.current) el.scrollTop = el.scrollHeight;
    }, 700);
    // TEMPORAL (diagnóstico del cursor, variante D): sin animación mientras se escribe. Fuera del diagnóstico, igual.
    el.scrollTo({ top: el.scrollHeight, behavior: instantWhileTyping() ? "instant" : "smooth" });
  }, [key, items.length, items.lastIsMine, pending]);

  useEffect(() => () => clearTimeout(animTimer.current), []);

  // Cambios de tamaño (imagen que termina de cargar, teclado, giro): si se seguía el final, se sigue.
  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      viewHeight.current = el.clientHeight;
      if (!stick.current) return;
      if (animating.current) el.scrollTo({ top: el.scrollHeight, behavior: instantWhileTyping() ? "instant" : "smooth" });
      else el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    ro.observe(content);
    return () => ro.disconnect();
  }, [key]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    if (el.clientHeight !== viewHeight.current) {
      viewHeight.current = el.clientHeight;
      if (stick.current) el.scrollTop = el.scrollHeight;
      return;
    }
    if (!animating.current) stick.current = nearBottom(el);
  };
  /** El usuario toca o usa la rueda: su gesto manda sobre cualquier desplazamiento automático en curso. */
  const onUserScroll = () => {
    animating.current = false;
    clearTimeout(animTimer.current);
  };
  return { scrollRef, contentRef, onScroll, onUserScroll };
}

/**
 * Panel de información de la pareja: hoja inferior en móvil (hasta el 85 % del alto; 60 % en horizontal) y panel
 * lateral desde 640 px. Se cierra con Escape, tocando fuera o con su botón, y devuelve el foco a quien lo abrió.
 */
export function InfoSheet({
  name,
  age,
  voice,
  portraitUrl,
  memory,
  mode,
  onClose,
  onOpenPortrait,
  onDelete,
}: {
  name: string;
  age?: number | null;
  voice?: string | null;
  portraitUrl: string;
  memory: string[];
  mode: "local" | "supabase";
  onClose: () => void;
  onOpenPortrait: () => void;
  onDelete: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [onClose]);

  return createPortal(
    <>
      <div data-sheet-backdrop aria-hidden onClick={onClose} className="fixed inset-0 z-40 bg-ink/25 animate-rise" />
      <section
        id="partner-info"
        role="dialog"
        aria-modal="true"
        aria-labelledby="partner-info-title"
        className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] animate-rise flex-col rounded-t-[1.75rem] border-t border-line bg-paper pb-safe shadow-lift [@media(max-height:500px)]:max-h-[60dvh] sm:inset-y-0 sm:left-auto sm:right-0 sm:max-h-none sm:w-[24rem] sm:rounded-none sm:rounded-l-[1.75rem] sm:border-l sm:border-t-0 sm:pt-[env(safe-area-inset-top)]"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 px-5 pb-1 pt-3">
          <h2 id="partner-info-title" className="font-display text-lg font-bold">
            Sobre {name}
          </h2>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Cerrar la información" className="-mr-2 flex h-11 w-11 items-center justify-center rounded-full text-ink-soft hover:bg-cream-2">
            <Icon name="close" />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-5">
          <div className="flex gap-4 pt-2">
            <button type="button" onClick={onOpenPortrait} aria-label={`Ampliar el retrato de ${name}`} className="shrink-0 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={portraitUrl} alt="" className="h-20 w-20 rounded-2xl object-cover" />
            </button>
            <div className="min-w-0 text-sm">
              <p className="font-display text-lg font-bold">{name}</p>
              {age ? <p className="text-ink-soft">{age} años</p> : null}
              {voice && <p className="text-ink-soft">Voz: {voice}</p>}
              <p className="mt-1 text-xs text-ink-soft">Personaje ficticio generado por IA. No es una persona real.</p>
            </div>
          </div>
          <div className="mt-4 rounded-2xl border border-line bg-cream p-4 text-sm">
            <p className="flex items-center gap-2 font-semibold">
              <Icon name="memory" className="h-4 w-4 text-brand" /> Lo que {name} recuerda de ti
            </p>
            {memory.length ? (
              <ul className="mt-2 space-y-1 text-ink-soft">
                {memory.map((m) => (
                  <li key={m}>· {m}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-ink-soft">Aún nada. Irá guardando lo importante que le cuentes.</p>
            )}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            {mode === "supabase" ? (
              <Link href="/parejas" className="inline-flex min-h-11 items-center font-semibold text-brand-deep underline underline-offset-2">
                Editar o eliminar en Mis parejas
              </Link>
            ) : (
              <button type="button" onClick={onDelete} className="inline-flex min-h-11 items-center font-semibold text-brand-deep underline underline-offset-2">
                Eliminar pareja
              </button>
            )}
          </div>
        </div>
      </section>
    </>,
    document.body,
  );
}
