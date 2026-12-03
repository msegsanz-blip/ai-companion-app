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
  await p.fill('input[type=date]', '1990-05-01');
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
  p.idle = () => p.waitForFunction(() => /en línea/.test(document.querySelector('header')?.innerText ?? ''), null, { timeout: 30000, polling: 200 });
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

(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const p = await open(b);
  const replyPlayers = () => p.locator('[aria-label="Reproducir audio de Clara"], [aria-label="Pausar audio de Clara"]').count();

  // 1. Normal text -> text only, no option to generate audio
  let c0 = await calls();
  await p.send('Hola Clara, ¿qué tal el día?');
  let c = await calls();
  log('1. text message: reply audio players', await replyPlayers(), '| "Escuchar" buttons', await p.locator('text=Escuchar').count(), '| speech calls', c.speech - c0.speech, '| spoken rule sent', c.spokenRule - c0.spokenRule);

  // 2. Voice note -> spoken reply, generated once, auto-played, text kept
  c0 = await calls();
  const sawLabel = await recordAndSend(p);
  await p.waitForSelector('[aria-label="Pausar audio de Clara"]', { timeout: 5000 }).catch(() => {});
  c = await calls();
  const texts = await p.locator('main p.whitespace-pre-wrap').allTextContents();
  log('2. voice note: "Grabando un audio…" shown', sawLabel, '| transcript', JSON.stringify(texts.at(-2)), '| reply text kept', JSON.stringify(texts.at(-1)));
  log('   speech calls', c.speech - c0.speech, '| voice', c.speechInputs.at(-1)?.voice, '| text sent = text shown', c.speechInputs.at(-1)?.input === texts.at(-1).trim(), '| spoken rule sent', c.spokenRule - c0.spokenRule, '| auto-playing', await p.locator('[aria-label="Pausar audio de Clara"]').count() === 1);
  await p.screenshot({ path: OUT + '/1-voice-reply.png' });
  await p.click('[aria-label="Pausar audio de Clara"]').catch(() => {});

  // 3. Reload -> audio persists, not regenerated, not auto-played again
  c0 = await calls();
  await p.reload();
  await p.waitForSelector('textarea[aria-label^="Mensaje para"]');
  await p.waitForTimeout(1200);
  log('3. reload: reply audio players', await replyPlayers(), '| auto-playing', await p.locator('[aria-label="Pausar audio de Clara"]').count(), '| new speech calls', (await calls()).speech - c0.speech);

  // 4. Explicit written request -> spoken reply
  c0 = await calls();
  await p.send('Mándame un audio, porfa');
  c = await calls();
  log('4. "Mándame un audio": reply audio players', await replyPlayers(), '| speech calls', c.speech - c0.speech);

  // 5. Rejection -> only text + discreet notice, exactly one call
  c0 = await calls();
  await p.send('Mándame un audio, es una prueba de rechazo');
  await p.waitForTimeout(500);
  c = await calls();
  log('5. rejected: notice', await p.locator('text=No se ha podido generar el audio. El mensaje de texto sigue disponible.').count(), '| text kept', await p.locator('text=Este mensaje lo rechazará el proveedor de voz: RECHAZAR.').count(), '| speech calls', c.speech - c0.speech, '| players total', await replyPlayers());
  await p.screenshot({ path: OUT + '/2-rejected.png' });
  log('   page errors:', p.errs);

  // 6. Browser blocks autoplay -> player visible, manual start works
  const q = await open(b, { blockAutoplay: true });
  await recordAndSend(q);
  await q.waitForSelector('[aria-label="Reproducir audio de Clara"]', { timeout: 5000 });
  const blocked = await q.evaluate(() => window.__blocked);
  await q.evaluate(() => { window.__allowPlay = true; });
  await q.click('[aria-label="Reproducir audio de Clara"]');
  await q.waitForTimeout(700);
  log('6. autoplay blocked: play() rejected', blocked, 'time(s) | player shown | manual play works:', await q.locator('[aria-label="Pausar audio de Clara"]').count() === 1, '| errors', q.errs);
  await q.screenshot({ path: OUT + '/3-autoplay-blocked.png' });
  log('fake venice totals:', JSON.stringify({ ...(await calls()), speechInputs: undefined }));
  await b.close();
})();
