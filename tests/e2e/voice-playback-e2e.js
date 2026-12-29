// E2E (SIMULADO) de regresión: las notas de voz SOLO suenan tras pulsar Play.
// Fallo original: con Cache Components, Next.js no desmonta el chat al salir; lo oculta con <Activity> (display: none),
// conserva su estado y, al volver, vuelve a ejecutar sus efectos. El reproductor de la última nota recibida tenía un
// efecto «al montar» que llamaba a play() (autoplayId seguía guardado), así que volvía a sonar solo al regresar; y un
// <audio> oculto seguía sonando al salir. Esta prueba lanza el navegador PERMITIENDO la reproducción automática (el peor
// caso): cualquier play() que no venga de una pulsación sonaría y se detectaría.
// Comprueba: nota nueva en pausa · Play funciona · salir mientras suena la detiene · volver (enlace, Atrás, Adelante)
// la deja en pausa · cambiar de pareja y volver · navegación completa y Atrás (caché de páginas del navegador) ·
// recargar · nunca dos notas a la vez.
// Uso: node tests/e2e/voice-playback-e2e.js [capturas] [app] [supabase-fake] [venice-fake]
const { chromium, devices } = require("playwright");
const fs = require("fs");
const SHOTS = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const VEN = process.argv[5] ?? "http://127.0.0.1:3903/api/v1";
const PORTRAIT = process.env.PORTRAIT;
const ORIGIN = { Origin: new URL(BASE).origin };
const post = async (base, p, body) => (await fetch(base + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) })).json();
const get = async (base, p) => (await fetch(base + p)).json();
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };

// Estado real de TODOS los <audio> del documento (también los de páginas ocultas por Activity).
const audioState = (page) => page.evaluate(() => [...document.querySelectorAll("audio")].map((a) => ({ paused: a.paused, t: Math.round(a.currentTime * 10) / 10, visible: !!a.closest("body") && a.offsetParent !== null || !!a.parentElement?.offsetParent })));
const playingCount = async (page) => (await audioState(page)).filter((a) => !a.paused).length;
// Espera un rato (lo que tardaría un efecto o una restauración en arrancar la reproducción) y mide.
const settle = async (page, ms = 1500) => { await page.waitForTimeout(ms); return playingCount(page); };

(async () => {
  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const ctx = await browser.newContext({ ...devices["iPhone 13"], baseURL: BASE, extraHTTPHeaders: { ...ORIGIN, "x-forwarded-for": "10.94.0.1" } });
  const api = ctx.request;
  const email = `playback-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await get(SB, "/__state")).codes[email];
  await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  const uid = (await get(SB, "/__state")).users.find((u) => u.email === email).id;
  await fetch(`${SB}/__plan?user=${uid}&id=premium`);
  await fetch(`${SB}/__voice?user=${uid}&plan=30`);
  const portrait = fs.readFileSync(PORTRAIT).toString("base64");
  const sandy = (await post(SB, "/__seed", { user: uid, portrait, name: "Sandy", identity: "woman" })).character;
  const leo = (await post(SB, "/__seed", { user: uid, portrait, name: "Leo", identity: "man" })).character;
  await post(SB, "/__character-set", { id: leo, patch: { voice_id: "m-calido" } });

  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const plays = () => page.locator('[aria-label="Reproducir audio de Sandy"]');
  const play = (i = 0) => plays().nth(i);
  const askAudio = async (text) => {
    await page.getByRole("textbox").fill(text);
    await page.getByRole("button", { name: "Enviar" }).click();
    await page.waitForFunction((n) => document.querySelectorAll('[aria-label="Reproducir audio de Sandy"], [aria-label="Pausar audio de Sandy"]').length >= n, text.includes("otro") ? 2 : 1, { timeout: 20000 });
  };
  const toChat = () => page.locator("main").getByRole("link", { name: "Chatear" }).or(page.locator("main").getByRole("button", { name: "Chatear" })).first();

  await page.goto(`/chat?p=${sandy}`);
  await page.waitForSelector('textarea[aria-label^="Mensaje para"]');

  // 5. Una nota nueva llega en pausa (aunque el navegador permita reproducir sin gesto).
  await askAudio("Mándame un audio, porfa");
  let n = await settle(page);
  check("5. nota de voz nueva: llega en pausa, con el botón Play", n === 0 && (await play().count()) === 1, `sonando=${n}`);

  // 6. Play funciona: suena y el botón pasa a Pausar.
  await play().click();
  await page.waitForTimeout(900);
  let st = await audioState(page);
  check("6. al pulsar Play suena y el botón muestra Pausar", st.filter((a) => !a.paused).length === 1 && st.some((a) => a.t > 0.3) && (await page.getByRole("button", { name: "Pausar audio de Sandy" }).count()) === 1, JSON.stringify(st));

  // 2. Salir del chat (navegación interna) mientras suena: se detiene.
  await page.getByRole("link", { name: "Mis parejas" }).click();
  await page.waitForURL(/\/parejas/);
  await page.waitForSelector("[data-card-actions]");
  n = await settle(page, 800);
  st = await audioState(page);
  check("2. salir del chat mientras suena la nota: se detiene (también el <audio> oculto que conserva la página)", n === 0, `sonando=${n} audios en el documento=${st.length}`);

  // 1. Volver al chat (enlace «Chatear»): nada suena; el reproductor en pausa con Play.
  await toChat().click();
  await page.waitForURL(/\/chat/);
  await page.waitForSelector('textarea[aria-label^="Mensaje para"]');
  n = await settle(page);
  check("1. escuchar → salir → volver al chat: la nota sigue en pausa (no suena sola)", n === 0 && (await play().count()) === 1 && (await page.getByRole("button", { name: "Pausar audio de Sandy" }).count()) === 0, `sonando=${n}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/volver-pausado.png` });

  // 3. Atrás y Adelante del navegador.
  await page.goBack();
  await page.waitForURL(/\/parejas/);
  n = await settle(page, 800);
  await page.goBack();
  await page.waitForURL(/\/chat/);
  await page.waitForSelector('textarea[aria-label^="Mensaje para"]');
  const nBack = await settle(page);
  await page.goForward();
  await page.waitForURL(/\/parejas/);
  await page.goForward().catch(() => {});
  await page.waitForTimeout(300);
  if (!/\/chat/.test(page.url())) await page.goBack();
  await page.waitForURL(/\/chat/);
  const nFwd = await settle(page);
  check("3. volver con Atrás (y Adelante): ninguna nota suena", n === 0 && nBack === 0 && nFwd === 0 && (await play().count()) === 1, `parejas=${n} atrás=${nBack} adelante=${nFwd}`);

  // 6b. Tras volver, Play funciona con normalidad.
  await play().click();
  await page.waitForTimeout(900);
  st = await audioState(page);
  check("6. tras volver, Play funciona con normalidad", st.filter((a) => !a.paused).length === 1 && (await page.getByRole("button", { name: "Pausar audio de Sandy" }).count()) === 1);

  // 4. Cambiar de pareja (mientras suena) y regresar.
  await page.getByRole("button", { name: "Sandy. Cambiar de pareja" }).click();
  await page.getByRole("menu", { name: "Tus parejas" }).getByRole("menuitem", { name: /Leo/ }).click();
  await page.waitForSelector('textarea[aria-label="Mensaje para Leo"]', { timeout: 15000 }).catch(() => {});
  const nLeo = await settle(page, 800);
  await page.getByRole("button", { name: "Leo. Cambiar de pareja" }).click();
  await page.getByRole("menu", { name: "Tus parejas" }).getByRole("menuitem", { name: /Sandy/ }).click();
  await page.waitForSelector('[aria-label="Reproducir audio de Sandy"]', { timeout: 15000 });
  const nSandy = await settle(page);
  check("4. cambiar de pareja mientras suena la detiene; al regresar, ninguna nota suena", nLeo === 0 && nSandy === 0, `con Leo=${nLeo} al volver=${nSandy}`);

  // 7. Varias notas: nunca suenan dos a la vez.
  await askAudio("Mándame otro audio");
  n = await settle(page, 1000);
  await play(0).click();
  await page.waitForTimeout(600);
  await play(0).click(); // el primer botón «Reproducir» que queda es el de la segunda nota
  await page.waitForTimeout(700);
  st = await audioState(page);
  check("7. nueva nota en pausa; al pulsar Play en otra, la anterior se pausa (solo una suena)", n === 0 && st.filter((a) => !a.paused).length === 1 && (await page.getByRole("button", { name: "Pausar audio de Sandy" }).count()) === 1, JSON.stringify(st));

  // Navegación completa a otra página (no interna) mientras suena y Atrás: con o sin caché de páginas, en pausa.
  await page.goto("/planes");
  await page.waitForLoadState("domcontentloaded");
  await page.goBack();
  await page.waitForURL(/\/chat/);
  await page.waitForSelector('[aria-label="Reproducir audio de Sandy"]', { timeout: 15000 });
  n = await settle(page);
  check("3b. navegación completa a otra página mientras suena y Atrás (caché de páginas): en pausa", n === 0, `sonando=${n}`);

  // 8. Recargar el chat: todo en pausa.
  await play(0).click();
  await page.waitForTimeout(500);
  await page.reload();
  // Se espera a que la conversación esté completa (las dos notas) y a que pase el tiempo en que algo podría arrancarla.
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Reproducir audio de Sandy"], [aria-label="Pausar audio de Sandy"]').length === 2, null, { timeout: 15000 }).catch(() => {});
  n = await settle(page);
  check("8. recargar el chat: todas las notas en pausa", n === 0 && (await plays().count()) === 2, `sonando=${n} reproductores=${await plays().count()}`);
  // La nota termina y el reproductor vuelve a su estado habitual (Play).
  await play(0).click();
  await page.evaluate(() => { const a = [...document.querySelectorAll("audio")].find((x) => !x.paused); if (a) a.currentTime = Math.max(0, a.duration - 0.3); });
  await page.waitForTimeout(1500);
  check("al terminar, el reproductor vuelve a Play", (await playingCount(page)) === 0 && (await page.getByRole("button", { name: "Pausar audio de Sandy" }).count()) === 0 && (await plays().count()) === 2);
  check("los archivos de audio siguen disponibles", (await (await api.get((await page.locator("audio").first().getAttribute("src")))).status()) === 200);
  check("sin errores en la página", errors.length === 0, errors.join(" | "));

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
