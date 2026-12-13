// Ciclo de vida del vídeo en el navegador: estados definitivos frente a fallos transitorios, reintentos sin solapes.
// Reproduce el fallo del código de soporte 6eaca238 (aviso rojo mientras el vídeo seguía generándose).
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyVideoPoll, nextVideoPollDelay, startVideoPolling, type VideoPollOutcome } from "../../src/lib/kascai/video-poll.ts";

const READY = { id: "v1", role: "assistant", kind: "video", status: "ready", content: "", createdAt: "" } as never;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("tiempo agotado esperando la condición");
    await sleep(2);
  }
}

test("solo el servidor confirma el final: completed y failed explícitos", () => {
  assert.equal(classifyVideoPoll(200, { status: "completed", message: READY }).kind, "completed");
  assert.equal(classifyVideoPoll(200, { status: "failed", error: "x" }).kind, "failed");
  assert.equal(classifyVideoPoll(410, { status: "failed", error: "caducado" }).kind, "failed");
  assert.equal(classifyVideoPoll(402, { status: "failed", code: "insufficient_credits" }).kind, "failed");
  assert.equal(classifyVideoPoll(200, { status: "processing", progress: 0.4 }).kind, "processing");
});

test("errores transitorios NO son un fallo del vídeo (antes: aviso rojo con código de soporte)", () => {
  // El caso observado: 500 con { error, code: "internal", ref }.
  const observed = { error: "Algo ha fallado por nuestra parte. Inténtalo de nuevo en unos segundos.", code: "internal", ref: "6eaca238" };
  for (const [status, data] of [
    [500, observed],
    [503, { status: "unknown", retry: true }],
    [502, { error: "x", code: "upstream" }],
    [504, null], // tiempo agotado de la plataforma: cuerpo de texto
    [429, { error: "x", code: "rate_limited" }],
    [200, null], // respuesta no JSON
    [200, { status: "COMPLETED" }], // forma inesperada
    [0, null],
  ] as const) {
    assert.equal(classifyVideoPoll(status, data).kind, "retry", `HTTP ${status}`);
  }
});

test("sin sesión o vídeo ajeno: se deja de consultar sin marcarlo como fallido", () => {
  assert.equal(classifyVideoPoll(401, { error: "Inicia sesión" }).kind, "signed_out");
  assert.equal(classifyVideoPoll(404, { error: "Conversación no encontrada." }).kind, "gone");
  assert.equal(classifyVideoPoll(403, { error: "No autorizado." }).kind, "gone");
});

test("espera entre consultas: 6 s y, tras fallos seguidos, 12 / 24 / 30 s como máximo", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 10].map(nextVideoPollDelay), [6000, 12000, 24000, 30000, 30000, 30000]);
});

/** Simulador de la ruta de estado: guion de resultados por consulta, con latencia y control de concurrencia. */
function scripted(script: Array<VideoPollOutcome | "throw">, latency = 0) {
  const s = { calls: 0, open: 0, maxOpen: 0, results: [] as Array<{ kind: string; active: boolean }> };
  const check = async () => {
    s.calls++;
    s.open++;
    s.maxOpen = Math.max(s.maxOpen, s.open);
    try {
      if (latency) await sleep(latency);
      const next = script[Math.min(s.calls - 1, script.length - 1)];
      if (next === "throw") throw new TypeError("terminated");
      return next;
    } finally {
      s.open--;
    }
  };
  const onResult = (_v: unknown, o: VideoPollOutcome, active: boolean) => s.results.push({ kind: o.kind, active });
  return { s, check, onResult };
}
const P: VideoPollOutcome = { kind: "processing" };
const DONE: VideoPollOutcome = { kind: "completed", message: READY };

test("vídeo completado rápidamente: una consulta y fin", async () => {
  const { s, check, onResult } = scripted([DONE]);
  startVideoPolling({ videos: [{ id: "v1" }], inFlight: new Set(), check, onResult, delay: () => 1 });
  await until(() => s.results.length === 1);
  await sleep(20);
  assert.equal(s.calls, 1);
  assert.deepEqual(s.results, [{ kind: "completed", active: true }]);
});

test("generación de más de 2 minutos (25 consultas en proceso): la tarjeta sigue y termina con el vídeo", async () => {
  const { s, check, onResult } = scripted([...Array(25).fill(P), DONE]);
  startVideoPolling({ videos: [{ id: "v1" }], inFlight: new Set(), check, onResult, delay: () => 1 });
  await until(() => s.results.at(-1)?.kind === "completed");
  assert.equal(s.calls, 26);
  assert.ok(s.results.slice(0, -1).every((r) => r.kind === "processing"));
  assert.ok(!s.results.some((r) => r.kind === "failed"));
});

test("errores transitorios de consulta (excepción, 500 con código, 503): se reintenta con espera creciente", async () => {
  const R: VideoPollOutcome = { kind: "retry" };
  const { s, check, onResult } = scripted([P, "throw", R, R, P, DONE]);
  const delays: number[] = [];
  startVideoPolling({ videos: [{ id: "v1" }], inFlight: new Set(), check, onResult, delay: (f) => (delays.push(f), 1) });
  await until(() => s.results.at(-1)?.kind === "completed");
  assert.deepEqual(delays, [0, 1, 2, 3, 0]); // fallos seguidos → espera mayor; al recuperarse vuelve a la normal
  assert.ok(!s.results.some((r) => r.kind === "failed"), "un fallo transitorio nunca marca el vídeo como fallido");
});

test("tiempo agotado del cliente mientras el servidor sigue trabajando: se reintenta y llega el vídeo", async () => {
  let n = 0;
  const results: string[] = [];
  startVideoPolling({
    videos: [{ id: "v1" }],
    inFlight: new Set(),
    check: async () => {
      n++;
      if (n === 1) throw new DOMException("The operation timed out.", "TimeoutError");
      return DONE;
    },
    onResult: (_v, o) => results.push(o.kind),
    delay: () => 1,
  });
  await until(() => results.includes("completed"));
  assert.deepEqual(results, ["retry", "completed"]);
});

test("una consulta lenta (descarga del MP4) nunca se solapa con otra del mismo vídeo", async () => {
  const { s, check, onResult } = scripted([P, P, DONE], 40);
  const shared = new Set<string>();
  const a = startVideoPolling({ videos: [{ id: "v1" }], inFlight: shared, check, onResult, delay: () => 1 });
  // Pulsaciones de «volver a la pestaña» y una segunda vista (remontaje / cambio de pareja y vuelta) a la vez.
  a.pollNow();
  a.pollNow();
  const b = startVideoPolling({ videos: [{ id: "v1" }], inFlight: shared, check, onResult, delay: () => 1 });
  b.pollNow();
  await until(() => s.results.filter((r) => r.kind === "completed").length >= 1);
  a.stop();
  b.stop();
  assert.equal(s.maxOpen, 1, "como mucho una consulta en curso por vídeo");
});

test("fallo definitivo: se muestra una vez y se deja de consultar", async () => {
  const { s, check, onResult } = scripted([P, { kind: "failed", error: "No se ha podido crear este vídeo." }]);
  startVideoPolling({ videos: [{ id: "v1" }], inFlight: new Set(), check, onResult, delay: () => 1 });
  await until(() => s.results.some((r) => r.kind === "failed"));
  await sleep(30);
  assert.equal(s.calls, 2);
});

test("cambiar de conversación: tras stop no se consulta más y el resultado tardío llega como inactivo", async () => {
  const { s, check, onResult } = scripted([DONE], 30);
  const p = startVideoPolling({ videos: [{ id: "v1" }], inFlight: new Set(), check, onResult, delay: () => 1 });
  p.stop();
  await until(() => s.results.length === 1);
  await sleep(20);
  assert.equal(s.calls, 1);
  assert.deepEqual(s.results, [{ kind: "completed", active: false }]);
});

test("varios vídeos pendientes: cada uno termina por su cuenta y los ya cerrados no se vuelven a consultar", async () => {
  const calls: Record<string, number> = { a: 0, b: 0 };
  const done: string[] = [];
  startVideoPolling({
    videos: [{ id: "a" }, { id: "b" }],
    inFlight: new Set(),
    check: async (v) => (++calls[v.id], v.id === "a" ? DONE : calls.b < 4 ? P : DONE),
    onResult: (v, o) => o.kind === "completed" && done.push(v.id),
    delay: () => 1,
  });
  await until(() => done.length === 2);
  await sleep(20);
  assert.deepEqual(done, ["a", "b"]);
  assert.equal(calls.a, 1);
  assert.equal(calls.b, 4);
});
