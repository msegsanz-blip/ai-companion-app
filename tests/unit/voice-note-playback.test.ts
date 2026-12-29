import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

// Las notas de voz del chat solo suenan tras pulsar Play (el E2E voice-playback-e2e.js lo prueba de punta a punta:
// salir, volver, Atrás, cambio de pareja, recarga, una sola a la vez). Aquí se fija en el código.
test("VoiceNotePlayer: sin reproducción automática; se detiene al ocultarse, desmontarse o salir de la página", () => {
  const media = src("src/components/kascai/chat/media.tsx");
  const player = media.slice(media.indexOf("export function VoiceNotePlayer"), media.indexOf("export function", media.indexOf("export function VoiceNotePlayer") + 10));
  assert.doesNotMatch(player, /autoPlay/);
  // La única llamada a play() es la del botón.
  assert.equal(player.match(/\.play\(\)/g)?.length, 1);
  assert.match(player, /onClick=\{\(\) => \(playing \? audio\.current\?\.pause\(\) : void audio\.current\?\.play\(\)\)\}/);
  // Limpieza (al ocultarlo <Activity> o desmontarse) y pagehide (caché de páginas del navegador): pausa.
  assert.match(player, /useLayoutEffect\(\(\) => \{[\s\S]*window\.addEventListener\("pagehide", stop\);[\s\S]*return \(\) => \{[\s\S]*stop\(\);/);
  // Una sola nota a la vez.
  assert.match(media, /let activeNote: HTMLAudioElement \| null = null;/);
  assert.match(player, /if \(activeNote && activeNote !== el\) activeNote\.pause\(\);/);
});

test("chat: ninguna nota recibida se marca para sonar sola", () => {
  const page = src("src/app/chat/page.tsx");
  assert.doesNotMatch(page, /autoplayId|setAutoplayId|autoPlay/);
});
