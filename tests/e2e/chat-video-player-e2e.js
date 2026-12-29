// E2E (SIMULADO): reproductor de vídeo del chat, limpio durante la reproducción. Sin llamadas de pago.
// Siembra un vídeo ya entregado (≈5 s) y comprueba en móvil (táctil) y escritorio (ratón y teclado):
// Play discreto de ~32 px en pausa · desaparece al pulsar · nada superpuesto durante la reproducción (ni hover ni foco)
// · tocar el vídeo lo pausa y vuelve el Play · al reanudar desaparece · al terminar vuelve el Play y repite desde el
// principio · sin controles nativos · mismas dimensiones · se detiene al salir del chat.
// Uso: VIDEO=clip.webm PORTRAIT=retrato.webp node tests/e2e/chat-video-player-e2e.js [capturas] [app] [supabase-fake]
const { chromium, devices } = require("playwright");
const fs = require("fs");
const SHOTS = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const post = async (p, body) => (await fetch(SB + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) })).json();
const get = async (p) => (await fetch(SB + p)).json();
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };

async function session(browser, opts, n) {
  const ctx = await browser.newContext({ ...opts, baseURL: BASE, extraHTTPHeaders: { Origin: BASE, "x-forwarded-for": `10.97.0.${n}` } });
  const api = ctx.request;
  const email = `video-${n}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  await api.post("/api/auth/verify", { data: { email, code: (await get("/__state")).codes[email], acceptTerms: true } });
  const uid = (await get("/__state")).users.find((u) => u.email === email).id;
  await fetch(`${SB}/__plan?user=${uid}&id=premium`);
  const character = (await post("/__seed", { user: uid, portrait: fs.readFileSync(process.env.PORTRAIT).toString("base64"), name: "Sandy", identity: "woman" })).character;
  await post("/__seed-photo", { character, kind: "video", image: fs.readFileSync(process.env.VIDEO).toString("base64"), caption: "Un vídeo para ti" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`/chat?p=${character}`);
  await page.waitForSelector("main video", { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector("main video").readyState >= 1, null, { timeout: 15000 });
  return { ctx, page, errors };
}

const state = (page) => page.evaluate(() => {
  const v = document.querySelector("main video");
  const icon = document.querySelector("[data-video-play]");
  const r = v.getBoundingClientRect();
  const ir = icon?.getBoundingClientRect();
  return { paused: v.paused, ended: v.ended, t: Math.round(v.currentTime * 100) / 100, controls: v.controls, w: Math.round(r.width), h: Math.round(r.height), icon: icon ? { w: Math.round(ir.width), h: Math.round(ir.height), cx: Math.round(ir.x + ir.width / 2 - r.x), cy: Math.round(ir.y + ir.height / 2 - r.y), bg: getComputedStyle(icon).backgroundColor, radius: getComputedStyle(icon).borderRadius } : null };
});
// Cualquier pintura superpuesta sobre el vídeo: elementos visibles dentro del botón, contorno o anillo de foco.
const overlay = (page) => page.evaluate(() => {
  const b = document.querySelector("main video").nextElementSibling;
  const cs = getComputedStyle(b);
  return { children: b.children.length, ring: cs.boxShadow !== "none", outline: cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0, bg: cs.backgroundColor };
});

async function run(browser, name, opts, n, tapper) {
  const { ctx, page, errors } = await session(browser, opts, n);
  const press = () => tapper(page);
  let s = await state(page);
  check(`[${name}] inicial: en pausa, sin controles nativos, Play discreto de 32 px centrado, círculo semitransparente`,
    s.paused && !s.controls && s.icon?.w === 32 && s.icon?.h === 32 && Math.abs(s.icon.cx - s.w / 2) <= 1 && Math.abs(s.icon.cy - s.h / 2) <= 1 && s.icon.radius !== "0px" && /(0\.45\)|\/ 0\.45\))$/.test(s.icon.bg), JSON.stringify(s));
  check(`[${name}] dimensiones del reproductor sin cambios (w-64 máx., 3:4)`, s.w === Math.min(256, s.w) && Math.abs(s.h - Math.round((s.w * 4) / 3)) <= 1, `${s.w}x${s.h}`);
  if (SHOTS) await page.locator("main video").screenshot({ path: `${SHOTS}/${name}-1-pausa.png` });

  // Play: empieza y el icono desaparece en la misma pulsación (sin esperar).
  await press();
  const immediate = await state(page);
  await page.waitForTimeout(1200);
  s = await state(page);
  check(`[${name}] al pulsar Play: el icono desaparece inmediatamente y el vídeo avanza`, immediate.icon === null && !s.paused && s.t > 0.6, `inmediato=${JSON.stringify(immediate.icon)} t=${s.t}`);
  // Durante la reproducción: ni hover ni foco muestran nada encima.
  const box = await page.locator("main video").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.locator("main video + button").focus();
  await page.waitForTimeout(400);
  let o = await overlay(page);
  s = await state(page);
  check(`[${name}] reproduciendo (con hover y foco): ningún icono, anillo ni fondo superpuesto`, !s.paused && s.icon === null && o.children === 0 && !o.ring && !o.outline && o.bg === "rgba(0, 0, 0, 0)", JSON.stringify(o));
  if (SHOTS) await page.locator("main video").screenshot({ path: `${SHOTS}/${name}-2-reproduciendo.png` });

  // Tocar el vídeo mientras se reproduce: pausa y aparece Play.
  await press();
  await page.waitForTimeout(150);
  s = await state(page);
  const tPause = s.t;
  check(`[${name}] tocar el vídeo en reproducción: se pausa y aparece el Play`, s.paused && s.icon?.w === 32, JSON.stringify(s));
  // Reanudar: desaparece al instante y continúa desde donde estaba.
  await press();
  const resumed = await state(page);
  await page.waitForTimeout(500);
  s = await state(page);
  check(`[${name}] reanudar: el icono desaparece inmediatamente y continúa desde el mismo punto`, resumed.icon === null && !s.paused && s.t > tPause && resumed.t >= tPause - 0.05, `pausa=${tPause} ahora=${s.t}`);

  // Al terminar: vuelve el Play; pulsarlo repite desde el principio.
  await page.waitForFunction(() => document.querySelector("main video").ended, null, { timeout: 10000 });
  s = await state(page);
  check(`[${name}] al terminar: aparece el Play`, s.ended && s.icon?.w === 32, JSON.stringify(s));
  if (SHOTS) await page.locator("main video").screenshot({ path: `${SHOTS}/${name}-3-fin.png` });
  await press();
  const again = await state(page);
  await page.waitForTimeout(600);
  s = await state(page);
  check(`[${name}] Play tras terminar: repite desde el principio, sin icono`, again.icon === null && !s.paused && s.t > 0 && s.t < 1.5, `t=${s.t}`);

  // Salir del chat mientras se reproduce: se detiene.
  await page.getByRole("link", { name: "Mis parejas" }).click();
  await page.waitForURL(/\/parejas/);
  await page.waitForTimeout(800);
  const hidden = await page.evaluate(() => [...document.querySelectorAll("video")].filter((v) => !v.paused).length);
  check(`[${name}] salir del chat mientras se reproduce: el vídeo se detiene`, hidden === 0, `reproduciendo=${hidden}`);
  // El resto del chat sigue funcionando: volver y enviar un mensaje.
  await page.goBack();
  await page.waitForSelector('textarea[aria-label^="Mensaje para"]');
  s = await state(page);
  await page.getByRole("textbox").fill("Me ha encantado el vídeo");
  await page.getByRole("button", { name: "Enviar" }).click();
  await page.waitForFunction(() => [...document.querySelectorAll("main")].some((m) => m.offsetParent !== null && m.innerText.includes("Me ha encantado el vídeo")), null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
  check(`[${name}] al volver sigue en pausa con Play, y enviar mensajes funciona`, s.paused && s.icon?.w === 32 && (await page.locator("main:visible").innerText()).includes("Me ha encantado el vídeo"));
  check(`[${name}] sin errores en la página`, errors.length === 0, errors.join(" | "));
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  await run(browser, "movil", { ...devices["iPhone 13"] }, 1, (page) => page.locator("main video + button").tap());
  await run(browser, "android", { ...devices["Pixel 7"] }, 2, (page) => page.locator("main video + button").tap());
  await run(browser, "escritorio", { viewport: { width: 1280, height: 800 } }, 3, async (page) => { const b = await page.locator("main video").boundingBox(); await page.mouse.click(b.x + b.width * 0.3, b.y + b.height * 0.25); });
  // Teclado (escritorio): Intro/Espacio sobre el reproductor.
  await run(browser, "teclado", { viewport: { width: 1280, height: 800 } }, 4, async (page) => { await page.locator("main video + button").focus(); await page.keyboard.press("Enter"); });
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
