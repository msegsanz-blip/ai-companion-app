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
// Ronda 5. Resultados en el iPhone: 2 ✗, 5 ✗, 6 ✗ (aria-disabled) y 3 ✓, 4 ✓. Lo común a 2 y 6 no es el atributo, sino
// que los botones cambian de aspecto con animación (adjuntar se atenúa; micrófono/enviar pierden color y sombra).
// Estas pruebas separan atributo, aspecto, animación y botón:
//  1  Nada                 control.
//  2  Botones              `disabled` como antes (control: debe fallar).
//  7  Atributo sin aspecto aria-disabled, pero congelando el aspecto (nada visible cambia).
//  8  Aspecto sin atributo el aspecto de bloqueado con estilos, sin tocar atributos (con su animación).
//  9  Aspecto sin animación igual que 8, sin animación.
//  10 Solo micrófono       aria-disabled solo en el botón redondo junto al cuadro (micrófono/enviar).
//  11 Solo adjuntar        aria-disabled solo en los demás botones del pie (adjuntar, foto, vídeo).
//  12 Mensaje+Lista        burbuja nueva y desplazamiento de la lista a la vez, sin tocar botones.
type Test = "1 Nada" | "2 Botones" | "7 Atributo sin aspecto" | "8 Aspecto sin atributo" | "9 Aspecto sin animación" | "10 Solo micrófono" | "11 Solo adjuntar" | "12 Mensaje+Lista";
const TESTS: Test[] = ["1 Nada", "2 Botones", "7 Atributo sin aspecto", "8 Aspecto sin atributo", "9 Aspecto sin animación", "10 Solo micrófono", "11 Solo adjuntar", "12 Mensaje+Lista"];
const STORE = "kascai-caret-diag5";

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

const isRound = (b: HTMLButtonElement) => b.classList.contains("bg-brand"); // micrófono / enviar
const VISUAL = ["opacity", "background-color", "color", "box-shadow", "transition"] as const;

/** Aplica un cambio 600 ms y lo deshace (como empezar y terminar una respuesta). */
function pulse(on: () => void, off: () => void, log: (s: string) => void, what: string) {
  on();
  log(`${what}: aplicado`);
  setTimeout(() => {
    off();
    log(`${what}: deshecho`);
  }, 600);
}

function runTest(test: Test, el: HTMLTextAreaElement, log: (s: string) => void) {
  const main = document.querySelector("main");
  const buttons = formButtons(el).filter((b) => b.getAttribute("aria-disabled") !== "true");
  const n = `${buttons.length} botones`;
  if (test === "1 Nada") return log("control: nada");
  if (test === "2 Botones")
    return pulse(() => buttons.forEach((b) => (b.disabled = true)), () => buttons.forEach((b) => (b.disabled = false)), log, `disabled (${n})`);
  if (test === "7 Atributo sin aspecto") {
    // Congela el aspecto actual con estilos en línea; el atributo cambia, pero nada visible.
    const freeze = () =>
      buttons.forEach((b) => {
        const cs = getComputedStyle(b);
        VISUAL.forEach((k) => b.style.setProperty(k, k === "transition" ? "none" : cs.getPropertyValue(k), "important"));
      });
    const thaw = () => buttons.forEach((b) => VISUAL.forEach((k) => b.style.removeProperty(k)));
    freeze();
    return pulse(
      () => buttons.forEach((b) => b.setAttribute("aria-disabled", "true")),
      () => {
        buttons.forEach((b) => b.removeAttribute("aria-disabled"));
        requestAnimationFrame(thaw);
      },
      log,
      `aria-disabled con aspecto congelado (${n})`,
    );
  }
  if (test === "8 Aspecto sin atributo" || test === "9 Aspecto sin animación") {
    // El aspecto de bloqueado (el mismo que dan las clases aria-disabled:*), sin ningún atributo.
    const still = test === "9 Aspecto sin animación";
    if (still) buttons.forEach((b) => b.style.setProperty("transition", "none", "important"));
    const look = () =>
      buttons.forEach((b) => {
        if (isRound(b)) {
          b.style.backgroundColor = disabledGray();
          b.style.color = inkSoft();
          b.style.boxShadow = "none";
        } else b.style.opacity = "0.4";
      });
    const unlook = () => buttons.forEach((b) => ["background-color", "color", "box-shadow", "opacity"].forEach((k) => b.style.removeProperty(k)));
    return pulse(look, () => {
      unlook();
      if (still) setTimeout(() => buttons.forEach((b) => b.style.removeProperty("transition")), 400);
    }, log, `aspecto de bloqueado ${still ? "sin" : "con"} animación (${n})`);
  }
  if (test === "10 Solo micrófono" || test === "11 Solo adjuntar") {
    const some = buttons.filter((b) => (test === "10 Solo micrófono" ? isRound(b) : !isRound(b)));
    return pulse(() => some.forEach((b) => b.setAttribute("aria-disabled", "true")), () => some.forEach((b) => b.removeAttribute("aria-disabled")), log, `aria-disabled en ${some.length} botón(es)`);
  }
  if (test === "12 Mensaje+Lista") {
    const list = main?.firstElementChild;
    const last = list?.lastElementChild;
    if (list && last && main) {
      const bubble = last.cloneNode(true) as HTMLElement;
      bubble.dataset.caretDiagBubble = "";
      bubble.style.opacity = "0.5";
      list.appendChild(bubble);
      main.scrollTop = Math.max(0, main.scrollTop - 300);
      requestAnimationFrame(() => main.scrollTo({ top: main.scrollHeight, behavior: "smooth" }));
      log("burbuja añadida y lista baja con animación");
    }
  }
}

// Colores reales del bloqueo (clases bg-ink/15 y text-ink-soft), leídos de un elemento fuera del pie.
let probe: { bg: string; fg: string } | null = null;
function readColors() {
  if (probe) return probe;
  const s = document.createElement("span");
  s.className = "bg-ink/15 text-ink-soft";
  s.style.cssText = "position:fixed;left:-99px;top:0;width:1px;height:1px";
  document.body.appendChild(s);
  const cs = getComputedStyle(s);
  probe = { bg: cs.backgroundColor, fg: cs.color };
  s.remove();
  return probe;
}
const disabledGray = () => readColors().bg;
const inkSoft = () => readColors().fg;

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
    readColors(); // se lee ahora, no durante la prueba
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
        <span className="font-semibold">Ronda 5</span>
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
