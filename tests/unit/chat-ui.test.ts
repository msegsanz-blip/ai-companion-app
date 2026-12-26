import { test } from "node:test";
import assert from "node:assert/strict";
import { composerHeight, composerMaxHeight, keyboardViewport, nearBottom, noticeQueue } from "../../src/lib/kascai/chat-ui.ts";

const none = { error: false, paywall: false, voice: false, trial: false, trialEnded: false };

test("avisos del chat: uno solo visible, por prioridad error > pago > voz > contador", () => {
  assert.deepEqual(noticeQueue(none), { top: null, more: 0, moreText: null });
  const all = noticeQueue({ error: true, paywall: true, voice: true, trial: true, trialEnded: false });
  assert.equal(all.top, "error");
  assert.equal(all.more, 2); // el contador de prueba no cuenta como «aviso más»
  assert.equal(all.moreText, "2 avisos más");
  assert.equal(noticeQueue({ ...none, paywall: true, voice: true }).top, "paywall");
  assert.equal(noticeQueue({ ...none, paywall: true, voice: true }).moreText, "1 aviso más");
  assert.equal(noticeQueue({ ...none, voice: true, trial: true }).top, "voice");
  assert.equal(noticeQueue({ ...none, voice: true, trial: true }).moreText, null);
  assert.equal(noticeQueue({ ...none, trial: true }).top, "trial");
});

test("avisos del chat: con la prueba terminada solo puede verse un error", () => {
  const q = noticeQueue({ error: false, paywall: true, voice: true, trial: true, trialEnded: true });
  assert.equal(q.top, null);
  assert.equal(noticeQueue({ error: true, paywall: true, voice: true, trial: true, trialEnded: true }).top, "error");
  assert.equal(noticeQueue({ error: true, paywall: true, voice: true, trial: true, trialEnded: true }).more, 0);
});

test("teclado: solo se ajusta cuando el área visible es menor que la ventana y sin zoom", () => {
  assert.equal(keyboardViewport(null, 844), null);
  assert.equal(keyboardViewport({ height: 844, offsetTop: 0, scale: 1 }, 844), null); // sin teclado o Chrome Android
  assert.deepEqual(keyboardViewport({ height: 480.4, offsetTop: 0, scale: 1 }, 844), { height: 480, top: 0 });
  assert.deepEqual(keyboardViewport({ height: 480, offsetTop: 120.6, scale: 1 }, 844), { height: 480, top: 121 });
  assert.equal(keyboardViewport({ height: 400, offsetTop: 0, scale: 2 }, 844), null); // zoom con los dedos
});

test("desplazamiento: se sigue el final solo cerca del final", () => {
  assert.equal(nearBottom({ scrollHeight: 2000, scrollTop: 1400, clientHeight: 600 }), true);
  assert.equal(nearBottom({ scrollHeight: 2000, scrollTop: 1300, clientHeight: 600 }), true);
  assert.equal(nearBottom({ scrollHeight: 2000, scrollTop: 1200, clientHeight: 600 }), false);
  assert.equal(nearBottom({ scrollHeight: 2000, scrollTop: 0, clientHeight: 600 }), false);
});

test("compositor: unas 4 líneas en pantallas bajas", () => {
  assert.equal(composerMaxHeight(568), 96);
  assert.equal(composerMaxHeight(699), 96);
  assert.equal(composerMaxHeight(700), 132);
  assert.equal(composerMaxHeight(932), 132);
});

test("cuadro de texto: el alto incluye el borde, así el contenido nunca se desplaza por dentro ni saca el cursor", () => {
  // Una línea: 24 px de relleno + 22 px de línea = 46 de scrollHeight, más 2 px de borde = 48 (min-h-12).
  assert.deepEqual(composerHeight(46, 2, 132), { height: 48, scroll: false });
  // Dos líneas: 68 + 2 de borde.
  assert.deepEqual(composerHeight(68, 2, 132), { height: 70, scroll: false });
  // Por encima del máximo: se fija el máximo y se desplaza con barra.
  assert.deepEqual(composerHeight(200, 2, 132), { height: 132, scroll: true });
  assert.deepEqual(composerHeight(130.5, 2, 132), { height: 132, scroll: true });
  assert.deepEqual(composerHeight(94, 2, 96), { height: 96, scroll: false });
  // Borde ilegible: se comporta como antes.
  assert.deepEqual(composerHeight(46, Number.NaN, 132), { height: 46, scroll: false });
});
