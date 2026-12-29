"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Icon } from "@/components/kascai/icons";
import { keyboardViewport, nearBottom } from "@/lib/kascai/chat-ui";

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
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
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
      if (animating.current) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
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

/** Bajo la cabecera del chat (con su área segura) y, desde 640 px, con el borde derecho bajo el botón (i). */
function infoSheetPosition(): { top: number; right: number | null } {
  const header = document.querySelector("header[data-state]");
  const top = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
  const opener = document.querySelector('[aria-controls="partner-info"]');
  const right = window.innerWidth >= 640 && opener ? Math.max(8, window.innerWidth - opener.getBoundingClientRect().right) : null;
  return { top, right };
}

/**
 * Ficha «Sobre [nombre]»: foto, nombre, edad, identidad, voz y descripción física completa, con los datos guardados
 * de la pareja (un dato que una pareja antigua no tenga, no se muestra). Sin recuerdos: la memoria sigue funcionando en
 * la conversación, solo no se enseña aquí. «Editar» y «Eliminar» llevan a su tarjeta de «Mis parejas» (misma lógica y
 * misma confirmación). Se despliega desde arriba, justo bajo la cabecera del chat y con la misma animación que el menú
 * de la cuenta (icono de persona): a lo ancho en móvil y, desde 640 px, alineada bajo el botón (i). Si el contenido no
 * cabe, se desplaza por dentro sin mover el panel. Se cierra con Escape, tocando fuera o con su botón, y devuelve el
 * foco a quien lo abrió.
 */
export function InfoSheet({
  partnerId,
  name,
  age,
  identity,
  voice,
  appearance,
  portraitUrl,
  mode,
  onClose,
  onOpenPortrait,
  onDelete,
}: {
  partnerId: string;
  name: string;
  age?: number | null;
  identity?: string | null;
  voice?: string | null;
  appearance?: string | null;
  portraitUrl: string;
  mode: "local" | "supabase";
  onClose: () => void;
  onOpenPortrait: () => void;
  onDelete: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  // Posición bajo la cabecera (incluye el área segura superior) y, en pantallas anchas, bajo el botón (i).
  // Se calcula ya en el primer render (el panel solo existe en el navegador) para que esté visible desde el inicio y el
  // foco pueda ir a «Cerrar».
  const [pos, setPos] = useState(infoSheetPosition);
  useLayoutEffect(() => {
    const place = () => {
      const next = infoSheetPosition();
      setPos((p) => (p.top === next.top && p.right === next.right ? p : next));
    };
    place();
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
    };
  }, []);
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
        style={{
          top: pos.top + 8,
          right: pos.right ?? undefined,
          maxHeight: `calc(100dvh - ${pos.top + 16}px - env(safe-area-inset-bottom))`,
        }}
        className="fixed left-[max(0.5rem,env(safe-area-inset-left))] right-[max(0.5rem,env(safe-area-inset-right))] z-50 flex animate-rise flex-col rounded-[1.75rem] border border-line bg-paper shadow-lift sm:left-auto sm:w-[24rem]"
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
          <div className="flex items-center gap-4 pt-2">
            <button type="button" onClick={onOpenPortrait} aria-label={`Ampliar el retrato de ${name}`} className="shrink-0 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={portraitUrl} alt="" className="h-20 w-20 rounded-2xl object-cover" />
            </button>
            <div className="min-w-0">
              <p className="break-words font-display text-xl font-bold leading-tight">{name}</p>
              {age ? <p className="mt-0.5 text-sm text-ink-soft">{age} años</p> : null}
            </div>
          </div>
          {(identity || voice || appearance) && (
            <dl data-testid="partner-details" className="mt-4 divide-y divide-line/70 border-y border-line/70 text-sm">
              {identity && (
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="text-ink-soft">Identidad</dt>
                  <dd className="text-right font-semibold">{identity}</dd>
                </div>
              )}
              {voice && (
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="text-ink-soft">Voz</dt>
                  <dd className="text-right font-semibold">{voice}</dd>
                </div>
              )}
              {appearance && (
                <div className="py-2.5">
                  <dt className="text-ink-soft">Descripción física</dt>
                  <dd className="mt-1 whitespace-pre-line break-words leading-relaxed">{appearance}</dd>
                </div>
              )}
            </dl>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
            {mode === "supabase" ? (
              <>
                <Link href={`/parejas?editar=${encodeURIComponent(partnerId)}`} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-brand-deep underline-offset-2 hover:underline">
                  <Icon name="edit" className="h-4 w-4" /> Editar pareja
                </Link>
                <Link href={`/parejas?eliminar=${encodeURIComponent(partnerId)}`} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-brand-deep underline-offset-2 hover:underline">
                  <Icon name="trash" className="h-4 w-4" /> Eliminar pareja
                </Link>
              </>
            ) : (
              <button type="button" onClick={onDelete} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-brand-deep underline-offset-2 hover:underline">
                <Icon name="trash" className="h-4 w-4" /> Eliminar pareja
              </button>
            )}
          </div>
        </div>
      </section>
    </>,
    document.body,
  );
}
