"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";

/**
 * Vídeo de demostración de la portada: una conversación real en Kascai (texto, foto y nota de voz), en vertical.
 * Sin sonido, en bucle y en línea (iOS no lo abre a pantalla completa). Con «reducir movimiento» no arranca solo.
 * Se puede pausar (movimiento de más de 5 s). Recurso: public/demo/ (720×1280, H.264, sin audio).
 */
export function DemoVideo() {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    v.muted = true; // el atributo muted es imprescindible para la reproducción automática (iOS)
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) v.pause();
    else v.play().catch(() => {});
  }, []);

  // El botón refleja el estado real del vídeo (eventos play/pause), también si el navegador bloquea la reproducción.
  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  };

  return (
    <div className="relative mx-auto w-full max-w-[360px]" aria-label="Ejemplo de conversación en Kascai" role="group">
      <div aria-hidden className="absolute -inset-6 -z-10 rounded-[3rem] bg-gradient-to-br from-brand-soft via-cream-2 to-transparent blur-2xl" />
      <div className="relative aspect-[9/16] overflow-hidden rounded-[2rem] border border-line bg-cream-2 shadow-soft">
        <video
          ref={ref}
          className="h-full w-full object-cover"
          src="/demo/kascai-demo-chat.mp4"
          poster="/demo/kascai-demo-chat-poster.jpg"
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          aria-label="Vídeo: conversación con Lía en Kascai, con mensajes, una foto y una nota de voz"
        />
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? "Pausar el vídeo" : "Reproducir el vídeo"}
          className="absolute bottom-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-ink/60 text-paper backdrop-blur transition hover:bg-ink/75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        >
          <Icon name={playing ? "pause" : "play"} className={`h-4 w-4 ${playing ? "" : "ml-0.5"}`} />
        </button>
      </div>
    </div>
  );
}
