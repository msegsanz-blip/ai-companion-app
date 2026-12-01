"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui";
import { api, ApiError, localPayload, type CompanionResponse } from "@/lib/client/api";
import { localStore } from "@/lib/client/local-store";
import { MAX_MESSAGE_LENGTH, moderateText } from "@/lib/safety/moderation";
import type { Character, ChatMessage, StorageMode } from "@/lib/types";

type Pending = null | "text" | "image" | "video";
type Sent = { messages: ChatMessage[]; memory?: string[]; media?: { kind: "image" | "video"; request: string } };

const POLL_MS = 6000;

export default function ChatPage() {
  const router = useRouter();
  const [mode, setMode] = useState<StorageMode | null>(null);
  const [character, setCharacter] = useState<Character | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [memory, setMemory] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showMemory, setShowMemory] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Cargar personaje, historial y memoria persistentes (Supabase o IndexedDB).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api<CompanionResponse>("/api/companion");
        const state = res.mode === "local" ? await localStore.load() : res.state;
        if (cancelled) return;
        if (!state) return router.replace("/crear");
        setMode(res.mode);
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

  const flash = useCallback((text: string) => {
    setNotice(text);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 6000);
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
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
        {loadError ? (
          <>
            <p className="text-sm text-white/70">{loadError}</p>
            <button onClick={() => window.location.reload()} className="text-sm text-rose-300">
              Reintentar
            </button>
          </>
        ) : (
          <Spinner className="h-6 w-6 text-white/50" />
        )}
      </main>
    );
  }

  const busy = pending !== null;
  const payload = (withPortrait = false, list: ChatMessage[] = messages) =>
    mode === "local" ? localPayload({ character, messages: list, memory }, { withPortrait }) : {};

  function applyMemory(next?: string[]) {
    if (!next) return;
    setMemory(next);
    if (mode === "local") void localStore.saveMemory(next);
  }

  async function sendText() {
    const text = input.trim();
    if (!text || busy || !character) return;
    const mod = moderateText(text);
    if (!mod.allowed) return flash(mod.reason);

    const optimistic: ChatMessage = { id: crypto.randomUUID(), role: "user", kind: "text", content: text, createdAt: new Date().toISOString() };
    const base = messages;
    setMessages([...base, optimistic]);
    setInput("");
    setPending("text");
    let res: Sent;
    try {
      res = await api<Sent>("/api/chat", { body: { ...payload(), message: { id: optimistic.id, content: text } } });
    } catch (e) {
      setMessages(base);
      setInput(text);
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

  /** Botones «Pedir foto / vídeo»: accesos rápidos (el texto escrito se usa como detalle). */
  async function requestMedia(kind: "image" | "video") {
    if (busy || !character) return;
    const detail = input.trim();
    const mod = moderateText(detail);
    if (!mod.allowed) return flash(mod.reason);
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

  async function newCharacter() {
    if (!confirm(`¿Crear un personaje nuevo? Se borrará la conversación con ${character!.name}.`)) return;
    try {
      if (mode === "local") await localStore.reset();
      else await api("/api/companion", { method: "DELETE" });
      router.push("/crear");
    } catch (e) {
      flash(e instanceof ApiError ? e.message : "No se pudo borrar el personaje.");
    }
  }

  return (
    <main className="flex h-dvh flex-col">
      {/* Cabecera */}
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-white/5 bg-[#0b0710]/80 px-3 py-2.5 backdrop-blur-xl">
        <button onClick={() => router.push("/crear")} aria-label="Volver" className="rounded-full p-2 text-white/70 hover:bg-white/5">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="m15 18-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <div className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={character.portraitUrl ?? ""} alt="" className="h-11 w-11 rounded-full object-cover ring-2 ring-rose-500/40" />
          <span className="absolute right-0 bottom-0 h-3 w-3 rounded-full border-2 border-[#0b0710] bg-emerald-400" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold leading-tight">{character.name}</p>
          <p className="text-xs text-white/50">
            {pending === "text" ? "escribiendo…" : pending === "image" ? "preparando una foto…" : pending === "video" ? "preparando un vídeo…" : "en línea"}
          </p>
        </div>
        <button
          onClick={() => setShowMemory((v) => !v)}
          aria-label="Memoria"
          className="relative rounded-full p-2 text-white/70 hover:bg-white/5"
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M9 4a3 3 0 0 0-3 3v.5A3.5 3.5 0 0 0 4 14a3 3 0 0 0 3 3h0a3 3 0 0 0 5 1.5V5A3 3 0 0 0 9 4Zm6 0a3 3 0 0 1 3 3v.5a3.5 3.5 0 0 1 2 6.5 3 3 0 0 1-3 3 3 3 0 0 1-5 1.5" strokeLinejoin="round" />
          </svg>
          {memory.length > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold">
              {memory.length}
            </span>
          )}
        </button>
      </header>

      {showMemory && (
        <div className="animate-rise border-b border-white/5 bg-white/[.03] px-4 py-3 text-sm">
          <div className="mb-2 flex items-center justify-between">
            <p className="font-medium">Lo que {character.name} recuerda de ti</p>
            <button onClick={newCharacter} className="text-xs text-rose-300 hover:text-rose-200">
              Nuevo personaje
            </button>
          </div>
          {memory.length ? (
            <ul className="space-y-1 text-white/70">
              {memory.map((m) => (
                <li key={m}>• {m}</li>
              ))}
            </ul>
          ) : (
            <p className="text-white/50">Aún nada. {character.name} irá guardando lo importante que le cuentes cada pocos mensajes.</p>
          )}
        </div>
      )}

      {/* Mensajes */}
      <div className="flex-1 space-y-2 overflow-y-auto px-3 py-4">
        <div className="mb-4 flex flex-col items-center text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={character.portraitUrl ?? ""} alt={character.name} className="h-24 w-24 rounded-[28px] object-cover shadow-xl shadow-black/40" />
          <p className="mt-2 font-display text-lg font-semibold">{character.name}</p>
          <p className="max-w-[260px] text-xs text-white/40">
            Personaje ficticio generado por IA. Las conversaciones se guardan para recordar lo que le cuentas.
          </p>
        </div>

        {messages.length === 0 && !pending && (
          <p className="py-6 text-center text-sm text-white/40">Escribe tu primer mensaje para saludar a {character.name}.</p>
        )}

        {messages.map((m) => (
          <Bubble key={m.id} m={m} />
        ))}

        {pending && (
          <div className="flex justify-start animate-rise">
            <div className="flex items-center gap-2 rounded-3xl rounded-bl-md bg-white/[.07] px-4 py-3 text-sm text-white/60">
              {pending === "text" ? (
                <span className="flex gap-1">
                  {[0, 1, 2].map((i) => (
                    <span key={i} className="h-2 w-2 animate-bounce rounded-full bg-white/50" style={{ animationDelay: `${i * 120}ms` }} />
                  ))}
                </span>
              ) : (
                <>
                  <Spinner /> {pending === "image" ? "Preparando foto… (hasta 1 min)" : "Preparando vídeo…"}
                </>
              )}
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <footer className="border-t border-white/5 bg-[#0b0710]/90 px-3 pt-2 pb-safe backdrop-blur-xl">
        {notice && (
          <p role="alert" className="mb-2 rounded-xl bg-rose-500/15 px-3 py-2 text-xs text-rose-100">
            {notice}
          </p>
        )}
        <div className="mb-2 flex gap-2">
          <Chip onClick={() => requestMedia("image")} disabled={busy}>📷 Pedir foto</Chip>
          <Chip onClick={() => requestMedia("video")} disabled={busy}>🎬 Pedir vídeo</Chip>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendText();
          }}
          className="flex items-end gap-2"
        >
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                sendText();
              }
            }}
            rows={1}
            maxLength={MAX_MESSAGE_LENGTH}
            placeholder={`Escribe a ${character.name}…`}
            className="max-h-32 min-h-11 flex-1 resize-none rounded-3xl border border-white/10 bg-white/5 px-4 py-2.5 text-[15px] leading-snug outline-none placeholder:text-white/30 focus:border-rose-400/50"
          />
          <button
            type="submit"
            disabled={!input.trim() || busy}
            aria-label="Enviar"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-rose-500 to-fuchsia-600 text-white shadow-lg shadow-rose-900/40 transition active:scale-95 disabled:opacity-40"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor">
              <path d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2z" />
            </svg>
          </button>
        </form>
      </footer>
    </main>
  );
}

function Chip(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-white/80 transition hover:bg-white/10 active:scale-95 disabled:opacity-40"
    />
  );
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

function Bubble({ m }: { m: ChatMessage }) {
  const mine = m.role === "user";
  const time = new Date(m.createdAt).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });

  // Aviso de la app (no es un mensaje del personaje): una foto/vídeo no se pudo generar.
  if (m.role === "assistant" && m.kind === "text" && m.status === "failed") {
    return (
      <div className="flex animate-rise justify-center px-2" role="status">
        <div className="max-w-[90%] rounded-2xl border border-amber-300/25 bg-amber-300/[.07] px-4 py-2.5 text-[13px] leading-relaxed text-amber-50/90">
          <p className="whitespace-pre-wrap">{m.content}</p>
          <p className="mt-1 text-[10px] text-amber-100/50">
            Aviso de la app{m.notice ? ` · fase: ${STAGE_LABEL[m.notice.stage] ?? m.notice.stage} · ref ${m.notice.ref}` : ""} · {time}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex animate-rise ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[80%] overflow-hidden text-[15px] leading-relaxed shadow-sm ${
          mine
            ? "rounded-3xl rounded-br-md bg-gradient-to-br from-rose-500 to-fuchsia-600 text-white"
            : "rounded-3xl rounded-bl-md bg-white/[.07] text-white/90"
        }`}
      >
        {m.kind === "image" && m.mediaUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={m.mediaUrl} alt="Foto" loading="lazy" className="aspect-[3/4] w-60 object-cover" />
        )}
        {m.kind === "video" && m.status === "ready" && m.mediaUrl && (
          <video src={m.mediaUrl} controls playsInline preload="metadata" className="aspect-[3/4] w-60 bg-black object-cover" />
        )}
        {m.kind === "video" && m.status === "pending" && (
          <div className="flex aspect-[3/4] w-60 flex-col items-center justify-center gap-3 bg-black/30 px-6 text-center text-xs text-white/60">
            <Spinner className="h-6 w-6 text-rose-300" />
            Generando vídeo… suele tardar unos minutos. Puedes seguir conversando.
          </div>
        )}
        <div className="px-4 py-2.5">
          {/* El texto de un vídeo pendiente no se muestra hasta que el vídeo existe. */}
          {m.content && m.status !== "pending" && (
            <p className={`whitespace-pre-wrap ${m.status === "failed" ? "text-rose-200" : ""}`}>{m.content}</p>
          )}
          <p className={`mt-0.5 text-right text-[10px] ${mine ? "text-white/70" : "text-white/40"}`}>{time}</p>
        </div>
      </div>
    </div>
  );
}
