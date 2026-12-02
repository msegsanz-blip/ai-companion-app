"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/kascai/icons";

/* ----------------------------------------------------- Preparar foto del usuario */

const MAX_SIDE = 1280;
const MAX_INPUT_BYTES = 20 * 1024 * 1024;

/**
 * Reduce la foto elegida a JPEG de hasta 1280 px (las fotos del móvil pesan varios MB):
 * menos datos por la red y dentro del límite de 8 MB que acepta el servidor.
 */
export async function prepareUserPhoto(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Elige una imagen (JPEG, PNG o WebP).");
  if (file.size > MAX_INPUT_BYTES) throw new Error("La foto es demasiado grande (máximo 20 MB).");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("No se puede leer esta imagen. Prueba con una foto JPEG o PNG.");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

/* --------------------------------------------------------------- Visor de imagen */

export function Lightbox({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={alt} onClick={onClose} className="fixed inset-0 z-50 flex items-center justify-center bg-ink/90 p-4 backdrop-blur-sm animate-rise">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} className="max-h-full max-w-full rounded-2xl object-contain shadow-lift" onClick={(e) => e.stopPropagation()} />
      <button type="button" onClick={onClose} aria-label="Cerrar" className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] flex h-11 w-11 items-center justify-center rounded-full bg-paper/15 text-paper hover:bg-paper/25">
        <Icon name="close" />
      </button>
    </div>
  );
}

/* ------------------------------------------------- Notas de voz (preparado) */

/**
 * Reproductor de notas de voz. Preparado para cuando haya proveedor de audio:
 * hoy no se renderiza porque no existen mensajes de tipo "audio".
 */
export function VoiceNotePlayer({ src, mine }: { src: string; mine: boolean }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  return (
    <div className="flex w-56 items-center gap-3">
      <button
        type="button"
        aria-label={playing ? "Pausar nota de voz" : "Reproducir nota de voz"}
        onClick={() => (playing ? audio.current?.pause() : audio.current?.play())}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${mine ? "bg-paper text-ink" : "bg-brand text-paper"}`}
      >
        <Icon name={playing ? "pause" : "play"} className="h-4 w-4" />
      </button>
      <span className={`h-1 flex-1 overflow-hidden rounded-full ${mine ? "bg-paper/30" : "bg-ink/10"}`}>
        <span className={`block h-full ${mine ? "bg-paper" : "bg-brand"}`} style={{ width: `${progress * 100}%` }} />
      </span>
      <span className="text-[11px] tabular-nums opacity-70">{fmt(playing ? progress * duration : duration)}</span>
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setProgress(0);
        }}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
        onTimeUpdate={(e) => setProgress(e.currentTarget.duration ? e.currentTarget.currentTime / e.currentTarget.duration : 0)}
      />
    </div>
  );
}

/** Grabación de notas de voz (MediaRecorder). Preparado: se usará cuando haya proveedor de audio. */
export function useVoiceRecorder(maxSeconds = 120) {
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);

  async function start() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const rec = new MediaRecorder(stream);
    chunks.current = [];
    rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
    rec.start();
    recorder.current = rec;
    setSeconds(0);
    setRecording(true);
    timer.current = setInterval(() => setSeconds((s) => (s + 1 >= maxSeconds ? (void stop(), s + 1) : s + 1)), 1000);
  }

  function stop(): Promise<Blob | null> {
    clearInterval(timer.current);
    const rec = recorder.current;
    if (!rec || rec.state === "inactive") return Promise.resolve(null);
    return new Promise((resolve) => {
      rec.onstop = () => {
        rec.stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        resolve(new Blob(chunks.current, { type: rec.mimeType || "audio/webm" }));
      };
      rec.stop();
    });
  }

  return { recording, seconds, start, stop };
}
