// Browser test: a photo generated in the chat (fake Venice) is signed, stored and then used as the
// first frame of the next video. Also checks the notice when the request is not feasible. No cost.
const { chromium, devices } = require('playwright');
const crypto = require('crypto');
const fs = require('fs');
const SP = process.argv[2];
const BASE = 'http://localhost:3100';
const FAKE = 'http://127.0.0.1:3902/api/v1';
const sha = (d) => crypto.createHash('sha256').update(d).digest('hex');
const name = 'Clara', age = 34;
const appearance = 'Mujer de unos 34 años, pelo castaño claro liso a media espalda, ojos marrones, cara ovalada con hoyuelos al sonreír, complexión delgada y atlética, estatura media';
const portrait = fs.readFileSync(SP + '/convo/run1-00-portrait.webp');
const editImg = fs.readFileSync(SP + '/convo/run3-01-photo1.webp');
const token = crypto.createHmac('sha256', 'test-secret-local').update(`img:${sha(portrait)}:${sha(`${name}\n${appearance}\n${age}`)}`).digest('base64url');
const character = { id: 'clara', name, age, appearance, voiceId: 'f-calida', portraitUrl: 'data:image/webp;base64,' + portrait.toString('base64'), portraitToken: token, createdAt: new Date().toISOString() };

(async () => {
  await fetch(`${FAKE}/__reset`);
  const b = await chromium.launch();
  const p = await (await b.newContext({ ...devices['Pixel 7'] })).newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/crear');
  for (const [l, v] of [["Día", "1"], ["Mes", "5"], ["Año", "1990"]]) await p.selectOption(`select[aria-label=${l}]`, v);
  for (const c of await p.$$('input[type=checkbox]')) await c.check();
  await p.click('button[type=submit]');
  await p.waitForSelector('text=¿Cómo es?');
  await p.evaluate(async (character) => {
    await new Promise((res, rej) => {
      const r = indexedDB.open('alma', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('media'); };
      r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite'); t.objectStore('kv').put(character, 'character'); t.objectStore('kv').put([], 'messages'); t.oncomplete = res; t.onerror = rej; };
    });
  }, character);
  await p.goto(BASE + '/chat');
  await p.waitForSelector('textarea[aria-label^="Mensaje para"]');
  const idle = () => p.waitForFunction(() => { const h = document.querySelector("header"); return h?.dataset.state ? h.dataset.state === "idle" : /en línea/.test(h?.innerText ?? ""); }, null, { timeout: 30000, polling: 200 });

  // 1. Video with no photos yet -> portrait
  await p.click('text=Pedir vídeo');
  await idle();
  let st = await (await fetch(`${FAKE}/__state`)).json();
  console.log('1. no photos yet -> first frame is the portrait:', st.queue.at(-1)?.imageSha === sha(portrait));

  // 2. Partner sends a photo, then a video is requested -> that photo is the first frame
  await p.click('text=Pedir foto');
  await idle();
  const stored = await p.evaluate(() => new Promise((res) => { const r = indexedDB.open('alma', 1); r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('messages'); g.onsuccess = () => res(g.result.filter((m) => m.kind === 'image').map((m) => ({ id: m.id, hasToken: !!m.mediaToken }))); }; }));
  console.log('2. photo stored with server signature:', JSON.stringify(stored));
  await p.reload(); // the signature must survive a reload (IndexedDB)
  await p.waitForSelector('textarea[aria-label^="Mensaje para"]');
  await p.fill('textarea', 'saludándome con la mano');
  await p.click('text=Pedir vídeo');
  await idle();
  st = await (await fetch(`${FAKE}/__state`)).json();
  const q = st.queue.at(-1);
  console.log('   video after the photo -> first frame is that photo:', q.imageSha === sha(editImg), '| portrait used:', q.imageSha === sha(portrait));
  console.log('   prompt received by the video model:', q.prompt);

  // 3. Not feasible from the frame -> honest notice, no video queued
  const before = st.queue.length;
  await p.fill('textarea', 'un vídeo en la playa');
  await p.click('text=Pedir vídeo');
  await idle();
  await p.waitForTimeout(300);
  st = await (await fetch(`${FAKE}/__state`)).json();
  const notice = await p.locator('text=no puede cambiar a la playa').count();
  console.log('3. beach request: notice shown', notice > 0, '| videos queued', st.queue.length - before);
  await p.screenshot({ path: SP + '/video-notice.png' });
  console.log('errors', errs);
  await b.close();
})();
