/**
 * Lógica pura de la interfaz del chat (fase 3 UX), sin React ni navegador, para poder probarla aislada.
 */

/** Avisos del pie del chat, de mayor a menor prioridad. */
export type ChatNoticeKind = "error" | "paywall" | "voice" | "trial";
const PRIORITY: ChatNoticeKind[] = ["error", "paywall", "voice", "trial"];

/**
 * Un solo aviso visible: el de mayor prioridad (error > pago > oferta de voz > contador de prueba). Los demás esperan
 * a que se cierre el visible; `more` cuenta los que quedan (el contador de prueba no se cuenta: es informativo).
 * Con la prueba terminada, el panel de fin de prueba sustituye al pago, la oferta de voz y el contador.
 */
export function noticeQueue(s: { error: boolean; paywall: boolean; voice: boolean; trial: boolean; trialEnded: boolean }) {
  const on: Record<ChatNoticeKind, boolean> = {
    error: s.error,
    paywall: s.paywall && !s.trialEnded,
    voice: s.voice && !s.trialEnded,
    trial: s.trial && !s.trialEnded,
  };
  const queue = PRIORITY.filter((k) => on[k]);
  const top = queue[0] ?? null;
  const more = queue.filter((k) => k !== top && k !== "trial").length;
  return { top, more, moreText: more ? `${more} aviso${more > 1 ? "s" : ""} más` : null };
}

/**
 * Área visible cuando el teclado del móvil la reduce sin redimensionar la página (Safari en iPhone). Devuelve null si
 * no hace falta ajustar nada: sin visualViewport, con zoom (el usuario amplía con los dedos) o cuando el área visible
 * coincide con la ventana (Chrome Android con `interactive-widget=resizes-content` ya redimensiona).
 */
export function keyboardViewport(v: { height: number; offsetTop: number; scale: number } | null | undefined, innerHeight: number) {
  if (!v || Math.abs(v.scale - 1) > 0.01) return null;
  if (v.height >= innerHeight - 1) return null;
  return { height: Math.round(v.height), top: Math.max(0, Math.round(v.offsetTop)) };
}

/** ¿La vista del chat está (casi) al final? Se sigue el último mensaje solo en ese caso. */
export const nearBottom = (el: { scrollHeight: number; scrollTop: number; clientHeight: number }, margin = 120) =>
  el.scrollHeight - el.scrollTop - el.clientHeight < margin;

/** Altura máxima del cuadro de texto: unas 4 líneas en pantallas bajas (teclado abierto, horizontal) y 5–6 en el resto. */
export const composerMaxHeight = (viewportHeight: number) => (viewportHeight < 700 ? 96 : 132);

/**
 * Alto del cuadro de texto que crece con el contenido. Con `box-sizing: border-box`, `height` incluye el borde pero
 * `scrollHeight` no: sin sumarlo, al pasar de una línea el contenido quedaba 2 px más alto que el hueco, el campo se
 * desplazaba por dentro (con la barra oculta) y el texto y el cursor se movían hacia arriba, fuera del borde superior.
 */
export function composerHeight(scrollHeight: number, borders: number, cap: number) {
  const needed = Math.ceil(scrollHeight + (Number.isFinite(borders) ? borders : 0));
  return { height: Math.min(needed, cap), scroll: needed > cap };
}
