"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";

/**
 * DIAGNÓSTICO TEMPORAL del cursor en iPhone (Safari). Se retira cuando se valide la corrección en un iPhone real.
 *
 * Solo existe fuera de Production (NEXT_PUBLIC_CARET_DIAG, fijado en next.config a partir de VERCEL_ENV) y solo se
 * activa con `?diag=cursor` en la URL. Sin ese parámetro el chat se comporta exactamente igual que siempre.
 *
 * Ronda 2 (2026-12-28). Las cuatro variantes de la ronda 1 fallaron en el iPhone y en todos los intentos Safari
 * desplazó la página. Esta ronda registra los VALORES (no solo el nombre del evento), con su hora, para saber qué se
 * mueve justo antes de que el cursor se descoloque y quién lo mueve primero:
 *  - Safari: eventos `scroll` de la ventana y `resize`/`scroll` de visualViewport (scrollY, offsetTop, pageTop, alto).
 *  - La app: cambios de `top`/`height` del contenedor del chat (respuesta de la app al teclado).
 *  - El cuadro de texto: posición en pantalla y en la página; mensajes nuevos, botones del pie y `selectionchange`.
 * Al pulsar «Mal» se congela el registro y se calcula qué ha cambiado desde el último `selectionchange` (la última vez
 * que Safari colocó el cursor). Nunca registra ni envía el texto escrito.
 *
 * Variantes (pruebas para separar causas, no correcciones):
 *  - A: la app actual.
 *  - E: el chat NO sigue el desplazamiento de Safari (solo ajusta su alto al teclado). Si el cursor queda bien, el
 *       desencadenante es que la app mueve el chat cuando Safari desplaza la vista.
 *  - F: mientras se escribe, si Safari desplaza la página, se devuelve al principio (scrollTo(0, 0)). Si el cursor
 *       queda bien, el desencadenante es el propio desplazamiento de Safari.
 */
export type CaretVariant = "A" | "E" | "F";
const VARIANTS: CaretVariant[] = ["A", "E", "F"];
const STORE = "kascai-caret-diag3";

/** Leído por la página del chat: con la variante E, el contenedor no sigue el desplazamiento de Safari. */
export const caretDiagState: { variant: CaretVariant } = { variant: "A" };

type Episode = { v: CaretVariant; lines: string[]; delta?: string; verdict?: "bien" | "mal" };

export const caretDiagEnabled = () =>
  process.env.NEXT_PUBLIC_CARET_DIAG === "1" && typeof window !== "undefined" && new URLSearchParams(window.location.search).get("diag") === "cursor";

function loadSaved(): { variant: CaretVariant; done: Episode[] } {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE) ?? "null") as { variant?: CaretVariant; done?: Episode[] } | null;
    return { variant: saved?.variant && VARIANTS.includes(saved.variant) ? saved.variant : "A", done: Array.isArray(saved?.done) ? saved.done.slice(-9) : [] };
  } catch {
    return { variant: "A", done: [] };
  }
}

type Snap = { sy: number; vt: number; vp: number; vh: number; rt: number; rh: number; ty: number; mh: number };

export function CaretDiag({ textRef }: { textRef: RefObject<HTMLTextAreaElement | null> }) {
  // Solo se monta en el navegador (tras comprobar ?diag=cursor), así que puede leer sessionStorage al iniciar.
  const [variant, setVariant] = useState<CaretVariant>(() => loadSaved().variant);
  const [done, setDone] = useState<Episode[]>(() => loadSaved().done);
  const [live, setLive] = useState<Episode | null>(null);
  const [frozen, setFrozen] = useState<Episode | null>(null);
  const [top, setTop] = useState(0);
  const variantRef = useRef<CaretVariant>(variant);
  const episode = useRef<Episode | null>(null);
  const atSel = useRef<Snap | null>(null);
  const readRef = useRef<() => Snap>(() => ({ sy: 0, vt: 0, vp: 0, vh: 0, rt: 0, rh: 0, ty: 0, mh: 0 }));

  useEffect(() => {
    variantRef.current = variant;
    caretDiagState.variant = variant;
    sessionStorage.setItem(STORE, JSON.stringify({ variant, done }));
  }, [variant, done]);
  useEffect(
    () => () => {
      caretDiagState.variant = "A";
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
    const root = document.querySelector<HTMLElement>("[data-chat-root]");
    const foot = el.closest("footer");
    const vv = window.visualViewport;
    const read = (): Snap => {
      const r = el.getBoundingClientRect();
      const rr = root?.getBoundingClientRect();
      return {
        sy: Math.round(window.scrollY),
        vt: Math.round(vv?.offsetTop ?? 0),
        vp: Math.round(vv?.pageTop ?? 0),
        vh: Math.round(vv?.height ?? 0),
        rt: Math.round(rr?.top ?? 0),
        rh: Math.round(rr?.height ?? 0),
        ty: Math.round(r.top),
        mh: Math.round(main?.scrollHeight ?? 0),
      };
    };
    readRef.current = read;
    let t0 = performance.now();
    let raf = 0;
    let prev = read();
    const fmt = (s: Snap) => `sy${s.sy} vt${s.vt} vp${s.vp} vh${s.vh} | chat t${s.rt} h${s.rh} | cuadro y${s.ty}`;
    const add = (what: string) => {
      const ep = episode.current;
      if (!ep || document.activeElement !== el) return;
      ep.lines = [...ep.lines, `${Math.round(performance.now() - t0)} ${what}`].slice(-40);
      setLive({ ...ep });
    };
    const undoPageScroll = () => {
      // Variante F: deshacer el desplazamiento de Safari mientras se escribe.
      if (variantRef.current === "F" && document.activeElement === el && (window.scrollY !== 0 || (vv?.offsetTop ?? 0) !== 0)) {
        window.scrollTo(0, 0);
        add("F: página devuelta a 0");
      }
    };
    const onWinScroll = () => {
      add(`SAFARI window.scroll → ${fmt(read())}`);
      undoPageScroll();
    };
    const onVv = (e: Event) => {
      add(`SAFARI vv.${e.type} → ${fmt(read())}`);
      if (e.type === "scroll") undoPageScroll();
    };
    const onSel = () => {
      if (document.activeElement !== el) return;
      atSel.current = read();
      add(`selectionchange (${fmt(atSel.current)})`);
    };
    const tick = () => {
      if (document.activeElement !== el) return;
      const now = read();
      if (now.rt !== prev.rt || now.rh !== prev.rh) add(`APP chat t${prev.rt}→${now.rt} h${prev.rh}→${now.rh}`);
      if (now.ty !== prev.ty) add(`cuadro y${prev.ty}→${now.ty}`);
      if (now.mh !== prev.mh) add(`lista alto ${prev.mh}→${now.mh}`);
      prev = now;
      raf = requestAnimationFrame(tick);
    };
    const onFocus = () => {
      cancelAnimationFrame(raf);
      t0 = performance.now();
      prev = read();
      atSel.current = prev;
      episode.current = { v: variantRef.current, lines: [`0 foco (${fmt(prev)})`] };
      setFrozen(null);
      setLive({ ...episode.current });
      raf = requestAnimationFrame(tick);
    };
    const onBlur = () => cancelAnimationFrame(raf);
    const content = main?.firstElementChild;
    const moMsgs = new MutationObserver((ms) => {
      if (ms.some((m) => m.addedNodes.length || m.removedNodes.length)) add(`mensaje nuevo/cambia la lista (${fmt(read())})`);
    });
    if (content) moMsgs.observe(content, { childList: true });
    const moFoot = new MutationObserver((ms) => {
      if (ms.some((m) => m.attributeName === "disabled")) add("botones del pie");
    });
    if (foot) moFoot.observe(foot, { attributes: true, subtree: true, attributeFilter: ["disabled"] });
    window.addEventListener("scroll", onWinScroll, { passive: true });
    vv?.addEventListener("resize", onVv);
    vv?.addEventListener("scroll", onVv);
    document.addEventListener("selectionchange", onSel);
    el.addEventListener("focus", onFocus);
    el.addEventListener("blur", onBlur);
    return () => {
      cancelAnimationFrame(raf);
      moMsgs.disconnect();
      moFoot.disconnect();
      window.removeEventListener("scroll", onWinScroll);
      vv?.removeEventListener("resize", onVv);
      vv?.removeEventListener("scroll", onVv);
      document.removeEventListener("selectionchange", onSel);
      el.removeEventListener("focus", onFocus);
      el.removeEventListener("blur", onBlur);
    };
  }, [textRef]);

  const judge = (verdict: "bien" | "mal") => {
    const ep = episode.current;
    if (!ep) return;
    const now = readRef.current();
    const s = atSel.current ?? now;
    // Lo que ha cambiado desde la última vez que Safari colocó el cursor.
    const delta = `desde la última selección: página Δ${now.sy - s.sy} · vista Δ${now.vt - s.vt} (pageTop Δ${now.vp - s.vp}, alto Δ${now.vh - s.vh}) · chat Δ${now.rt - s.rt} · cuadro en pantalla Δ${now.ty - s.ty}`;
    const closed = { ...ep, verdict, delta };
    setDone((list) => [...list, { v: closed.v, lines: [], delta, verdict }].slice(-9));
    if (verdict === "mal") setFrozen(closed);
    // Se sigue midiendo (el foco no se pierde): un episodio nuevo desde ahora.
    episode.current = { v: variantRef.current, lines: [] };
    atSel.current = now;
    setLive({ ...episode.current });
  };
  // Cambiar de variante empieza un episodio nuevo (si el cuadro tiene el foco), para no mezclar valoraciones.
  const choose = (v: CaretVariant) => {
    variantRef.current = v;
    setVariant(v);
    setFrozen(null);
    if (episode.current) {
      episode.current = { v, lines: [] };
      setLive({ ...episode.current });
    }
  };
  const summary = VARIANTS.map((v) => {
    const t = done.filter((x) => x.v === v);
    return `${v} ${t.filter((x) => x.verdict === "mal").length}✗/${t.length}`;
  }).join(" · ");
  const keep = (e: ReactPointerEvent) => e.preventDefault(); // tocar el panel no quita el foco ni cierra el teclado
  const shown = frozen ?? live;

  const btn = "rounded-full border border-ink/20 px-2.5 py-1 text-[12px] font-semibold";
  return createPortal(
    <div data-caret-diag style={{ top }} className="fixed inset-x-1 z-[60] rounded-xl border border-ink/20 bg-paper/95 p-2 text-[10px] leading-tight text-ink shadow-lift">
      <div className="mb-1 flex flex-wrap items-center gap-1">
        <span className="font-semibold">Ronda 2</span>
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
      </p>
      {frozen?.delta && (
        <p data-caret-delta className="mt-0.5 font-mono font-semibold text-brand-deep">
          {frozen.v} MAL · {frozen.delta}
        </p>
      )}
      <div data-caret-events className="mt-0.5 max-h-[42vh] overflow-y-auto whitespace-pre-wrap break-all font-mono text-ink-soft">
        {shown?.lines.length ? (frozen ? shown.lines : shown.lines.slice(-10)).join("\n") : "Elige variante, toca el cuadro, envía un mensaje y espera la respuesta con el teclado abierto. Si el cursor sale, pulsa Mal."}
      </div>
    </div>,
    document.body,
  );
}
