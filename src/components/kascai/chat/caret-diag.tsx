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
// Rondas 5 y 6 (iPhone): fallaba cambiar el aspecto del botón redondo junto al cuadro (8, 9, 10 ✗; 1, 2, 7, 11, 12 ✓).
// La ronda 6 evitó ese cambio al llegar la respuesta y siguió fallando, ahora también al ENVIAR (cursor por debajo).
// Registro del simulador al enviar: en el mismo instante el cuadro se vacía (vuelve el placeholder), el botón «Enviar»
// se convierte en el del micrófono (es el MISMO elemento: cambian su icono, etiqueta y tipo), se bloquean los botones,
// cambia la cabecera y entran dos burbujas. Las pruebas aisladas no reproducían esa suma.
// Ronda 7: el fallo no depende de un solo estilo, así que se prueba si Safari recoloca el cursor cuando se le obliga a
// redibujarlo tras cada cambio del chat (modos), con mensajes reales y con dos pruebas del momento de enviar:
//  Modo Normal     el chat tal cual.
//  Modo Selección  tras cada cambio del chat con el cuadro enfocado, se vuelve a fijar la misma selección.
//  Modo Color      tras cada cambio, el cursor se hace transparente un instante y vuelve a su color.
//  1  Nada         control.
//  16 Vaciar       como al enviar, sin enviar: el cuadro se vacía 3 s después de tu última tecla (cambia el botón).
//  17 Icono        se oculta 0,6 s solo el icono del botón redondo.
type Test = "1 Nada" | "16 Vaciar" | "17 Icono";
const TESTS: Test[] = ["1 Nada", "16 Vaciar", "17 Icono"];
type Mode = "Normal" | "Selección" | "Color";
const MODES: Mode[] = ["Normal", "Selección", "Color"];
// Ronda 8 (validación de la corrección estructural del pie): claves nuevas para empezar en modo Normal y sin resultados.
const STORE = "kascai-caret-diag8";
const MODE_STORE = "kascai-caret-mode8";

type Result = { test: Test | "real"; mode: Mode; verdict: "bien" | "mal" };

export const caretDiagEnabled = () =>
  process.env.NEXT_PUBLIC_CARET_DIAG === "1" && typeof window !== "undefined" && new URLSearchParams(window.location.search).get("diag") === "cursor";

function loadSaved(): Result[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE) ?? "null") as Result[] | null;
    return Array.isArray(saved) ? saved.slice(-40) : [];
  } catch {
    return [];
  }
}
function loadMode(): Mode {
  const m = sessionStorage.getItem(MODE_STORE) as Mode | null;
  return m && MODES.includes(m) ? m : "Normal";
}

const roundButton = (el: HTMLTextAreaElement) => el.closest("form")?.querySelector<HTMLButtonElement>("button.bg-brand") ?? null;

function runTest(test: Test, el: HTMLTextAreaElement, log: (s: string) => void) {
  if (test === "1 Nada") return log("control: nada");
  if (test === "16 Vaciar") {
    // Igual que tras enviar: el estado del cuadro pasa a "" por React (onChange), sin enviar nada.
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(el, "");
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return log("cuadro vaciado (como al enviar)");
  }
  const svg = roundButton(el)?.querySelector("svg");
  if (!svg) return log("no hay botón redondo");
  svg.style.opacity = "0";
  log("icono del botón redondo oculto");
  setTimeout(() => {
    svg.style.removeProperty("opacity");
    log("icono visible otra vez");
  }, 600);
}

export function CaretDiag({ textRef }: { textRef: RefObject<HTMLTextAreaElement | null> }) {
  // Solo se monta en el navegador (tras comprobar ?diag=cursor), así que puede leer sessionStorage al iniciar.
  const [results, setResults] = useState<Result[]>(loadSaved);
  const [mode, setMode] = useState<Mode>(loadMode);
  const modeRef = useRef<Mode>(mode);
  const [lines, setLines] = useState<string[]>([]);
  const [last, setLast] = useState<Test | "real">("real");
  // Prueba elegida que se ejecutará sola 3 s después de tocar el cuadro (16: 3 s después de la última tecla).
  const [armed, setArmed] = useState<Test | null>(null);
  const armedRef = useRef<Test | null>(null);
  const [top, setTop] = useState(0);
  const t0 = useRef(0);

  useEffect(() => {
    sessionStorage.setItem(STORE, JSON.stringify(results));
  }, [results]);
  useEffect(() => {
    modeRef.current = mode;
    sessionStorage.setItem(MODE_STORE, mode);
  }, [mode]);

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

  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const root = el.closest("[data-chat-root]") ?? el.closest("footer")?.parentElement;
    const content = document.querySelector("main")?.firstElementChild;
    const add = (s: string) => setLines((l) => [...l, `${Math.round(performance.now() - t0.current)} ${s}`].slice(-12));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (test: Test) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        armedRef.current = null;
        setArmed(null);
        if (document.activeElement !== el) return add(`${test}: no se ejecuta (el cuadro perdió el foco)`);
        setLast(test);
        runTest(test, el, add);
      }, 3000);
    };
    // La prueba elegida arranca al tocar el cuadro (al recibir el foco o, si ya lo tenía, al tocarlo de nuevo).
    const onFocus = (e: Event) => {
      t0.current = performance.now();
      setLines([e.type === "focus" ? "0 foco" : "0 toque en el cuadro (ya tenía el foco)"]);
      if (armedRef.current) schedule(armedRef.current);
    };
    // 16 Vaciar: cuenta 3 s desde la última tecla.
    const onInput = (e: Event) => {
      if (e.isTrusted && armedRef.current === "16 Vaciar") schedule("16 Vaciar");
    };
    const onBlur = () => add("el cuadro pierde el foco (blur)");

    // Modos Selección / Color: tras cada cambio del chat con el cuadro enfocado, se obliga a Safari a redibujar el cursor.
    let frame = 0;
    let own = false;
    let count = 0;
    const resync = () => {
      const m = modeRef.current;
      if (m === "Normal" || document.activeElement !== el || frame) return;
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (document.activeElement !== el) return;
          count++;
          if (m === "Selección") {
            const { selectionStart: a, selectionEnd: b, selectionDirection: d } = el;
            el.setSelectionRange(a, b, d ?? "none");
          } else {
            own = true;
            el.style.caretColor = "transparent";
            requestAnimationFrame(() => {
              el.style.removeProperty("caret-color");
              requestAnimationFrame(() => (own = false));
            });
          }
          if (count % 5 === 1) add(`modo ${m}: cursor redibujado (${count})`);
        });
      });
    };
    const moRoot = new MutationObserver((ms) => {
      if (own && ms.every((m) => m.target === el && m.attributeName === "style")) return;
      resync();
    });
    if (root) moRoot.observe(root, { attributes: true, childList: true, characterData: true, subtree: true });
    const moMsgs = new MutationObserver((ms) => {
      if (ms.some((m) => [...m.addedNodes].some((n) => n instanceof HTMLElement && n.dataset.caretDiagBubble === undefined))) {
        add("mensaje (enviado o recibido)");
        setLast("real");
      }
    });
    if (content) moMsgs.observe(content, { childList: true });
    el.addEventListener("focus", onFocus);
    el.addEventListener("click", onFocus);
    el.addEventListener("input", onInput);
    el.addEventListener("blur", onBlur);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      moRoot.disconnect();
      moMsgs.disconnect();
      el.removeEventListener("focus", onFocus);
      el.removeEventListener("click", onFocus);
      el.removeEventListener("input", onInput);
      el.removeEventListener("blur", onBlur);
    };
  }, [textRef]);

  const keep = (e: ReactPointerEvent) => e.preventDefault(); // tocar el panel no quita el foco ni cierra el teclado
  const arm = (test: Test) => {
    armedRef.current = test;
    setArmed(test);
  };
  const tapped = (what: string) => {
    const el = textRef.current;
    requestAnimationFrame(() => log(`toque en «${what}»: foco tras el toque ${document.activeElement === el ? "sí" : "no"}`));
  };
  const judge = (verdict: "bien" | "mal") => setResults((r) => [...r, { test: last, mode, verdict }].slice(-40));
  const clean = () => {
    setResults([]);
    setLines([]);
  };
  const summary = MODES.map((m) => {
    const parts = [...TESTS, "real" as const]
      .map((t) => {
        const r = results.filter((x) => x.test === t && x.mode === m);
        return r.length ? `${t === "real" ? "real" : t.split(" ")[0]}:${r.filter((x) => x.verdict === "mal").length}✗/${r.length}` : null;
      })
      .filter(Boolean);
    return parts.length ? `${m}: ${parts.join(" ")}` : null;
  })
    .filter(Boolean)
    .join(" · ");

  const btn = "rounded-full border border-ink/20 px-2 py-1 text-[11.5px] font-semibold";
  return createPortal(
    <div data-caret-diag style={{ top }} className="fixed inset-x-1 z-[60] rounded-xl border border-ink/20 bg-paper/95 p-2 text-[10px] leading-tight text-ink shadow-lift">
      <div className="mb-1 flex flex-wrap items-center gap-1">
        <span className="font-semibold">Ronda 8 · Modo</span>
        {MODES.map((m) => (
          <button key={m} type="button" data-caret-mode={m} onPointerDown={keep} onClick={() => (tapped(m), setMode(m))} className={`${btn} ${m === mode ? "bg-ink text-paper" : ""}`}>
            {m}
          </button>
        ))}
      </div>
      <div className="mb-1 flex flex-wrap items-center gap-1">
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
        {lines.length ? lines.slice(-6).join("\n") : "Elige el modo. Para mensajes reales, envía y mira el cursor al enviar y al llegar la respuesta. Para una prueba: elígela con el teclado cerrado, toca el cuadro y no toques nada más (16: escribe algo y espera)."}
      </p>
    </div>,
    document.body,
  );
}
