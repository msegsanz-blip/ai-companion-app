/**
 * Llevar a la vista una sección recién abierta (p. ej. el formulario «Editar pareja»).
 *
 * - Desplaza el contenedor que de verdad tiene el scroll (el primer antepasado con overflow auto/scroll que puede
 *   desplazarse; si no hay, el documento), no siempre `window`.
 * - Respeta lo que tapa la parte de arriba: cabeceras fijas o pegajosas y el `scroll-margin-top` del elemento (ahí va el
 *   área segura del dispositivo, `env(safe-area-inset-top)`, y el margen visual).
 * - Solo se mueve si hace falta: si el encabezado y el primer campo ya se ven enteros, no hay salto.
 * - No toca el foco (no abre el teclado).
 */

type Align = "start" | "nearest";

function isRoot(el: Element) {
  return el === document.scrollingElement || el === document.documentElement || el === document.body;
}

/** Primer antepasado que se puede desplazar en vertical; si no hay ninguno, el documento. */
export function scrollContainer(el: Element): Element {
  for (let p = el.parentElement; p && !isRoot(p); p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if (/(auto|scroll|overlay)/.test(overflowY) && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return document.scrollingElement ?? document.documentElement;
}

/** Zona visible del contenedor en coordenadas de la ventana (con el teclado abierto, la del visualViewport). */
function viewportOf(container: Element) {
  const vv = window.visualViewport;
  const winTop = vv ? vv.offsetTop : 0;
  const winBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  if (isRoot(container)) return { top: winTop, bottom: winBottom };
  const r = container.getBoundingClientRect();
  return { top: Math.max(r.top, winTop), bottom: Math.min(r.bottom, winBottom) };
}

/** Alto que tapan arriba las cabeceras fijas o pegajosas que están dentro de la zona visible. */
function topObstruction(viewTop: number, target: Element) {
  let cover = viewTop;
  for (const el of document.querySelectorAll<HTMLElement>("header, [data-sticky], [role=banner]")) {
    if (el.contains(target)) continue;
    const { position, display, visibility } = getComputedStyle(el);
    if ((position !== "fixed" && position !== "sticky") || display === "none" || visibility === "hidden") continue;
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.top <= viewTop + 1 && r.bottom > cover) cover = r.bottom;
  }
  return cover;
}

/**
 * Hace visible `top` (encabezado) y, si cabe, `until` (primer campo). Con «start» coloca el encabezado al inicio de la
 * zona visible; con «nearest» desplaza lo mínimo. Devuelve los píxeles que se pidió desplazar (0 = ya estaba visible).
 */
export function revealSection(top: HTMLElement, until: HTMLElement = top, align: Align = "start"): number {
  const container = scrollContainer(top);
  const view = viewportOf(container);
  const margin = parseFloat(getComputedStyle(top).scrollMarginTop) || 0;
  const safeTop = topObstruction(view.top, top) + margin;
  const safeBottom = view.bottom - 12;
  const a = top.getBoundingClientRect();
  const b = until.getBoundingClientRect();
  if (a.top >= safeTop - 1 && b.bottom <= safeBottom + 1) return 0;

  let delta = a.top - safeTop;
  if (align === "nearest" && a.top >= safeTop) delta = Math.min(b.bottom - safeBottom, a.top - safeTop);
  if (Math.abs(delta) < 1) return 0;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const behavior: ScrollBehavior = reduce ? "auto" : "smooth";
  if (isRoot(container)) window.scrollBy({ top: delta, behavior });
  else container.scrollBy({ top: delta, behavior });
  return delta;
}

/**
 * Espera a que la sección esté pintada y su posición estable (dos fotogramas seguidos sin cambios de posición, con un
 * máximo de 10) y entonces la revela. Sin temporizadores: se sincroniza con los fotogramas del navegador.
 * Devuelve una función para cancelarlo (p. ej. si la sección se cierra antes).
 */
export function revealWhenStable(top: HTMLElement, until: HTMLElement = top, align: Align = "start"): () => void {
  let frame = 0;
  let last = Number.NaN;
  let tries = 0;
  const tick = () => {
    if (!top.isConnected) return;
    const y = top.getBoundingClientRect().top;
    if (y === last || ++tries >= 10) {
      revealSection(top, until, align);
      return;
    }
    last = y;
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}
