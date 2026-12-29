// Free end-to-end test of server-decided spoken replies against the fake Venice. No real API calls.
const { chromium, devices } = require('playwright');
const crypto = require('crypto');
const fs = require('fs');
const SP = process.argv[2];
const OUT = SP + '/voz-e2e2';
fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:3100';
const calls = async () => (await fetch('http://127.0.0.1:3901/__calls')).json();
const name = 'Clara', age = 34;
const appearance = 'Mujer de unos 34 años, pelo castaño claro liso a media espalda, ojos marrones, cara ovalada con hoyuelos al sonreír, complexión delgada y atlética, estatura media';
const portrait = fs.readFileSync(SP + '/convo/run1-00-portrait.webp');
const sha = (d) => crypto.createHash('sha256').update(d).digest('hex');
const token = crypto.createHmac('sha256', 'test-secret-local').update(`img:${sha(portrait)}:${sha(`${name}\n${appearance}\n${age}`)}`).digest('base64url');
const character = { id: 'clara', name, age, appearance, voiceId: 'f-calida', portraitUrl: 'data:image/webp;base64,' + portrait.toString('base64'), portraitToken: token, createdAt: new Date().toISOString() };
const log = (...a) => console.log(...a);

async function open(b, { blockAutoplay = false } = {}) {
  const ctx = await b.newContext({ ...devices['Pixel 7'], permissions: ['microphone'] });
  if (blockAutoplay) {
    await ctx.addInitScript(() => {
      const real = HTMLMediaElement.prototype.play;
      window.__blocked = 0;
      HTMLMediaElement.prototype.play = function () {
        if (!window.__allowPlay) { window.__blocked++; return Promise.reject(new DOMException('blocked', 'NotAllowedError')); }
        return real.call(this);
      };
    });
  }
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', (e) => p.errs.push(e.message));
  await p.goto(BASE + '/crear');
  for (const [l, v] of [["Día", "1"], ["Mes", "5"], ["Año", "1990"]]) await p.selectOption(`select[aria-label=${l}]`, v);
  for (const c of await p.$$('input[type=checkbox]')) await c.check();
  await p.click('button[type=submit]');
  await p.waitForSelector('text=¿Cómo es?');
  await p.evaluate(async (character) => {
    await new Promise((res, rej) => {
      const r = indexedDB.open('alma', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('media'); };
      r.onsuccess = () => { const t = r.result.transaction(['kv', 'media'], 'readwrite'); t.objectStore('kv').put(character, 'character'); t.objectStore('kv').put([], 'messages'); t.objectStore('media').clear(); t.oncomplete = res; t.onerror = rej; };
    });
  }, character);
  await p.goto(BASE + '/chat');
  await p.waitForSelector('textarea[aria-label^="Mensaje para"]');
  p.idle = () => p.waitForFunction(() => { const h = document.querySelector("header"); return h?.dataset.state ? h.dataset.state === "idle" : /en línea/.test(h?.innerText ?? ""); }, null, { timeout: 30000, polling: 200 });
  p.send = async (text) => { await p.fill('textarea', text); await p.click('[aria-label="Enviar"]'); await p.idle(); };
  return p;
}

async function recordAndSend(p, ms = 2500) {
  await p.click('[aria-label="Grabar nota de voz"]');
  await p.waitForSelector('text=Grabando…');
  await p.waitForTimeout(ms);
  await p.click('[aria-label="Detener la grabación"]');
  await p.waitForSelector('[aria-label="Enviar la nota de voz"]');
  await p.click('[aria-label="Enviar la nota de voz"]');
  const sawLabel = await p.waitForSelector('text=Grabando un audio…', { timeout: 3000 }).then(() => true).catch(() => false);
  await p.idle();
  return sawLabel;
}

let pass = 0, fail = 0;
const check = (label, ok, detail = '') => { ok ? pass++ : fail++; log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? `  [${detail}]` : ''}`); };

(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const p = await open(b);
  const replyPlayers = () => p.locator('[aria-label="Reproducir audio de Clara"], [aria-label="Pausar audio de Clara"]').count();
  const visibleText = (t) => p.getByText(t, { exact: false }).count();
  const toggles = () => p.getByRole('button', { name: 'Ver transcripción' }).count();
  const SPOKEN = '¡Qué alegría escuchar tu voz! Yo estoy muy bien, pensando en ti.';

  // 1. Conversación normal -> solo texto
  let c0 = await calls();
  await p.send('Hola Clara, ¿qué tal el día?');
  let c = await calls();
  check('1. mensaje normal: respuesta solo de texto, sin reproductor, sin transcripción ni TTS',
    (await replyPlayers()) === 0 && (await toggles()) === 0 && (await visibleText(SPOKEN)) === 1 && c.speech - c0.speech === 0 && c.spokenRule - c0.spokenRule === 0);

  // 2. Nota de voz -> responde con nota de voz: solo el reproductor; transcripción oculta hasta abrirla
  c0 = await calls();
  const sawLabel = await recordAndSend(p);
  await p.waitForSelector('[aria-label="Reproducir audio de Clara"]', { timeout: 5000 }).catch(() => {});
  await p.waitForTimeout(800);
  c = await calls();
  const players2 = await replyPlayers();
  // Nunca se reproduce sola: llega en pausa, con el botón Play (aunque el navegador permitiese la reproducción automática).
  const paused = (await p.locator('[aria-label="Pausar audio de Clara"]').count()) === 0 && (await p.evaluate(() => [...document.querySelectorAll("audio")].every((a) => a.paused)));
  check('2. nota de voz: «Grabando un audio…», 1 llamada TTS con la regla de voz, llega en pausa (sin reproducción automática)', sawLabel && c.speech - c0.speech === 1 && c.spokenRule - c0.spokenRule === 1 && players2 === 1 && paused, `label=${sawLabel} tts=${c.speech - c0.speech} rule=${c.spokenRule - c0.spokenRule} players=${players2} paused=${paused}`);
  check('   solo el reproductor: ni la respuesta ni la transcripción del usuario se muestran como texto', (await visibleText(SPOKEN)) === 1 && (await visibleText('Hola, ¿qué tal estás hoy?')) === 0 && (await toggles()) === 2,
    `textos visibles=${await visibleText(SPOKEN)} toggles=${await toggles()}`);
  await p.screenshot({ path: OUT + '/1-voice-reply.png' });
  await p.getByRole('button', { name: 'Ver transcripción' }).last().click();
  check('   «Ver transcripción» la muestra y coincide exactamente con lo enviado al TTS', (await visibleText(SPOKEN)) === 2 && c.speechInputs.at(-1)?.input === SPOKEN && (await p.getByRole('button', { name: 'Ocultar transcripción' }).count()) === 1);
  await p.screenshot({ path: OUT + '/2-transcript-open.png' });
  await p.getByRole('button', { name: 'Ocultar transcripción' }).click();
  check('   «Ocultar transcripción» la vuelve a ocultar', (await visibleText(SPOKEN)) === 1);

  // 3. Recargar -> el audio sigue, sin volver a generarlo ni reproducirlo solo; transcripción oculta
  c0 = await calls();
  await p.reload();
  await p.waitForSelector('textarea[aria-label^="Mensaje para"]');
  await p.waitForTimeout(1200);
  check('3. recarga: reproductor conservado, sin nueva llamada TTS ni reproducción automática, transcripción oculta',
    (await replyPlayers()) === 1 && (await p.locator('[aria-label="Pausar audio de Clara"]').count()) === 0 && (await calls()).speech - c0.speech === 0 && (await visibleText(SPOKEN)) === 1);

  // 4. Petición escrita de audio -> nota de voz
  c0 = await calls();
  await p.send('Mándame un audio, porfa');
  c = await calls();
  check('4. «Mándame un audio» por escrito: responde con nota de voz (1 llamada TTS), sin texto visible', (await replyPlayers()) === 2 && c.speech - c0.speech === 1 && (await visibleText(SPOKEN)) === 1);

  // 5. El proveedor rechaza el audio -> respuesta escrita (nunca como audio) + aviso breve de la app
  c0 = await calls();
  await p.send('Mándame un audio, es una prueba de rechazo');
  await p.waitForTimeout(500);
  c = await calls();
  check('5. TTS rechazado: Clara responde por escrito + aviso breve con código, sin reproductor nuevo, 1 sola llamada',
    (await visibleText('El servicio de voz no admitió esta respuesta. Clara te responde por escrito')) === 1 && (await visibleText('RECHAZAR')) === 1 && (await visibleText('content_policy')) === 0 && c.speech - c0.speech === 1 && (await replyPlayers()) === 2);
  await p.screenshot({ path: OUT + '/3-rejected.png' });
  check('   sin errores en la página', p.errs.length === 0, p.errs.join(' | '));

  // 6. Navegador que bloquea la reproducción automática: la app ni siquiera la intenta; se inicia a mano
  const q = await open(b, { blockAutoplay: true });
  await recordAndSend(q);
  await q.waitForSelector('[aria-label="Reproducir audio de Clara"]', { timeout: 5000 });
  const blocked = await q.evaluate(() => window.__blocked);
  await q.evaluate(() => { window.__allowPlay = true; });
  await q.click('[aria-label="Reproducir audio de Clara"]');
  await q.waitForTimeout(700);
  check('6. sin intento de reproducción automática; el reproductor permite iniciarla a mano', blocked === 0 && (await q.locator('[aria-label="Pausar audio de Clara"]').count()) === 1 && q.errs.length === 0);
  await b.close();
  log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
