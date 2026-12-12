// Simulación de coste y latencia de la memoria (bloque D1). SIN llamadas a Venice: cuenta caracteres de los prompts
// reales (extractionMessages, buildSystemPrompt) sobre conversaciones sintéticas y los convierte en tokens y dólares.
// Supuestos (estimación, no medición):
//   · 1 token ≈ 3,5 caracteres en español (heurística; el tokenizador real puede variar ±25 %).
//   · Precio público de qwen3-6-35b-a3b en docs.venice.ai/overview/pricing (consultado el 12-12-2026):
//     0,10 $ por millón de tokens de entrada y 1,00 $ por millón de salida. Sin razonamiento oculto facturado.
//   · Mensaje medio del usuario 80 caracteres, de la pareja 160; datos de memoria de 45 caracteres.
// Uso: node --no-warnings --experimental-strip-types tests/sim/memory-cost-sim.ts
import type { ChatMessage } from "../../src/lib/types.ts";
import { extractionMessages, MEMORY_EVERY, memoryDue, memoryTranscript, memoryBlock, temporalBlock } from "../../src/lib/memory/index.ts";

const CHARS_PER_TOKEN = 3.5;
const PRICE_IN = 0.1 / 1e6;
const PRICE_OUT = 1.0 / 1e6;
const tok = (chars: number) => Math.ceil(chars / CHARS_PER_TOKEN);
const T0 = Date.parse("2026-12-01T09:00:00Z");
const msg = (i: number, role: "user" | "assistant"): ChatMessage => ({
  id: `m${i}`, role, kind: "text", content: (role === "user" ? "Hoy he estado pensando en lo que me dijiste " : "Me encanta que me lo cuentes, cuéntame más de cómo te fue con eso que ").padEnd(role === "user" ? 80 : 160, "x"),
  createdAt: new Date(T0 + i * 60_000).toISOString(),
});
const facts = (n: number) => Array.from({ length: Math.min(n, 25) }, (_, i) => `Dato número ${i} sobre el usuario y su vida`.padEnd(45, "."));

/** Algoritmo anterior: cada 4 mensajes del usuario en la ventana de 60 (deja de actualizar con la ventana llena). */
function oldRun(userMsgs: number) {
  const hist: ChatMessage[] = [];
  let calls = 0, inChars = 0, outChars = 0;
  for (let t = 1; t <= userMsgs; t++) {
    hist.push(msg(hist.length, "user"));
    const win = hist.slice(-60);
    if (win.filter((m) => m.role === "user").length % 4 === 0) {
      calls++;
      const existing = facts(calls * 2);
      const transcript = win.slice(-16).map((m) => m.content).join("\n");
      inChars += 700 + existing.join("\n").length + transcript.length + 16 * 12; // sistema anterior ≈ 700 caracteres
      outChars += JSON.stringify({ facts: facts(calls * 2 + 1) }).length;
    }
    hist.push(msg(hist.length, "assistant"));
  }
  return { calls, inChars, outChars };
}

/** D1: cursor; cada 4 mensajes nuevos del usuario, se leen solo los nuevos (+4 de contexto). */
function newRun(userMsgs: number) {
  const hist: ChatMessage[] = [];
  let cursor: string | null = null, calls = 0, inChars = 0, outChars = 0, maxIn = 0;
  for (let t = 1; t <= userMsgs; t++) {
    hist.push(msg(hist.length, "user"), msg(hist.length + 1, "assistant"));
    const win = hist.slice(-80);
    if (!memoryDue(win, cursor).due) continue;
    calls++;
    const tr = memoryTranscript(win, cursor);
    const existing = facts(calls * 2);
    const m = extractionMessages(existing, tr.messages, new Date());
    const chars = m.reduce((a, x) => a + x.content.length, 0);
    inChars += chars;
    maxIn = Math.max(maxIn, chars);
    outChars += JSON.stringify({ facts: facts(calls * 2 + 1) }).length;
    cursor = tr.cursor;
  }
  return { calls, inChars, outChars, maxIn };
}

const usd = (inC: number, outC: number) => tok(inC) * PRICE_IN + tok(outC) * PRICE_OUT;
const f = (n: number, d = 6) => n.toFixed(d).replace(".", ",");
console.log("| Mensajes del usuario | Antes: actualizaciones | Antes: coste total | D1: actualizaciones | D1: coste total | D1: coste por mensaje | D1: tokens de entrada por actualización (máx.) |");
console.log("|---|---|---|---|---|---|---|");
for (const n of [20, 50, 100, 300, 1000, 3000]) {
  const o = oldRun(n), d = newRun(n);
  console.log(`| ${n} | ${o.calls} | ${f(usd(o.inChars, o.outChars))} $ | ${d.calls} | ${f(usd(d.inChars, d.outChars))} $ | ${f(usd(d.inChars, d.outChars) / n, 7)} $ | ${tok(d.maxIn)} |`);
}
const perUpdate = newRun(400);
console.log(`\nCoste medio por actualización (D1, memoria llena de 25 datos): ${f(usd(perUpdate.inChars, perUpdate.outChars) / perUpdate.calls)} $ (` +
  `${tok(perUpdate.inChars / perUpdate.calls)} tokens de entrada, ${tok(perUpdate.outChars / perUpdate.calls)} de salida)`);
console.log(`Peor caso de salida (25 datos de 200 caracteres, tope 1.200 tokens): ${f(1200 * PRICE_OUT + tok(3500) * PRICE_IN)} $ por actualización`);
const extra = (memoryBlock(facts(25)).length - facts(25).map((x) => `- ${x}`).join("\n").length - 70) + temporalBlock(new Date(), new Date(Date.now() - 3 * 86400_000).toISOString()).length + 2;
console.log(`Prompt del chat: +${extra} caracteres (≈ ${tok(extra)} tokens) por mensaje por el encuadre de seguridad y el bloque temporal.`);
for (const n of [30, 100, 300]) console.log(`Usuario con ${n} mensajes/mes: ${f(usd(newRun(n).inChars, newRun(n).outChars), 5)} $ al mes en memoria (D1).`);
