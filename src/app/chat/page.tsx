"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/kascai/icons";
import { btn } from "@/components/kascai/ui";
import { blobToDataUrl, canRecordVoice, fmtTime, Lightbox, prepareUserPhoto, useVoiceNote, VoiceNotePlayer } from "@/components/kascai/chat/media";
import { api, ApiError, localPayload, type AppFeatures, type CompanionResponse } from "@/lib/client/api";
import { localStore } from "@/lib/client/local-store";
import { MAX_MESSAGE_LENGTH, moderateText } from "@/lib/safety/moderation";
import { voiceById, voiceSummary } from "@/lib/voice/catalog";
import type { Character, ChatMessage, StorageMode } from "@/lib/types";

type Pending = null | "text" | "image" | "video" | "voice";
type Sent = { messages: ChatMessage[]; memory?: string[]; media?: { kind: "image" | "video"; request: string } };

const POLL_MS = 6000;
const AUDIO_FAILED = "No se ha podido generar el audio de este mensaje.";

function omit<T>(record: Record<string, T>, key: string): Record<string, T> {
  const next = { ...record };
  delete next[key];
  return next;
}

const STAGE_LABEL: Record<string, string> = {
  context: "contexto",
  detection: "detección",
  composition: "composición de la escena",
  moderation: "moderación",
  generation: "generación en Venice",
  provider_filter: "filtro de Venice",
  age_check: "control de edad",
  storage: "almacenamiento",
};

export default function ChatPage() {
  const router = useRouter();
  const [mode, setMode] = useState<StorageMode | null>(null);
  const [features, setFeatures] = useState<AppFeatures>({ voiceNotes: false, userPhotos: true });
  const [character, setCharacter] = useState<Character | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [memory, setMemory] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showInfo, setShowInfo] = useState(false);
  const [viewer, setViewer] = useState<{ src: string; alt: string } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const voiceNote = useVoiceNote(60);
  // Respuestas que se están convirtiendo en audio y avisos discretos por mensaje.
  const [speaking, setSpeaking] = useState<Record<string, boolean>>({});
  const [audioErrors, setAudioErrors] = useState<Record<string, string>>({});

  // Cargar pareja, historial y memoria persistentes (Supabase o IndexedDB).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api<CompanionResponse>("/api/companion");
        const state = res.mode === "local" ? await localStore.load() : res.state;
        if (cancelled) return;
        if (!state) return router.replace("/crear");
        setMode(res.mode);
        if (res.features) setFeatures(res.features);
        setCharacter(state.character);
        setMessages(state.messages);
        setMemory(state.memory);
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof ApiError ? e.message : "No se pudo cargar la conversación.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  // Modo local: persistir en IndexedDB cada cambio.
  useEffect(() => {
    if (mode === "local" && character) void localStore.saveMessages(messages);
  }, [messages, mode, character]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, pending]);

  // Campo de texto que crece con el contenido (hasta ~5 líneas).
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [input]);

  const flash = useCallback((text: string) => {
    setNotice(text);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 7000);
  }, []);

  // Un aviso de error deja de tener sentido en cuanto el usuario hace algo válido.
  const clearNotice = useCallback(() => {
    clearTimeout(noticeTimer.current);
    setNotice(null);
  }, []);

  const replaceMessage = useCallback((id: string, next: ChatMessage) => {
    setMessages((list) => list.map((m) => (m.id === id ? next : m)));
  }, []);

  // Vídeos en cola: consultar el estado en Venice hasta que estén listos.
  const pendingVideos = messages.filter((m) => m.kind === "video" && m.status === "pending" && m.job);
  const pendingKey = pendingVideos.map((m) => m.id).join(",");
  useEffect(() => {
    if (!pendingKey || !mode) return;
    let stopped = false;
    const poll = async () => {
      for (const video of pendingVideos) {
        if (stopped) return;
        try {
          const res = await fetch("/api/chat/video/status", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ job: video.job }),
          });
          const type = res.headers.get("content-type") ?? "";
          if (type.startsWith("video/")) {
            const url = await localStore.saveVideo(video.id, await res.blob());
            replaceMessage(video.id, { ...video, status: "ready", job: undefined, mediaUrl: url });
            continue;
          }
          const data = await res.json();
          if (data.status === "completed" && data.message) replaceMessage(video.id, data.message);
          else if (data.status === "failed") {
            replaceMessage(video.id, data.message ?? { ...video, status: "failed", job: undefined, content: data.error });
          } else if (!res.ok) flash(data.error ?? "No se pudo consultar el vídeo.");
        } catch {
          /* se reintenta en la siguiente vuelta */
        }
      }
    };
    void poll();
    const timer = setInterval(poll, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- se reinicia solo cuando cambia el conjunto de vídeos pendientes
  }, [pendingKey, mode, replaceMessage, flash]);

  if (!character || !mode) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-cream px-8 text-center text-ink">
        {loadError ? (
          <>
            <p className="text-ink-soft">{loadError}</p>
            <button type="button" onClick={() => window.location.reload()} className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
              Reintentar
            </button>
          </>
        ) : (
          <span role="status" aria-label="Cargando" className="h-7 w-7 animate-spin rounded-full border-2 border-brand border-t-transparent" />
        )}
      </main>
    );
  }

  const busy = pending !== null;
  const voice = voiceById(character.voiceId);
  const payload = (withPortrait = false, list: ChatMessage[] = messages) =>
    mode === "local" ? localPayload({ character, messages: list, memory }, { withPortrait }) : {};

  function applyMemory(next?: string[]) {
    if (!next) return;
    setMemory(next);
    if (mode === "local") void localStore.saveMemory(next);
  }

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    try {
      setAttachment(await prepareUserPhoto(file));
      clearNotice();
      textRef.current?.focus();
    } catch (e) {
      flash((e as Error).message);
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function sendMessage() {
    const text = input.trim();
    const image = attachment;
    if ((!text && !image) || busy || !character) return;
    const mod = moderateText(text);
    if (!mod.allowed) return flash(mod.reason);
    clearNotice();

    const optimistic: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      kind: image ? "image" : "text",
      content: text,
      mediaUrl: image ?? undefined,
      createdAt: new Date().toISOString(),
    };
    const base = messages;
    setMessages([...base, optimistic]);
    setInput("");
    setAttachment(null);
    setPending("text");
    let res: Sent;
    try {
      res = await api<Sent>("/api/chat", {
        body: { ...payload(), message: { id: optimistic.id, content: text, ...(image ? { image } : {}) } },
      });
    } catch (e) {
      setMessages(base);
      setInput(text);
      setAttachment(image);
      flash(e instanceof ApiError ? e.message : "No se pudo enviar el mensaje.");
      setPending(null);
      return;
    }
    const list = [...base, ...res.messages];
    setMessages(list);
    applyMemory(res.memory);
    setPending(null);

    // El mensaje pedía una foto o un vídeo: se genera directamente en el chat.
    if (res.media) await generateMedia(res.media.kind, res.media.request, { fromChat: true, list });
  }

  /** Accesos rápidos «Pedir foto / vídeo» (el texto escrito se usa como detalle). */
  async function requestMedia(kind: "image" | "video") {
    if (busy || !character || attachment) return;
    const detail = input.trim();
    const mod = moderateText(detail);
    if (!mod.allowed) return flash(mod.reason);
    clearNotice();
    setInput("");
    const ok = await generateMedia(kind, detail, { fromChat: false, list: messages });
    if (!ok) setInput(detail);
  }

  async function generateMedia(kind: "image" | "video", request: string, opts: { fromChat: boolean; list: ChatMessage[] }) {
    setPending(kind);
    try {
      const res = await api<Sent>(kind === "image" ? "/api/chat/photo" : "/api/chat/video", {
        body: { ...payload(true, opts.list), request, fromChat: opts.fromChat },
      });
      setMessages((m) => [...m, ...res.messages]);
      return true;
    } catch (e) {
      const data = e instanceof ApiError ? e.data : {};
      const reason = e instanceof ApiError ? e.message : "No se pudo generar el contenido.";
      const text = typeof data.message === "string" ? data.message : `⚠️ No se ha podido generar ${kind === "image" ? "la foto" : "el vídeo"}. ${reason}`;
      if (opts.fromChat) {
        // Aviso honesto en el propio chat (lo crea el servidor con la fase del fallo):
        // nunca se da a entender que se ha enviado algo.
        const failed: ChatMessage = (data.notice as ChatMessage | undefined) ?? {
          id: crypto.randomUUID(),
          role: "assistant",
          kind: "text",
          status: "failed",
          content: text,
          createdAt: new Date().toISOString(),
        };
        setMessages((m) => [...m, failed]);
      } else {
        flash(text);
      }
      return false;
    } finally {
      setPending(null);
    }
  }

  /** Envía la nota de voz grabada: se transcribe en el servidor y sigue el camino de un mensaje escrito. */
  async function sendVoiceNote() {
    if (busy || !character) return;
    const note = voiceNote.take();
    if (!note) return;
    clearNotice();
    const optimistic: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      kind: "audio",
      content: "",
      mediaUrl: note.url,
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    const base = messages;
    setMessages([...base, optimistic]);
    setPending("voice");
    let res: Sent;
    try {
      res = await api<Sent>("/api/chat", {
        body: { ...payload(), message: { id: optimistic.id, audio: await blobToDataUrl(note.blob) } },
      });
    } catch (e) {
      setMessages(base);
      voiceNote.restore(note);
      flash(e instanceof ApiError ? e.message : "No se pudo enviar la nota de voz.");
      setPending(null);
      return;
    }
    // La grabación se conserva: en Supabase la sirve el servidor; en modo local, IndexedDB.
    const saved = res.messages.map((m) => (m.id === optimistic.id && m.kind === "audio" ? { ...m, mediaUrl: m.mediaUrl ?? note.url } : m));
    if (mode === "local") await localStore.saveVoiceNote(optimistic.id, note.blob);
    const list = [...base, ...saved];
    setMessages(list);
    applyMemory(res.memory);
    setPending(null);
    if (res.media) await generateMedia(res.media.kind, res.media.request, { fromChat: true, list });
  }

  /**
   * Convierte una respuesta de la pareja en audio, solo a petición del usuario. Una sola llamada:
   * si se rechaza, el texto se conserva y se muestra un aviso discreto (sin reintentos automáticos).
   */
  async function listen(m: ChatMessage) {
    if (speaking[m.id] || m.audioUrl) return;
    setSpeaking((s) => ({ ...s, [m.id]: true }));
    setAudioErrors((s) => omit(s, m.id));
    try {
      const res = await fetch("/api/chat/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload(), messageId: m.id }),
        cache: "no-store",
      });
      const type = res.headers.get("content-type") ?? "";
      let audioUrl: string;
      if (res.ok && type.startsWith("audio/")) {
        audioUrl = await localStore.saveReplyAudio(m.id, await res.blob());
      } else {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.audioUrl) {
          const reason = data.code === "tts_rejected" ? AUDIO_FAILED : (data.error ?? AUDIO_FAILED);
          setAudioErrors((s) => ({ ...s, [m.id]: reason }));
          return;
        }
        audioUrl = data.audioUrl;
      }
      setMessages((list) => list.map((x) => (x.id === m.id ? { ...x, audioUrl } : x)));
    } catch {
      setAudioErrors((s) => ({ ...s, [m.id]: "Sin conexión. No se ha podido generar el audio." }));
    } finally {
      setSpeaking((s) => omit(s, m.id));
    }
  }

  async function replacePartner() {
    if (!confirm(`¿Crear otra pareja en su lugar? Se borrarán ${character!.name} y vuestra conversación.`)) return;
    try {
      if (mode === "local") await localStore.reset();
      else await api("/api/companion", { method: "DELETE" });
      router.push("/crear");
    } catch (e) {
      flash(e instanceof ApiError ? e.message : "No se pudo borrar la pareja.");
    }
  }

  const status =
    pending === "text" || pending === "voice" ? "escribiendo…" : pending === "image" ? "preparando una foto…" : pending === "video" ? "preparando un vídeo…" : "en línea";

  return (
    <div className="flex h-dvh flex-col bg-cream text-ink">
      {/* Cabecera */}
      <header className="z-20 border-b border-line/80 bg-paper/90 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-3xl items-center gap-2 px-2 sm:px-4">
          <Link href="/crear" aria-label="Volver" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-cream-2">
            <Icon name="back" />
          </Link>
          <button
            type="button"
            onClick={() => setViewer({ src: character.portraitUrl, alt: `Retrato de ${character.name}` })}
            aria-label={`Ampliar el retrato de ${character.name}`}
            className="relative shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={character.portraitUrl} alt="" className="h-11 w-11 rounded-full object-cover" />
            <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-paper bg-emerald-500" />
          </button>
          <button type="button" onClick={() => setShowInfo((v) => !v)} className="min-w-0 flex-1 px-1 text-left" aria-expanded={showInfo} aria-controls="partner-info">
            <span className="block truncate text-[16px] font-bold leading-tight">{character.name}</span>
            <span className={`block truncate text-xs ${busy ? "text-brand" : "text-ink-soft"}`} aria-live="polite">
              {status}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setShowInfo((v) => !v)}
            aria-label={`Información de ${character.name}`}
            aria-expanded={showInfo}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-cream-2"
          >
            <Icon name="info" />
          </button>
        </div>

        {showInfo && (
          <section id="partner-info" className="mx-auto max-w-3xl animate-rise border-t border-line/70 px-4 pb-5 pt-4">
            <div className="flex gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={character.portraitUrl} alt="" className="h-20 w-20 shrink-0 rounded-2xl object-cover" />
              <div className="min-w-0 text-sm">
                <p className="font-display text-lg font-bold">{character.name}</p>
                {character.age && <p className="text-ink-soft">{character.age} años</p>}
                {voice && <p className="text-ink-soft">Voz: {voiceSummary(voice)}</p>}
                <p className="mt-1 text-xs text-ink-soft">Personaje ficticio generado por IA.</p>
              </div>
            </div>
            <div className="mt-4 rounded-2xl border border-line bg-cream p-4 text-sm">
              <p className="flex items-center gap-2 font-semibold">
                <Icon name="memory" className="h-4 w-4 text-brand" /> Lo que {character.name} recuerda de ti
              </p>
              {memory.length ? (
                <ul className="mt-2 space-y-1 text-ink-soft">
                  {memory.map((m) => (
                    <li key={m}>· {m}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-ink-soft">Aún nada. Irá guardando lo importante que le cuentes.</p>
              )}
            </div>
            <button type="button" onClick={replacePartner} className="mt-4 text-sm font-semibold text-brand-deep underline underline-offset-2">
              Crear otra pareja en su lugar
            </button>
          </section>
        )}
      </header>

      {/* Mensajes */}
      <main className="flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-3xl space-y-2 px-3 py-5 sm:px-5">
          <div className="mb-5 flex flex-col items-center text-center">
            <button type="button" onClick={() => setViewer({ src: character.portraitUrl, alt: `Retrato de ${character.name}` })} aria-label={`Ampliar el retrato de ${character.name}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={character.portraitUrl} alt="" className="h-24 w-24 rounded-[1.75rem] object-cover shadow-soft" />
            </button>
            <p className="mt-3 font-display text-lg font-bold">
              {character.name}
              {character.age ? <span className="font-normal text-ink-soft"> · {character.age} años</span> : null}
            </p>
            <p className="mt-1 max-w-[290px] text-xs leading-relaxed text-ink-soft">
              Personaje ficticio generado por IA. Recuerda lo que le cuentas para retomarlo más adelante.
            </p>
          </div>

          {messages.length === 0 && !pending && (
            <p className="py-6 text-center text-sm text-ink-soft">Escribe tu primer mensaje para saludar a {character.name}.</p>
          )}

          {messages.map((m) => (
            <Bubble
              key={m.id}
              m={m}
              name={character.name}
              onOpen={(src, alt) => setViewer({ src, alt })}
              voice={features.voiceNotes ? { speaking: !!speaking[m.id], error: audioErrors[m.id], onListen: () => void listen(m) } : undefined}
            />
          ))}

          {pending && <PendingBubble kind={pending} />}
          <div ref={endRef} />
        </div>
      </main>

      {/* Redacción */}
      <footer className="border-t border-line/80 bg-paper/95 backdrop-blur-xl">
        <div className="mx-auto max-w-3xl px-3 pb-safe pt-2 sm:px-5">
          {notice && (
            <p role="alert" className="mb-2 flex gap-2 rounded-2xl border border-brand/25 bg-brand-soft px-3 py-2 text-sm text-brand-deep">
              <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
              {notice}
            </p>
          )}

          {voiceNote.state !== "idle" ? (
            <VoiceNotePanel rec={voiceNote} busy={busy} onSend={() => void sendVoiceNote()} />
          ) : (
          <>
          {!attachment && (
            <div className="mb-2 flex gap-2 overflow-x-auto [scrollbar-width:none]">
              <Chip onClick={() => requestMedia("image")} disabled={busy} icon="photo">
                Pedir foto
              </Chip>
              <Chip onClick={() => requestMedia("video")} disabled={busy} icon="video">
                Pedir vídeo
              </Chip>
            </div>
          )}

          {attachment && (
            <div className="mb-2 flex items-center gap-3 rounded-2xl border border-line bg-cream p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={attachment} alt="Foto adjunta" className="h-14 w-14 rounded-xl object-cover" />
              <p className="flex-1 text-sm text-ink-soft">Foto lista para enviar{input.trim() ? "" : ". Puedes añadir un mensaje."}</p>
              <button type="button" onClick={() => setAttachment(null)} aria-label="Quitar la foto" className="flex h-10 w-10 items-center justify-center rounded-full text-ink-soft hover:bg-cream-2">
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage();
            }}
            className="flex items-end gap-2"
          >
            {features.userPhotos && (
              <>
                <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => void pickPhoto(e.target.files?.[0])} />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={busy}
                  aria-label="Adjuntar una foto"
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-ink-soft transition hover:bg-cream-2 disabled:opacity-40"
                >
                  <Icon name="image" className="h-6 w-6" />
                </button>
              </>
            )}
            <textarea
              ref={textRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                // Escritorio: Intro envía y Mayús+Intro hace salto de línea. En móvil, Intro es salto de línea.
                if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
              rows={1}
              maxLength={MAX_MESSAGE_LENGTH}
              placeholder={attachment ? "Añade un mensaje…" : `Escribe a ${character.name}…`}
              aria-label={`Mensaje para ${character.name}`}
              className="min-h-12 flex-1 resize-none rounded-3xl border border-line bg-cream px-4 py-3 text-base leading-snug outline-none transition placeholder:text-ink-soft/60 focus:border-brand"
            />
            {features.voiceNotes && !input.trim() && !attachment ? (
              <button
                type="button"
                disabled={busy}
                aria-label="Grabar nota de voz"
                onClick={async () => {
                  if (!canRecordVoice()) return flash("Este navegador no permite grabar audio.");
                  try {
                    clearNotice();
                    await voiceNote.start();
                  } catch {
                    flash("No se puede acceder al micrófono. Revisa los permisos del navegador.");
                  }
                }}
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand text-paper shadow-lift transition active:scale-95 disabled:bg-ink/15 disabled:text-ink-soft disabled:shadow-none"
              >
                <Icon name="voice" className="h-5 w-5" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={(!input.trim() && !attachment) || busy}
                aria-label="Enviar"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand text-paper shadow-lift transition active:scale-95 disabled:bg-ink/15 disabled:text-ink-soft disabled:shadow-none"
              >
                <Icon name="send" className="h-5 w-5" />
              </button>
            )}
          </form>
          </>
          )}
        </div>
      </footer>

      {viewer && <Lightbox src={viewer.src} alt={viewer.alt} onClose={() => setViewer(null)} />}
    </div>
  );
}

function Chip({ children, icon, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon: "photo" | "video" }) {
  return (
    <button
      type="button"
      {...props}
      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-cream px-3.5 text-sm font-medium text-ink transition hover:bg-cream-2 active:scale-95 disabled:opacity-40"
    >
      <Icon name={icon} className="h-4 w-4 text-brand" />
      {children}
    </button>
  );
}

/** Grabación en curso o lista para escuchar: grabar → escuchar → enviar o descartar. */
function VoiceNotePanel({ rec, busy, onSend }: { rec: ReturnType<typeof useVoiceNote>; busy: boolean; onSend: () => void }) {
  return (
    <div className="mb-1 flex items-center gap-2 rounded-3xl border border-line bg-cream p-2" aria-live="polite">
      <button
        type="button"
        onClick={rec.discard}
        aria-label={rec.state === "recording" ? "Cancelar la grabación" : "Descartar la nota de voz"}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-cream-2"
      >
        <Icon name="close" className="h-5 w-5" />
      </button>
      {rec.state === "recording" ? (
        <>
          <span className="flex flex-1 items-center gap-2 text-sm">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-brand" />
            Grabando… <span className="tabular-nums text-ink-soft">{fmtTime(rec.seconds)} / {fmtTime(rec.maxSeconds)}</span>
          </span>
          <button
            type="button"
            onClick={rec.stop}
            aria-label="Detener la grabación"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-ink text-paper transition active:scale-95"
          >
            <Icon name="stop" className="h-5 w-5" />
          </button>
        </>
      ) : (
        rec.note && (
          <>
            <div className="min-w-0 flex-1">
              <VoiceNotePlayer src={rec.note.url} mine={false} label="tu grabación" />
            </div>
            <button
              type="button"
              onClick={onSend}
              disabled={busy}
              aria-label="Enviar la nota de voz"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand text-paper shadow-lift transition active:scale-95 disabled:bg-ink/15 disabled:text-ink-soft disabled:shadow-none"
            >
              <Icon name="send" className="h-5 w-5" />
            </button>
          </>
        )
      )}
    </div>
  );
}

function PendingBubble({ kind }: { kind: Exclude<Pending, null> }) {
  if (kind === "voice") return null; // la propia nota muestra «Transcribiendo…»
  return (
    <div className="flex justify-start animate-rise" role="status">
      <div className="flex items-center gap-2.5 rounded-3xl rounded-bl-md bg-paper px-4 py-3 text-sm text-ink-soft shadow-soft">
        {kind === "text" ? (
          <span className="flex gap-1" aria-label="Escribiendo">
            {[0, 1, 2].map((i) => (
              <span key={i} className="h-2 w-2 animate-bounce rounded-full bg-ink-soft/60" style={{ animationDelay: `${i * 120}ms` }} />
            ))}
          </span>
        ) : (
          <>
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand border-t-transparent" />
            {kind === "image" ? "Preparando su foto… (unos 20 s)" : "Preparando su vídeo…"}
          </>
        )}
      </div>
    </div>
  );
}

type VoiceActions = { speaking: boolean; error?: string; onListen: () => void };

function Bubble({ m, name, onOpen, voice }: { m: ChatMessage; name: string; onOpen: (src: string, alt: string) => void; voice?: VoiceActions }) {
  const mine = m.role === "user";
  const time = new Date(m.createdAt).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });

  // Aviso de la app (no es un mensaje de la pareja): una foto/vídeo no se pudo generar.
  if (m.role === "assistant" && m.kind === "text" && m.status === "failed") {
    return (
      <div className="flex justify-center px-2 py-1 animate-rise" role="status">
        <div className="max-w-[92%] rounded-2xl border border-gold/50 bg-gold/10 px-4 py-2.5 text-[13px] leading-relaxed text-ink">
          <p className="whitespace-pre-wrap">{m.content}</p>
          <p className="mt-1 text-[10px] text-ink-soft">
            Aviso de la app{m.notice ? ` · fase: ${STAGE_LABEL[m.notice.stage] ?? m.notice.stage} · ref ${m.notice.ref}` : ""} · {time}
          </p>
        </div>
      </div>
    );
  }

  const alt = mine ? "Tu foto" : `Foto de ${name}`;
  return (
    <div className={`flex animate-rise ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[82%] overflow-hidden text-[15px] leading-relaxed sm:max-w-[70%] ${
          mine ? "rounded-3xl rounded-br-md bg-ink text-paper" : "rounded-3xl rounded-bl-md bg-paper text-ink shadow-soft"
        }`}
      >
        {m.kind === "image" && m.mediaUrl && (
          <button type="button" onClick={() => onOpen(m.mediaUrl!, alt)} aria-label={`Ampliar: ${alt}`} className="block">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={m.mediaUrl} alt={mine ? "Tu foto" : "Foto"} loading="lazy" className="aspect-[3/4] w-64 max-w-full object-cover" />
          </button>
        )}
        {m.kind === "video" && m.status === "ready" && m.mediaUrl && (
          <video src={m.mediaUrl} controls playsInline preload="metadata" className="aspect-[3/4] w-64 max-w-full bg-ink object-cover" />
        )}
        {m.kind === "video" && m.status === "pending" && (
          <div className="flex aspect-[3/4] w-64 max-w-full flex-col items-center justify-center gap-3 bg-cream-2 px-6 text-center text-xs text-ink-soft">
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-brand border-t-transparent" />
            Generando su vídeo… suele tardar unos minutos. Puedes seguir conversando.
          </div>
        )}
        {m.kind === "audio" && m.mediaUrl && (
          <div className="px-3 pt-3">
            <VoiceNotePlayer src={m.mediaUrl} mine={mine} />
          </div>
        )}
        {/* Respuesta de la pareja convertida en voz: el texto se conserva debajo. */}
        {m.audioUrl && (
          <div className="px-3 pt-3">
            <VoiceNotePlayer src={m.audioUrl} mine={false} label={`audio de ${name}`} />
          </div>
        )}
        <div className="px-4 py-2.5">
          {m.kind === "audio" && m.status === "pending" && <p className={`text-sm ${mine ? "text-paper/70" : "text-ink-soft"}`}>Transcribiendo…</p>}
          {/* El texto de un vídeo pendiente no se muestra hasta que el vídeo existe. */}
          {m.content && m.status !== "pending" && (
            <p className={`whitespace-pre-wrap ${m.kind === "audio" ? "text-[14px] opacity-85" : ""}`}>{m.content}</p>
          )}
          <div className="mt-0.5 flex items-center justify-end gap-2">
            {voice && !mine && m.kind === "text" && !m.audioUrl && m.content.trim() && (
              <button
                type="button"
                onClick={voice.onListen}
                disabled={voice.speaking}
                aria-label={voice.speaking ? "Generando el audio" : "Escuchar este mensaje"}
                className="mr-auto inline-flex h-7 items-center gap-1.5 rounded-full border border-line px-2.5 text-[11px] font-semibold text-brand-deep transition hover:bg-cream-2 disabled:opacity-60"
              >
                {voice.speaking ? (
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-brand border-t-transparent" />
                ) : (
                  <Icon name="play" className="h-3 w-3" />
                )}
                {voice.speaking ? "Generando audio…" : "Escuchar"}
              </button>
            )}
            <p className={`text-[10px] ${mine ? "text-paper/60" : "text-ink-soft"}`}>{time}</p>
          </div>
          {voice?.error && !mine && (
            <p role="status" className="mt-1 text-[11px] text-ink-soft">
              {voice.error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
