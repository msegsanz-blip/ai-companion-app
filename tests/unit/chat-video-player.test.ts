import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

// Vídeos del chat: sin controles nativos; un Play discreto solo en pausa o al terminar (el E2E chat-video-player-e2e.js
// lo prueba en móvil, Android, escritorio y teclado).
test("chat: el vídeo usa ChatVideoPlayer, sin controles nativos", () => {
  const page = src("src/app/chat/page.tsx");
  assert.match(page, /<ChatVideoPlayer src=\{m\.mediaUrl\}/);
  assert.doesNotMatch(page, /<video[^>]*\bcontrols\b/);
});

test("ChatVideoPlayer: Play de 32 px semitransparente solo en pausa; nada superpuesto al reproducir", () => {
  const media = src("src/components/kascai/chat/media.tsx");
  const start = media.indexOf("export function ChatVideoPlayer");
  const player = media.slice(start, media.indexOf("\n}\n", start));
  assert.doesNotMatch(player, /\bcontrols[ =>]/);
  assert.doesNotMatch(player, /autoPlay/);
  assert.match(player, /\{!playing && \(\s*<span aria-hidden data-video-play className="flex h-8 w-8 items-center justify-center rounded-full bg-ink\/45/);
  // Ni hover ni foco pintan nada mientras se reproduce: el anillo de foco solo existe en pausa.
  assert.doesNotMatch(player, /hover:/);
  assert.match(player, /focus-visible:data-\[state=paused\]:ring-2/);
  assert.match(player, /onEnded=\{\(\) => setPlaying\(false\)\}/);
  assert.match(player, /window\.addEventListener\("pagehide", stop\)/);
});
