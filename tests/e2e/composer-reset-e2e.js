// E2E (SIMULADO) de regresión: el cuadro de escritura del chat vuelve a su alto de una línea en cuanto se envía.
// - Crece al escribir varias líneas (hasta su máximo, después se desplaza por dentro).
// - Al enviar se vacía y recupera el alto de una línea EN EL MISMO FOTOGRAMA en que se vacía (nunca se pinta vacío y
//   alto), sin perder el foco (el teclado sigue abierto), con el borde inferior en su sitio y la conversación abajo.
// - Envíos seguidos sin soltar el foco. Si el envío falla, el texto vuelve al cuadro con el alto que necesita.
// - Móvil táctil (iPhone 13, iPhone SE, 430x932 como la PWA) y escritorio (Intro envía).
// Supabase y Venice simulados: sin coste.
// Uso: node tests/e2e/composer-reset-e2e.js <retrato.webp> [carpeta de capturas]
const fs = require("fs");
const { chromium, devices } = require("playwright");
const BASE = process.env.BASE ?? "http://localhost:3100";
const SB = process.env.SB ?? "http://127.0.0.1:3904";
const portrait = fs.readFileSync(process.argv[2]).toString("base64");
const SHOTS = process.argv[3] ?? null;
const ORIGIN = { Origin: new URL(BASE).origin };
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined)).json();

async function signup(ctx, email) {
  const api = ctx.request;
  await api.post(`${BASE}/api/verificar-edad`, { headers: ORIGIN, data: { birthdate: "1990-05-01", declareAdult: true, acceptRules: true } });
  await api.post(`${BASE}/api/auth/otp`, { headers: ORIGIN, data: { email, acceptTerms: true } });
  await api.post(`${BASE}/api/auth/verify`, { headers: ORIGIN, data: { email, code: (await sb("/__state")).codes[email], acceptTerms: true } });
  return (await sb("/__state")).users.find((u) => u.email === email).id;
}

// Cada fotograma: longitud del texto, alto y borde inferior del cuadro, foco, y si la conversación está abajo del todo.
const SAMPLER = () => {
  window.__frames = [];
  const tick = () => {
    const ta = document.querySelector("textarea");
    const main = document.querySelector("main");
    if (ta && window.__sampling) {
      const r = ta.getBoundingClientRect();
      window.__frames.push({ v: ta.value.length, h: Math.round(r.height), bottom: Math.round(r.bottom), focus: document.activeElement === ta, atBottom: main ? main.scrollHeight - main.scrollTop - main.clientHeight < 3 : true });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

const box = (p) => p.locator("textarea");
const state = (p) => p.evaluate(() => {
  const ta = document.querySelector("textarea");
  const main = document.querySelector("main");
  const r = ta.getBoundingClientRect();
  return { v: ta.value, h: Math.round(r.height), bottom: Math.round(r.bottom), focus: document.activeElement === ta, same: ta === window.__ta, overflow: getComputedStyle(ta).overflowY, atBottom: main.scrollHeight - main.scrollTop - main.clientHeight < 3 };
});
const idle = (p) => p.waitForFunction(() => document.querySelector("header")?.dataset.state === "idle", null, { timeout: 60000, polling: 100 });

async function run(b, label, opts, desktop = false) {
  const ctx = await b.newContext({ ...opts, extraHTTPHeaders: { ...ORIGIN, "x-forwarded-for": `10.94.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
  const uid = await signup(ctx, `composer-${label.replace(/\W+/g, "").toLowerCase()}-${Date.now()}@test.local`);
  const pid = (await sb("/__seed", { user: uid, portrait, name: "Martina" })).character;
  await sb(`/__plan?user=${uid}&id=premium`);
  await sb("/__seed-messages", { character: pid, start: new Date(Date.now() - 86400e3).toISOString(), count: 20, texts: ["Hola, ¿qué tal?", "Muy bien, ¿y tú?"] });
  await ctx.addInitScript(SAMPLER);
  const p = await ctx.newPage();
  await p.goto(`${BASE}/chat?p=${pid}`);
  await idle(p);
  await box(p).click();
  await p.evaluate(() => (window.__ta = document.querySelector("textarea")));
  const one = await state(p);
  const send = async () => (desktop ? p.keyboard.press("Enter") : p.click("[aria-label=Enviar]"));

  // Envía `text` y devuelve los fotogramas desde el toque y el estado al terminar.
  const sendAndSample = async (text) => {
    await box(p).fill(text);
    await p.waitForTimeout(120);
    const typed = await state(p);
    await p.evaluate(() => { window.__frames = []; window.__sampling = true; });
    await send();
    await p.waitForTimeout(400);
    const sent = await state(p);
    await idle(p);
    await p.waitForTimeout(250);
    const replied = await state(p);
    const frames = await p.evaluate(() => { window.__sampling = false; return window.__frames; });
    return { typed, sent, replied, frames };
  };

  // 1) Una línea: no cambia nada de alto.
  let r = await sendAndSample("Hola");
  check(`${label}: una línea → enviado, el cuadro sigue a una línea, con foco y la conversación abajo`, r.typed.h === one.h && r.sent.v === "" && r.sent.h === one.h && r.sent.focus && r.sent.same && r.replied.atBottom, JSON.stringify({ one: one.h, typed: r.typed.h, sent: r.sent.h }));

  // 2) Varias líneas: crece; al enviar vuelve a una línea en el mismo fotograma en que se vacía.
  r = await sendAndSample("Primera línea del mensaje\nsegunda línea\ntercera línea");
  const emptyTall = r.frames.filter((f) => f.v === 0 && f.h !== one.h);
  check(`${label}: tres líneas → el cuadro crece al escribir`, r.typed.h > one.h + 20, `${one.h}→${r.typed.h}`);
  check(`${label}: tres líneas → al enviar vuelve a una línea sin esperar a escribir ni a soltar el foco`, r.sent.v === "" && r.sent.h === one.h && r.sent.focus && r.sent.same, JSON.stringify(r.sent));
  check(`${label}: ningún fotograma con el cuadro vacío y todavía alto`, r.frames.some((f) => f.v === 0) && emptyTall.length === 0, `${emptyTall.length} de ${r.frames.length}`);
  check(`${label}: el borde inferior del cuadro no se mueve (sin saltos del pie)`, r.frames.every((f) => f.bottom === one.bottom) && r.sent.bottom === one.bottom, JSON.stringify([...new Set(r.frames.map((f) => f.bottom))]));
  check(`${label}: el foco no se pierde en ningún momento (el teclado sigue abierto)`, r.frames.every((f) => f.focus));
  check(`${label}: la conversación sigue abajo tras enviar y al recibir la respuesta`, r.sent.atBottom && r.replied.atBottom && r.replied.h === one.h);

  // 3) Envíos seguidos sin soltar el foco.
  const seq = [];
  for (const t of ["Uno\ncon dos líneas", "Dos, corto", "Tres\ncon\ntres líneas"]) seq.push(await sendAndSample(t));
  check(`${label}: tres envíos seguidos → siempre vuelve a una línea y conserva el foco`, seq.every((x) => x.sent.h === one.h && x.sent.focus && x.sent.same && x.frames.every((f) => f.focus)), JSON.stringify(seq.map((x) => [x.typed.h, x.sent.h, x.sent.focus])));

  // 4) Mensaje muy largo: llega al máximo y se desplaza por dentro; al enviar, una línea.
  const long = Array.from({ length: 14 }, (_, i) => `Línea ${i + 1} de un mensaje largo`).join("\n");
  r = await sendAndSample(long);
  check(`${label}: mensaje largo → alto máximo con desplazamiento interno; al enviar, una línea`, r.typed.overflow === "auto" && r.typed.h > one.h + 40 && r.sent.h === one.h && r.sent.overflow === "hidden" && r.frames.filter((f) => f.v === 0 && f.h !== one.h).length === 0, JSON.stringify({ typed: [r.typed.h, r.typed.overflow], sent: [r.sent.h, r.sent.overflow] }));
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/cuadro-${label.replace(/\W+/g, "-")}-tras-enviar.png` });

  // 5) Envío fallido: el texto vuelve con el alto que necesita, con foco.
  await p.route("**/api/chat", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "internal", message: "Error simulado" }) }));
  await box(p).fill("Este mensaje\nno se podrá enviar\nporque el servidor falla");
  await p.waitForTimeout(120);
  const before = await state(p);
  await send();
  await p.waitForFunction(() => document.querySelector("textarea")?.value.length > 0, null, { timeout: 15000 });
  await p.waitForTimeout(300);
  const failed = await state(p);
  check(`${label}: si el envío falla, el texto vuelve al cuadro con el alto para mostrarlo`, failed.v === before.v && failed.h === before.h && failed.h > one.h + 20 && failed.bottom === one.bottom, JSON.stringify({ before: before.h, failed: failed.h }));
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/cuadro-${label.replace(/\W+/g, "-")}-error.png` });
  await p.unroute("**/api/chat");
  // Y se puede reenviar: vuelve a una línea.
  await p.evaluate(() => { window.__frames = []; window.__sampling = true; });
  await send();
  await p.waitForTimeout(400);
  const resent = await state(p);
  await idle(p);
  check(`${label}: reenviado tras el error → una línea y con foco`, resent.v === "" && resent.h === one.h && resent.focus, JSON.stringify(resent));
  await ctx.close();
}

(async () => {
  const b = await chromium.launch();
  const phone = (d) => { const { defaultBrowserType, ...o } = devices[d]; void defaultBrowserType; return o; };
  await run(b, "iPhone 13", phone("iPhone 13"));
  await run(b, "iPhone SE (320x568)", { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await run(b, "430x932 (PWA)", { viewport: { width: 430, height: 932 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await run(b, "Escritorio 1280x800", { viewport: { width: 1280, height: 800 } }, true);
  await b.close();
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FAIL excepción:", e.message); process.exit(1); });
