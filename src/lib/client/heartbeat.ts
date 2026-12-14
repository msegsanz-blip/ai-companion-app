"use client";

import { useEffect, useRef } from "react";

/** Cada cuánto se avisa al servidor mientras se conversa (el servidor cuenta huecos de hasta 20 s). */
export const HEARTBEAT_MS = 15_000;
/** Sin tocar, escribir ni desplazarse durante este tiempo, se considera pausa (no se envían latidos). */
export const ACTIVITY_WINDOW_MS = 60_000;

/** ¿Toca enviar un latido? Pestaña visible y actividad reciente. Puro, con pruebas unitarias. */
export function shouldBeat(s: { visible: boolean; lastActivity: number; now: number }) {
  return s.visible && s.now - s.lastActivity <= ACTIVITY_WINDOW_MS;
}

/**
 * Medidor de tiempo de conversación (0025): mientras el chat está visible y el usuario ha interactuado en el último
 * minuto, envía «sigo aquí» cada 15 s. En segundo plano, con la pantalla apagada o sin actividad no se envía nada, y
 * el servidor no cuenta esas pausas. Varias pestañas o dispositivos no cuentan doble: el servidor lleva una sola marca.
 * El navegador nunca dice cuánto tiempo sumar.
 */
export function useActivityHeartbeat(enabled: boolean, onTime: (time: unknown) => void) {
  const lastActivity = useRef(0);
  const cb = useRef(onTime);
  useEffect(() => {
    cb.current = onTime;
  }, [onTime]);

  useEffect(() => {
    if (!enabled) return;
    lastActivity.current = Date.now();
    const mark = () => (lastActivity.current = Date.now());
    const events = ["pointerdown", "keydown", "touchstart", "wheel", "input"] as const;
    for (const e of events) window.addEventListener(e, mark, { passive: true, capture: true });
    let inFlight = false;
    const beat = async () => {
      if (inFlight || !shouldBeat({ visible: document.visibilityState === "visible", lastActivity: lastActivity.current, now: Date.now() })) return;
      inFlight = true;
      try {
        const r = await fetch("/api/chat/time", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ event: "heartbeat" }) });
        if (r.ok) cb.current(((await r.json().catch(() => null)) as { time?: unknown } | null)?.time);
      } catch {
        /* sin red: el tiempo simplemente no se cuenta */
      } finally {
        inFlight = false;
      }
    };
    const id = window.setInterval(() => void beat(), HEARTBEAT_MS);
    return () => {
      window.clearInterval(id);
      for (const e of events) window.removeEventListener(e, mark, { capture: true });
    };
  }, [enabled]);

  /** Marca actividad desde el código (p. ej. al llegar una respuesta: se está leyendo). */
  return () => (lastActivity.current = Date.now());
}
