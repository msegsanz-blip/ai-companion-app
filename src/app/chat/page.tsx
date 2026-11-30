"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DemoBadge, Spinner } from "@/components/ui";
import { demoStore, extractMemories, uid } from "@/lib/demo/store";
import { MAX_MESSAGE_LENGTH, moderateText } from "@/lib/safety/moderation";
import type { Character, ChatMessage } from "@/lib/types";

type Pending = null | "text" | "image" | "video";

export default function ChatPage() {
  const router = useRouter();
  const [character, setCharacter] = useState<Character | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [memory, setMemory] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showMemory, setShowMemory] = useState(false);
  const [ready, setReady] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  // Cargar personaje, historial y memoria persistentes.
  useEffect(() => {
    const c = demoStore.getCharacter();
    if (!c) {
      router.replace("/");
      return;
    }
    const stored = demoStore.getMessages();
    const initial = stored.length
      ? stored
      : [msg("assistant", `Hola, soy ${c.name} 😊 Me alegra conocerte. ¿Cómo te llamas?`)];
    /* eslint-disable react-hooks/set-state-in-effect -- hidratación desde localStorage */
    setCharacter(c);
    setMessages(initial);
    setMemory(demoStore.getMemory());
    setReady(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [router]);

  useEffect(() => {
    if (ready) demoStore.saveMessages(messages);
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, pending, ready]);

  if (!character) {
    return (
      <main className="flex flex-1 items-center justify-center">
        <Spinner className="h-6 w-6 text-white/50" />
      </main>
    );
  }

  const busy = pending !== null;

  function flash(text: string) {
    setNotice(text);
    setTimeout(() => setNotice(null), 4000);
  }

  async function sendText() {
    const text = input.trim();
    if (!text || busy || !character) return;
    const mod = moderateText(text);
    if (!mod.allowed) return flash(mod.reason);

    const userMsg = msg("user", text);
    const history = [...messages, userMsg];
    setMessages(history);
    setInput("");

    const facts = extractMemories(text).filter((f) => !memory.includes(f));
    const nextMemory = facts.length ? [...memory, ...facts] : memory;
    if (facts.length) {
      setMemory(nextMemory);
      demoStore.saveMemory(nextMemory);
    }

    setPending("text");
    try {
      const res = await fetch("/api/venice/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ character, history, memory: nextMemory }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setMessages((m) => [...m, msg("assistant", data.content)]);
    } catch (e) {
      flash((e as Error).message || "No se pudo enviar el mensaje.");
    } finally {
      setPending(null);
    }
  }

  async function requestMedia(kind: "image" | "video") {
    if (busy || !character) return;
    const detail = input.trim();
    const mod = moderateText(detail);
    if (!mod.allowed) return flash(mod.reason);

    const label = kind === "image" ? "📷 ¿Me mandas una foto" : "🎬 ¿Me mandas un vídeo";
    setMessages((m) => [...m, msg("user", detail ? `${label}? ${detail}` : `${label}?`)]);
    setInput("");
    setPending(kind);
    try {
      const res = await fetch(`/api/venice/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: character.name,
          appearance: character.appearance,
          extra: detail,
          prompt: detail,
          seed: character.portraitSeed,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setMessages((m) => [
        ...m,
        {
          ...msg("assistant", kind === "image" ? "Aquí tienes 📸" : "Te he grabado esto 🎬"),
          kind,
          mediaUrl: data.url,
        },
      ]);
    } catch (e) {
      flash((e as Error).message || "No se pudo generar el contenido.");
    } finally {
      setPending(null);
    }
  }

  function newCharacter() {
    if (confirm(`¿Crear un personaje nuevo? Se borrará la conversación con ${character!.name}.`)) {
      demoStore.reset();
      router.push("/");
    }
  }

  return (
    <main className="flex h-dvh flex-col">
      {/* Cabecera */}
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-white/5 bg-[#0b0710]/80 px-3 py-2.5 backdrop-blur-xl">
        <button onClick={() => router.push("/")} aria-label="Volver" className="rounded-full p-2 text-white/70 hover:bg-white/5">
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
          <p className="text-xs text-white/50">{pending === "text" ? "escribiendo…" : "en línea"}</p>
        </div>
        <DemoBadge />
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
            <p className="text-white/50">Aún nada. Prueba a decir «me llamo…» o «me gusta…».</p>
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
                  <Spinner /> {pending === "image" ? "Preparando foto…" : "Grabando vídeo…"}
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

function msg(role: ChatMessage["role"], content: string): ChatMessage {
  return { id: uid(), role, kind: "text", content, createdAt: new Date().toISOString() };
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

function Bubble({ m }: { m: ChatMessage }) {
  const mine = m.role === "user";
  const time = new Date(m.createdAt).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
  return (
    <div className={`flex animate-rise ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[80%] overflow-hidden text-[15px] leading-relaxed shadow-sm ${
          mine
            ? "rounded-3xl rounded-br-md bg-gradient-to-br from-rose-500 to-fuchsia-600 text-white"
            : "rounded-3xl rounded-bl-md bg-white/[.07] text-white/90"
        }`}
      >
        {m.kind !== "text" && m.mediaUrl && (
          <div className="relative aspect-[4/5] w-60 overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={m.mediaUrl}
              alt=""
              className={`h-full w-full object-cover ${m.kind === "video" ? "animate-kenburns" : ""}`}
            />
            {m.kind === "video" && (
              <>
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/50 backdrop-blur">
                    <svg viewBox="0 0 24 24" className="ml-1 h-6 w-6" fill="white">
                      <path d="M7 4v16l13-8z" />
                    </svg>
                  </span>
                </div>
                <span className="absolute top-2 left-2 rounded-md bg-black/50 px-1.5 py-0.5 text-[10px]">Vídeo demo · 0:05</span>
              </>
            )}
          </div>
        )}
        <div className="px-4 py-2.5">
          <p className="whitespace-pre-wrap">{m.content}</p>
          <p className={`mt-0.5 text-right text-[10px] ${mine ? "text-white/70" : "text-white/40"}`}>{time}</p>
        </div>
      </div>
    </div>
  );
}
