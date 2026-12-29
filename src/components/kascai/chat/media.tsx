"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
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

/* ------------------------------------------------------------- Notas de voz */

const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/**
 * Reproductor de notas de voz (grabaciones del usuario y respuestas habladas de la pareja), con
 * reproducción, pausa y barra de progreso pulsable. Nunca se reproduce sola: solo al pulsar Play.
 */
/**
 * Vídeo del chat (≈5 s), sin controles nativos para que se vea limpio. Un único Play discreto (32 px, círculo
 * semitransparente) mientras está en pausa o al terminar; durante la reproducción no hay nada superpuesto (ni por
 * hover ni por foco). Tocar o hacer clic en el vídeo lo pausa o lo reanuda; al terminar, Play lo repite desde el
 * principio. Mismas dimensiones y archivo que antes. Como las notas de voz, se detiene si el chat se oculta
 * (<Activity>), se desmonta o se sale de la página.
 */
export function ChatVideoPlayer({ src, label = "vídeo" }: { src: string; label?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  useLayoutEffect(() => {
    const el = video.current;
    if (!el) return;
    const stop = () => el.pause();
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, []);
  const toggle = () => {
    const el = video.current;
    if (!el) return;
    if (el.paused || el.ended) {
      setPlaying(true); // el icono desaparece en el mismo instante de la pulsación
      el.play().catch(() => setPlaying(!el.paused));
    } else el.pause();
  };
  return (
    <div className="relative aspect-[3/4] w-64 max-w-full bg-ink">
      <video
        ref={video}
        src={src}
        playsInline
        preload="metadata"
        disablePictureInPicture
        controlsList="nodownload nofullscreen noremoteplayback"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        className="block h-full w-full object-cover"
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? `Pausar ${label}` : `Reproducir ${label}`}
        data-state={playing ? "playing" : "paused"}
        className="absolute inset-0 flex touch-manipulation items-center justify-center outline-none [-webkit-tap-highlight-color:transparent] focus-visible:data-[state=paused]:ring-2 focus-visible:data-[state=paused]:ring-inset focus-visible:data-[state=paused]:ring-brand"
      >
        {!playing && (
          <span aria-hidden data-video-play className="flex h-8 w-8 items-center justify-center rounded-full bg-ink/45 text-paper backdrop-blur-sm">
            <Icon name="play" className="ml-0.5 h-3.5 w-3.5" />
          </span>
        )}
      </button>
    </div>
  );
}

/** Nota de voz que está sonando (para que nunca suenen dos a la vez). */
let activeNote: HTMLAudioElement | null = null;

/**
 * `tone` (burbujas del chat): «light» sobre burbujas claras (pareja y usuario); «dark» para fondos oscuros.
 * Sin `tone`, se ve como siempre según `mine` (p. ej. la escucha previa de la grabación en el pie).
 */
export function VoiceNotePlayer({
  src,
  mine,
  tone,
  label = "nota de voz",
}: {
  src: string;
  mine: boolean;
  tone?: "dark" | "light";
  label?: string;
}) {
  const onDark = tone ? tone === "dark" : mine;
  const audio = useRef<HTMLAudioElement>(null);
  // Solo suena tras pulsar Play: nunca al montar ni al volver al chat. Con Cache Components, Next.js no desmonta el
  // chat al salir: lo oculta con <Activity> (display: none), conserva su estado y, al volver, vuelve a ejecutar los
  // efectos. Un <audio> oculto seguiría sonando, así que al ocultarse (limpieza del efecto), al desmontarse o al salir
  // de la página (pagehide: caché de páginas del navegador) se detiene. Al volver queda en pausa, con el botón Play.
  useLayoutEffect(() => {
    const el = audio.current;
    if (!el) return;
    const stop = () => el.pause();
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      stop();
      if (activeNote === el) activeNote = null;
    };
  }, []);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const probing = useRef(false);
  const progress = duration ? Math.min(1, time / duration) : 0;
  return (
    <div className="flex w-60 max-w-full items-center gap-3">
      <button
        type="button"
        aria-label={playing ? `Pausar ${label}` : `Reproducir ${label}`}
        onClick={() => (playing ? audio.current?.pause() : void audio.current?.play())}
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition active:scale-95 ${onDark ? (tone ? "bg-white text-bubble-partner" : "bg-paper text-ink") : "bg-brand text-paper"}`}
      >
        <Icon name={playing ? "pause" : "play"} className={`h-4 w-4 ${playing ? "" : "ml-0.5"}`} />
      </button>
      <span
        role="slider"
        tabIndex={0}
        aria-label={`Progreso de ${label}`}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(time)}
        onClick={(e) => {
          const el = audio.current;
          if (!el || !duration) return;
          const r = e.currentTarget.getBoundingClientRect();
          el.currentTime = ((e.clientX - r.left) / r.width) * duration;
        }}
        className={`relative h-1.5 flex-1 cursor-pointer overflow-hidden rounded-full ${onDark ? "bg-paper/30" : "bg-ink/10"}`}
      >
        <span className={`block h-full ${onDark ? "bg-paper" : "bg-brand"}`} style={{ width: `${progress * 100}%` }} />
      </span>
      <span className="w-9 text-right text-[11px] tabular-nums opacity-70">{fmtTime(playing || time ? time : duration)}</span>
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onPlay={(e) => {
          // Una sola nota a la vez: al empezar esta, se pausa la que estuviera sonando.
          const el = e.currentTarget;
          if (activeNote && activeNote !== el) activeNote.pause();
          activeNote = el;
          setPlaying(true);
        }}
        onPause={(e) => {
          if (activeNote === e.currentTarget) activeNote = null;
          setPlaying(false);
        }}
        onEnded={() => {
          setPlaying(false);
          setTime(0);
        }}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          // Las grabaciones WebM de Chrome no indican su duración: se averigua saltando al final.
          if (el.duration === Infinity || Number.isNaN(el.duration)) {
            probing.current = true;
            el.currentTime = 1e7;
          } else setDuration(el.duration);
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          if (probing.current) {
            probing.current = false;
            if (Number.isFinite(el.duration)) setDuration(el.duration);
            el.currentTime = 0;
            return;
          }
          setTime(el.currentTime);
        }}
      />
    </div>
  );
}

/** Formato de grabación compatible: Opus en WebM (Chrome, Firefox, Android) o AAC en MP4 (Safari, iOS). */
function recordingMime() {
  if (typeof MediaRecorder === "undefined") return undefined;
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t));
}

export const canRecordVoice = () => typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";

export type VoiceNoteState = "idle" | "recording" | "preview";

/**
 * Grabación de notas de voz con MediaRecorder: grabar → escuchar → enviar o descartar.
 * Se detiene sola al llegar al máximo y queda lista para escucharla.
 */
export function useVoiceNote(maxSeconds = 60) {
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  const [state, setState] = useState<VoiceNoteState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [note, setNote] = useState<{ blob: Blob; url: string; seconds: number } | null>(null);
  const secondsRef = useRef(0);

  useEffect(
    () => () => {
      clearInterval(timer.current);
      recorder.current?.stream.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  function stop() {
    clearInterval(timer.current);
    const rec = recorder.current;
    if (rec && rec.state !== "inactive") rec.stop();
  }

  async function start() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const mimeType = recordingMime();
    const rec = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 48000 } : undefined);
    chunks.current = [];
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.current.push(e.data);
    };
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      recorder.current = null;
      const blob = new Blob(chunks.current, { type: (rec.mimeType || mimeType || "audio/webm").split(";")[0] });
      if (secondsRef.current < 1 || blob.size < 500) {
        setState("idle");
        return;
      }
      setNote({ blob, url: URL.createObjectURL(blob), seconds: secondsRef.current });
      setState("preview");
    };
    rec.start(250);
    recorder.current = rec;
    secondsRef.current = 0;
    setSeconds(0);
    setState("recording");
    timer.current = setInterval(() => {
      secondsRef.current += 1;
      setSeconds(secondsRef.current);
      if (secondsRef.current >= maxSeconds) stop();
    }, 1000);
  }

  /** Descarta la grabación (o la cancela si aún se está grabando). */
  function discard() {
    if (recorder.current) {
      recorder.current.onstop = () => recorder.current?.stream.getTracks().forEach((t) => t.stop());
      clearInterval(timer.current);
      const rec = recorder.current;
      rec.stream.getTracks().forEach((t) => t.stop());
      if (rec.state !== "inactive") rec.stop();
      recorder.current = null;
    }
    if (note) URL.revokeObjectURL(note.url);
    setNote(null);
    setState("idle");
  }

  /** Entrega la grabación para enviarla y vuelve al estado inicial (la URL la gestiona quien la recibe). */
  function take() {
    const n = note;
    setNote(null);
    setState("idle");
    return n;
  }

  /** Vuelve a dejar una grabación en vista previa (p. ej. si el envío falla). */
  function restore(n: { blob: Blob; url: string; seconds: number }) {
    setNote(n);
    setState("preview");
  }

  return { state, seconds, note, maxSeconds, start, stop, discard, take, restore };
}

/** Convierte una grabación en data URL para enviarla al servidor. */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export { fmtTime };
