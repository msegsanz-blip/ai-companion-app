"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";

/**
 * DIAGNÓSTICO TEMPORAL del cursor en iPhone (Safari). Se retira cuando se valide la corrección en un iPhone real.
 *
 * Solo existe fuera de Production (NEXT_PUBLIC_CARET_DIAG, fijado en next.config a partir de VERCEL_ENV) y solo se
 * activa con `?diag=cursor` en la URL. Sin ese parámetro el chat se comporta exactamente igual que siempre.
 *
 * Mientras el cuadro de texto tiene el foco, registra cada cambio que podría descolocar el cursor: el cuadro se mueve
 * o cambia de alto, el área visible (teclado) cambia, la página se desplaza, llega un mensaje, la lista de mensajes se
 * desplaza o cambian los botones del pie; y si después hubo un `selectionchange` (lo que hace que Safari recoloque el
 * cursor). Nunca registra ni envía el texto escrito: solo posiciones, tiempos y la valoración del usuario.
 *
 * Variantes (solo con el diagnóstico activo):
 *  - A: la app actual, sin nada.
 *  - B: tras cualquiera de esos cambios, cuando todo se queda quieto, se vuelve a aplicar la misma selección.
 *  - C: igual que B, pero cambiando el color del cursor un fotograma y restaurándolo.
 *  - D: la lista de mensajes baja sin animación mientras se escribe; nada más.
 */
export type CaretVariant = "A" | "B" | "C" | "D";
const VARIANTS: CaretVariant[] = ["A", "B", "C", "D"];
const STORE = "kascai-caret-diag2";

/** Leído por useChatScroll: con la variante D, desplazamiento instantáneo mientras el cuadro tiene el foco. */
export const caretDiagState = { instantScroll: false };

type Episode = { v: CaretVariant; events: string[]; refreshed: number; verdict?: "bien" | "mal" };

export const caretDiagEnabled = () =>
  process.env.NEXT_PUBLIC_CARET_DIAG === "1" && typeof window !== "undefined" && new URLSearchParams(window.location.search).get("diag") === "cursor";

/** Vuelve a pedir a Safari que coloque el cursor, sin cambiar lo escrito ni la selección. */
function refreshCaret(el: HTMLTextAreaElement, v: CaretVariant) {
  if (v === "B") {
    const { selectionStart: s, selectionEnd: e, selectionDirection: d } = el;
    el.setSelectionRange(s, e, d ?? undefined);
  }
  if (v === "C") {
    el.style.caretColor = "transparent";
    requestAnimationFrame(() => {
      el.style.caretColor = "";
    });
  }
}

function loadSaved(): { variant: CaretVariant; done: Episode[] } {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE) ?? "null") as { variant?: CaretVariant; done?: Episode[] } | null;
    return { variant: saved?.variant && VARIANTS.includes(saved.variant) ? saved.variant : "A", done: Array.isArray(saved?.done) ? saved.done.slice(-12) : [] };
  } catch {
    return { variant: "A", done: [] };
  }
}

export function CaretDiag({ textRef }: { textRef: RefObject<HTMLTextAreaElement | null> }) {
  // Solo se monta en el navegador (tras comprobar ?diag=cursor), así que puede leer sessionStorage al iniciar.
  const [variant, setVariant] = useState<CaretVariant>(() => loadSaved().variant);
  const [done, setDone] = useState<Episode[]>(() => loadSaved().done);
  const [live, setLive] = useState<Episode | null>(null);
  const [top, setTop] = useState(0);
  const variantRef = useRef<CaretVariant>(variant);
  const episode = useRef<Episode | null>(null);

  useEffect(() => {
    variantRef.current = variant;
    caretDiagState.instantScroll = variant === "D";
    sessionStorage.setItem(STORE, JSON.stringify({ variant, done }));
  }, [variant, done]);
  useEffect(
    () => () => {
      caretDiagState.instantScroll = false;
    },
    [],
  );

  // El panel sigue al área visible (con el teclado abierto, Safari puede desplazar la página).
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const place = () => setTop(Math.max(0, Math.round(vv.offsetTop)));
    vv.addEventListener("resize", place);
    vv.addEventListener("scroll", place);
    return () => {
      vv.removeEventListener("resize", place);
      vv.removeEventListener("scroll", place);
    };
  }, []);

  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const main = document.querySelector("main");
    const foot = el.closest("footer");
    const vv = window.visualViewport;
    let raf = 0;
    let t0 = 0;
    let pendingRefresh = false;
    let still = 0;
    let lastEvent = 0;
    let lastSel = 0;
    let listMoving = false;
    const read = () => {
      const r = el.getBoundingClientRect();
      return { y: Math.round(r.top), h: Math.round(r.height), vvTop: Math.round(vv?.offsetTop ?? 0), vvH: Math.round(vv?.height ?? 0), scrollY: Math.round(window.scrollY), mainScroll: Math.round(main?.scrollTop ?? 0) };
    };
    let prev = read();
    const push = (what: string) => {
      const ep = episode.current;
      if (!ep) return;
      ep.events = [...ep.events, `${Math.round(performance.now() - t0)}ms ${what}`].slice(-14);
      lastEvent = performance.now();
      pendingRefresh = true;
      still = 0;
      setLive({ ...ep });
    };
    const onSel = () => {
      if (document.activeElement !== el || !episode.current) return;
      // Solo se anota el primer selectionchange después de un cambio: es el que recoloca el cursor en Safari.
      if (lastEvent && lastSel < lastEvent) {
        const ep = episode.current;
        ep.events = [...ep.events, `${Math.round(performance.now() - t0)}ms selectionchange`].slice(-14);
        setLive({ ...ep });
      }
      lastSel = performance.now();
    };
    const tick = () => {
      if (document.activeElement !== el) return;
      const now = read();
      if (now.y !== prev.y || now.h !== prev.h) push(`cuadro ${now.y - prev.y >= 0 ? "+" : ""}${now.y - prev.y}px alto ${now.h}`);
      if (now.vvTop !== prev.vvTop || now.vvH !== prev.vvH) push(`vista top ${now.vvTop} alto ${now.vvH}`);
      if (now.scrollY !== prev.scrollY) push(`página scrollY ${now.scrollY}`);
      if (now.mainScroll !== prev.mainScroll) {
        if (!listMoving) push("lista se desplaza");
        listMoving = true;
        still = 0;
      } else listMoving = false;
      prev = now;
      if (pendingRefresh && ++still >= 3) {
        pendingRefresh = false;
        const ep = episode.current;
        if (ep && (ep.v === "B" || ep.v === "C")) {
          refreshCaret(el, ep.v);
          ep.refreshed += 1;
          setLive({ ...ep });
        }
      }
      raf = requestAnimationFrame(tick);
    };
    const onFocus = () => {
      cancelAnimationFrame(raf);
      t0 = performance.now();
      lastEvent = 0;
      lastSel = 0;
      episode.current = { v: variantRef.current, events: [], refreshed: 0 };
      prev = read();
      setLive({ ...episode.current });
      raf = requestAnimationFrame(tick);
    };
    const onBlur = () => cancelAnimationFrame(raf);
    // Mensajes nuevos y cambios de los botones del pie mientras se escribe.
    const content = main?.firstElementChild;
    const moMsgs = new MutationObserver((ms) => {
      if (document.activeElement === el && ms.some((m) => m.addedNodes.length || m.removedNodes.length)) push("mensaje nuevo/cambia la lista");
    });
    if (content) moMsgs.observe(content, { childList: true });
    const moFoot = new MutationObserver((ms) => {
      if (document.activeElement === el && ms.some((m) => m.attributeName === "disabled")) push("botones del pie");
    });
    if (foot) moFoot.observe(foot, { attributes: true, subtree: true, attributeFilter: ["disabled"] });
    document.addEventListener("selectionchange", onSel);
    el.addEventListener("focus", onFocus);
    el.addEventListener("blur", onBlur);
    return () => {
      cancelAnimationFrame(raf);
      moMsgs.disconnect();
      moFoot.disconnect();
      document.removeEventListener("selectionchange", onSel);
      el.removeEventListener("focus", onFocus);
      el.removeEventListener("blur", onBlur);
    };
  }, [textRef]);

  const judge = (verdict: "bien" | "mal") => {
    const ep = episode.current;
    if (!ep) return;
    setDone((list) => [...list, { ...ep, verdict }].slice(-12));
    // Se sigue midiendo (el foco no se pierde): un episodio nuevo desde ahora.
    episode.current = { v: variantRef.current, events: [], refreshed: 0 };
    setLive({ ...episode.current });
  };
  // Cambiar de variante empieza un episodio nuevo (si el cuadro tiene el foco), para no mezclar valoraciones.
  const choose = (v: CaretVariant) => {
    variantRef.current = v;
    setVariant(v);
    if (episode.current) {
      episode.current = { v, events: [], refreshed: 0 };
      setLive({ ...episode.current });
    }
  };
  const summary = VARIANTS.map((v) => {
    const t = done.filter((x) => x.v === v);
    return `${v} ${t.filter((x) => x.verdict === "mal").length}✗/${t.length}`;
  }).join(" · ");
  const keep = (e: ReactPointerEvent) => e.preventDefault(); // tocar el panel no quita el foco ni cierra el teclado

  const btn = "rounded-full border border-ink/20 px-2.5 py-1 text-[12px] font-semibold";
  return createPortal(
    <div data-caret-diag style={{ top }} className="fixed inset-x-1 z-[60] rounded-xl border border-ink/20 bg-paper/95 p-2 text-[10.5px] leading-tight text-ink shadow-lift">
      <div className="mb-1 flex flex-wrap items-center gap-1">
        <span className="font-semibold">Variante</span>
        {VARIANTS.map((v) => (
          <button key={v} type="button" onPointerDown={keep} onClick={() => choose(v)} className={`${btn} ${v === variant ? "bg-brand text-paper" : ""}`}>
            {v}
          </button>
        ))}
        <button type="button" onPointerDown={keep} onClick={() => judge("bien")} disabled={!live} className={`${btn} ml-auto disabled:opacity-40`}>
          Bien
        </button>
        <button type="button" onPointerDown={keep} onClick={() => judge("mal")} disabled={!live} className={`${btn} disabled:opacity-40`}>
          Mal
        </button>
      </div>
      <p data-caret-summary className="font-mono">
        {summary}
        {live ? ` · ahora ${live.v}, recolocado ${live.refreshed}` : ""}
      </p>
      <p data-caret-events className="mt-0.5 max-h-28 overflow-hidden whitespace-pre-line font-mono text-ink-soft">
        {live?.events.length ? live.events.slice(-8).join("\n") : "Toca el cuadro, envía un mensaje y espera la respuesta con el teclado abierto."}
      </p>
      {done.length > 0 && (
        <p className="mt-0.5 font-mono">
          {done
            .slice(-4)
            .map((d) => `${d.v}${d.verdict === "mal" ? "✗" : "✓"}[${d.events.map((e) => e.replace(/^\d+ms /, "").split(" ")[0]).join(",")}]`)
            .join(" ")}
        </p>
      )}
    </div>,
    document.body,
  );
}
