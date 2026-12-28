"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";

/**
 * DIAGNÓSTICO TEMPORAL del cursor en iPhone (Safari). Se retira cuando se valide la corrección en un iPhone real.
 *
 * Solo existe fuera de Production (NEXT_PUBLIC_CARET_DIAG, fijado en next.config a partir de VERCEL_ENV) y solo se
 * activa con `?diag=cursor` en la URL. Sin ese parámetro el chat se comporta exactamente igual que siempre.
 *
 * Ronda 3 (2026-12-28). La ronda 2 demostró en el iPhone que, al llegar el mensaje, NO cambia ninguna posición (página,
 * vista, chat y cuadro: Δ0) y que el fallo sigue aunque Safari no desplace la página (F). Lo único que pasa entonces
 * es: entra un mensaje en la lista, se reactivan los botones del pie (atributo `disabled`) y la lista baja.
 * Esta ronda reproduce cada cambio POR SEPARADO, sin enviar mensajes ni gastar nada, con el teclado abierto y sin
 * quitar el foco al cuadro, para ver cuál descoloca el cursor:
 *  1 Nada        control (pulsar el panel no debe mover el cursor).
 *  2 Botones     desactiva y reactiva los botones del pie, como al empezar y terminar una respuesta.
 *  3 Mensaje     añade una burbuja de prueba al final de la lista (solo en pantalla; se quita con «Limpiar»).
 *  4 Lista       sube la lista 300 px y la vuelve a bajar con animación, como al llegar un mensaje.
 *  5 Todo        2 + 3 + 4 a la vez (debe reproducir el fallo real).
 * Procedimiento (corregido tras la primera prueba en el iPhone): tocar el panel con el cuadro enfocado hace que Safari
 * deje de mostrar el cursor, así que la prueba se ELIGE ANTES de tocar el cuadro y se ejecuta sola 3 s después del
 * foco, sin tocar nada más. Cada toque en el panel anota si el cuadro conserva el foco («foco tras el toque: sí/no»).
 * Sigue registrando lo que ocurre con mensajes reales. Nunca registra ni envía el texto escrito.
 */
// 6 = lo mismo que 5, pero bloqueando los botones como lo hace ahora el chat (aria-disabled, sin tocar `disabled`).
type Test = "1 Nada" | "2 Botones" | "3 Mensaje" | "4 Lista" | "5 Todo" | "6 Corregido";
const TESTS: Test[] = ["1 Nada", "2 Botones", "3 Mensaje", "4 Lista", "5 Todo", "6 Corregido"];
const STORE = "kascai-caret-diag4";

type Result = { test: Test | "real"; verdict: "bien" | "mal" };

export const caretDiagEnabled = () =>
  process.env.NEXT_PUBLIC_CARET_DIAG === "1" && typeof window !== "undefined" && new URLSearchParams(window.location.search).get("diag") === "cursor";

function loadSaved(): Result[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE) ?? "null") as Result[] | null;
    return Array.isArray(saved) ? saved.slice(-30) : [];
  } catch {
    return [];
  }
}

const formButtons = (el: HTMLTextAreaElement) => [...(el.closest("footer")?.querySelectorAll<HTMLButtonElement>("button") ?? [])].filter((b) => !b.disabled);

function runTest(test: Test, el: HTMLTextAreaElement, log: (s: string) => void) {
  const main = document.querySelector("main");
  if (test === "2 Botones" || test === "5 Todo") {
    // Como al enviar: los botones del pie se desactivan y, al llegar la respuesta, se reactivan.
    const buttons = formButtons(el);
    buttons.forEach((b) => (b.disabled = true));
    log(`botones desactivados (${buttons.length})`);
    setTimeout(() => {
      buttons.forEach((b) => (b.disabled = false));
      log("botones reactivados");
    }, 600);
  }
  if (test === "6 Corregido") {
    // Como hace ahora el chat al enviar y al llegar la respuesta: aria-disabled, sin tocar el atributo `disabled`.
    const buttons = formButtons(el).filter((b) => b.getAttribute("aria-disabled") !== "true");
    buttons.forEach((b) => b.setAttribute("aria-disabled", "true"));
    log(`botones bloqueados con aria-disabled (${buttons.length})`);
    setTimeout(() => {
      buttons.forEach((b) => b.removeAttribute("aria-disabled"));
      log("botones desbloqueados (aria-disabled)");
    }, 600);
  }
  if (test === "3 Mensaje" || test === "5 Todo" || test === "6 Corregido") {
    const list = main?.firstElementChild;
    const last = list?.lastElementChild;
    if (list && last) {
      // Burbuja de prueba: copia visual del último mensaje, marcada para poder quitarla.
      const bubble = last.cloneNode(true) as HTMLElement;
      bubble.dataset.caretDiagBubble = "";
      bubble.style.opacity = "0.5";
      list.appendChild(bubble);
      log(`burbuja añadida (alto ${Math.round(bubble.getBoundingClientRect().height)})`);
    }
  }
  if (test === "4 Lista" || test === "5 Todo" || test === "6 Corregido") {
    if (main) {
      main.scrollTop = Math.max(0, main.scrollTop - 300);
      requestAnimationFrame(() => main.scrollTo({ top: main.scrollHeight, behavior: "smooth" }));
      log("lista: sube 300 px y baja con animación");
    }
  }
  if (test === "1 Nada") log("control: nada");
}

export function CaretDiag({ textRef }: { textRef: RefObject<HTMLTextAreaElement | null> }) {
  // Solo se monta en el navegador (tras comprobar ?diag=cursor), así que puede leer sessionStorage al iniciar.
  const [results, setResults] = useState<Result[]>(loadSaved);
  const [lines, setLines] = useState<string[]>([]);
  const [last, setLast] = useState<Test | "real">("real");
  // Prueba elegida que se ejecutará sola 3 s después de tocar el cuadro.
  const [armed, setArmed] = useState<Test | null>(null);
  const armedRef = useRef<Test | null>(null);
  const [top, setTop] = useState(0);
  const t0 = useRef(0);

  useEffect(() => {
    sessionStorage.setItem(STORE, JSON.stringify(results));
  }, [results]);

  const log = (s: string) => setLines((l) => [...l, `${Math.round(performance.now() - t0.current)} ${s}`].slice(-12));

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

  // Mensajes reales: se anota cuándo llegan y cuándo cambian los botones (sin el texto).
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const content = document.querySelector("main")?.firstElementChild;
    const foot = el.closest("footer");
    const add = (s: string) => {
      setLines((l) => [...l, `${Math.round(performance.now() - t0.current)} ${s}`].slice(-12));
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    // La prueba elegida arranca al tocar el cuadro: al recibir el foco o, si ya lo tenía, al tocarlo de nuevo.
    const onFocus = (e: Event) => {
      t0.current = performance.now();
      setLines([e.type === "focus" ? "0 foco" : "0 toque en el cuadro (ya tenía el foco)"]);
      const test = armedRef.current;
      if (!test) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        armedRef.current = null;
        setArmed(null);
        if (document.activeElement !== el) return add(`${test}: no se ejecuta (el cuadro perdió el foco)`);
        setLast(test);
        runTest(test, el, add);
      }, 3000);
    };
    const onBlur = () => add("el cuadro pierde el foco (blur)");
    const moMsgs = new MutationObserver((ms) => {
      if (ms.some((m) => [...m.addedNodes].some((n) => n instanceof HTMLElement && n.dataset.caretDiagBubble === undefined))) {
        add("mensaje real");
        setLast("real");
      }
    });
    if (content) moMsgs.observe(content, { childList: true });
    const moFoot = new MutationObserver((ms) => {
      if (ms.some((m) => m.attributeName === "disabled")) add("botones del pie: cambia `disabled`");
      else if (ms.some((m) => m.attributeName === "aria-disabled")) add("botones del pie: cambia aria-disabled");
    });
    if (foot) moFoot.observe(foot, { attributes: true, subtree: true, attributeFilter: ["disabled", "aria-disabled"] });
    el.addEventListener("focus", onFocus);
    el.addEventListener("click", onFocus);
    el.addEventListener("blur", onBlur);
    return () => {
      clearTimeout(timer);
      el.removeEventListener("blur", onBlur);
      el.removeEventListener("click", onFocus);
      moMsgs.disconnect();
      moFoot.disconnect();
      el.removeEventListener("focus", onFocus);
    };
  }, [textRef]);

  const keep = (e: ReactPointerEvent) => e.preventDefault(); // tocar el panel no quita el foco ni cierra el teclado
  // Elegir prueba: se ejecutará sola 3 s después de tocar el cuadro (sin tocar nada más mientras se observa).
  const arm = (test: Test) => {
    armedRef.current = test;
    setArmed(test);
  };
  // Cada toque en el panel anota si el cuadro conserva el foco (responde: ¿tocar el panel quita el foco?).
  const tapped = (what: string) => {
    const el = textRef.current;
    requestAnimationFrame(() => log(`toque en «${what}»: foco tras el toque ${document.activeElement === el ? "sí" : "no"}`));
  };
  const judge = (verdict: "bien" | "mal") => setResults((r) => [...r, { test: last, verdict }].slice(-30));
  const clean = () => {
    document.querySelectorAll("[data-caret-diag-bubble]").forEach((n) => n.remove());
    setResults([]);
    setLines([]);
  };
  const summary = [...TESTS, "real" as const]
    .map((t) => {
      const r = results.filter((x) => x.test === t);
      return r.length ? `${t.split(" ")[0]}:${r.filter((x) => x.verdict === "mal").length}✗/${r.length}` : null;
    })
    .filter(Boolean)
    .join(" · ");

  const btn = "rounded-full border border-ink/20 px-2 py-1 text-[11.5px] font-semibold";
  return createPortal(
    <div data-caret-diag style={{ top }} className="fixed inset-x-1 z-[60] rounded-xl border border-ink/20 bg-paper/95 p-2 text-[10px] leading-tight text-ink shadow-lift">
      <div className="mb-1 flex flex-wrap items-center gap-1">
        <span className="font-semibold">Ronda 4</span>
        {TESTS.map((t) => (
          <button key={t} type="button" onPointerDown={keep} onClick={() => (tapped(t), arm(t))} className={`${btn} ${t === armed ? "bg-brand text-paper" : ""}`}>
            {t}
          </button>
        ))}
      </div>
      <div className="mb-1 flex items-center gap-1">
        <span className="font-mono">{armed ? `Elegida: ${armed}` : `Última: ${last}`}</span>
        <button type="button" onPointerDown={keep} onClick={() => (tapped("Bien"), judge("bien"))} className={`${btn} ml-auto`}>
          Bien
        </button>
        <button type="button" onPointerDown={keep} onClick={() => (tapped("Mal"), judge("mal"))} className={btn}>
          Mal
        </button>
        <button type="button" onPointerDown={keep} onClick={clean} className={btn}>
          Limpiar
        </button>
      </div>
      <p data-caret-summary className="font-mono font-semibold text-brand-deep">
        {summary || "Sin resultados todavía."}
      </p>
      <p data-caret-events className="mt-0.5 whitespace-pre-line font-mono text-ink-soft">
        {lines.length ? lines.slice(-6).join("\n") : "Con el teclado cerrado, elige una prueba. Toca el cuadro y no toques nada más: a los 3 s se ejecuta sola. Mira el cursor y luego marca Bien o Mal."}
      </p>
    </div>,
    document.body,
  );
}
