import type { ChatMessage } from "@/lib/types";

/**
 * Ciclo de vida de un vídeo en el navegador (consulta de estado). Solo el servidor decide el final:
 * - completed: vídeo listo (se sustituye la tarjeta por el vídeo).
 * - failed: fallo definitivo confirmado por el servidor (`status: "failed"`).
 * Todo lo demás (en proceso, error de red, tiempo agotado, 5xx, 429, respuesta no JSON, estado «unknown») NO es un
 * fallo del vídeo: la tarjeta «Generando…» se mantiene y se vuelve a consultar con esperas crecientes, sin avisos.
 */
export type VideoPollOutcome =
  | { kind: "completed"; message: ChatMessage }
  | { kind: "failed"; message?: ChatMessage; error?: string }
  | { kind: "processing" }
  | { kind: "retry" }
  /** Sin sesión (401): se deja de consultar en esta vista y se avisa una vez; el vídeo sigue pendiente en el servidor. */
  | { kind: "signed_out"; error?: string }
  /** El vídeo ya no es de esta vista (403/404: pareja borrada u otra cuenta): se deja de consultar sin avisos. */
  | { kind: "gone" };

export const VIDEO_POLL_MS = 6000;
const MAX_POLL_MS = 30_000;
/** Algo más que el `maxDuration` (120 s) de la ruta de estado: una consulta colgada no bloquea las siguientes. */
export const VIDEO_POLL_TIMEOUT_MS = 130_000;

export function classifyVideoPoll(httpStatus: number, data: unknown): VideoPollOutcome {
  const d = (data && typeof data === "object" ? data : {}) as { status?: unknown; message?: ChatMessage; error?: unknown };
  const error = typeof d.error === "string" ? d.error : undefined;
  if (d.status === "completed" && d.message) return { kind: "completed", message: d.message };
  if (d.status === "failed") return { kind: "failed", message: d.message, error };
  if (httpStatus === 401) return { kind: "signed_out", error };
  if (httpStatus === 403 || httpStatus === 404) return { kind: "gone" };
  if (httpStatus >= 200 && httpStatus < 300 && d.status === "processing") return { kind: "processing" };
  return { kind: "retry" };
}

/** Espera hasta la siguiente vuelta: 6 s normalmente; tras fallos transitorios seguidos, 12, 24 y como mucho 30 s. */
export function nextVideoPollDelay(consecutiveFailures: number) {
  if (consecutiveFailures <= 0) return VIDEO_POLL_MS;
  return Math.min(MAX_POLL_MS, VIDEO_POLL_MS * 2 ** Math.min(consecutiveFailures, 5));
}

/**
 * Planificador de consultas de los vídeos pendientes de una vista. Garantías:
 * - Una sola consulta en curso por vídeo (`inFlight` es compartido entre vistas): sin descargas duplicadas.
 * - Rondas encadenadas (nunca un intervalo fijo que se solape con una consulta lenta).
 * - Cualquier excepción o resultado no definitivo cuenta como transitorio: espera creciente y se reintenta.
 * - Tras `stop()` no se programa nada más; un resultado que llega después se entrega con `active = false`.
 */
export function startVideoPolling<V extends { id: string }>(o: {
  videos: V[];
  inFlight: Set<string>;
  check: (video: V) => Promise<VideoPollOutcome>;
  onResult: (video: V, outcome: VideoPollOutcome, active: boolean) => void;
  delay?: (consecutiveFailures: number) => number;
}) {
  const delay = o.delay ?? nextVideoPollDelay;
  const done = new Set<string>();
  let stopped = false;
  let running = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const pollOne = async (video: V): Promise<boolean> => {
    if (o.inFlight.has(video.id)) return false;
    o.inFlight.add(video.id);
    let outcome: VideoPollOutcome;
    try {
      outcome = await o.check(video);
    } catch {
      outcome = { kind: "retry" };
    } finally {
      o.inFlight.delete(video.id);
    }
    if (outcome.kind !== "processing" && outcome.kind !== "retry") done.add(video.id);
    o.onResult(video, outcome, !stopped);
    return outcome.kind === "retry";
  };

  const round = async () => {
    if (stopped || running) return;
    running = true;
    clearTimeout(timer);
    let transient = false;
    for (const video of o.videos) {
      if (stopped) break;
      if (done.has(video.id)) continue;
      if (await pollOne(video)) transient = true;
    }
    running = false;
    if (stopped || o.videos.every((v) => done.has(v.id))) return;
    failures = transient ? failures + 1 : 0;
    timer = setTimeout(() => void round(), delay(failures));
  };

  void round();
  return {
    /** Consultar ya (p. ej. al volver a la pestaña); no hace nada si hay una ronda en curso. */
    pollNow: () => void round(),
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
