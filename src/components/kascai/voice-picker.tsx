"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/kascai/icons";
import { IDENTITIES, type PartnerIdentity, type VoiceProfile, voiceSample, voicesFor } from "@/lib/voice/catalog";

type PlayState = "loading" | "playing" | "paused";

/**
 * Cuatro tarjetas de voz para una identidad: nombre descriptivo, botón «Escuchar» e indicador de selección.
 * La selección es un grupo de radio nativo (teclado y lectores de pantalla); el botón de cada tarjeta es independiente.
 * Las muestras son archivos estáticos (public/voices/): escucharlas no consume créditos ni llama al proveedor.
 * Un único elemento de audio para todas las tarjetas: empezar una muestra detiene la anterior. Nunca hay reproducción
 * automática: el audio se crea y se reproduce dentro del gesto del usuario (requisito de Safari en iPhone).
 * Móntalo con `key={identity}`: al cambiar de identidad se desmonta y la muestra que sonase se detiene.
 * `identity` null (parejas anteriores a la identidad, que ya no se puede cambiar): se muestran las voces de los tres
 * grupos, cada uno con su título, en un único grupo de radio.
 */
export function VoicePicker({
  identity,
  value,
  onChange,
  name,
}: {
  identity: PartnerIdentity | null;
  value: string | null;
  onChange: (voiceId: string) => void;
  /** Nombre del grupo de radio (único en la página). */
  name: string;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playingIdRef = useRef<string | null>(null);
  const [current, setCurrent] = useState<{ id: string; state: PlayState } | null>(null);
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const groups = identity
    ? [{ id: identity, label: null as string | null, voices: voicesFor(identity) }]
    : IDENTITIES.map((i) => ({ id: i.id, label: i.label as string | null, voices: voicesFor(i.id) }));
  const voices = groups.flatMap((g) => g.voices);

  const markFailed = (id: string) => {
    setFailed((s) => new Set(s).add(id));
    setCurrent((c) => (c?.id === id ? null : c));
  };

  // Al desmontar (o cerrar la edición) se detiene cualquier muestra.
  useEffect(
    () => () => {
      const a = audioRef.current;
      if (a) {
        a.pause();
        a.removeAttribute("src");
        a.load();
      }
    },
    [],
  );

  function audio() {
    if (audioRef.current) return audioRef.current;
    const a = new Audio();
    a.preload = "none";
    const set = (state: PlayState | null) => {
      const id = playingIdRef.current;
      if (!id) return;
      setCurrent(state ? { id, state } : null);
    };
    a.addEventListener("playing", () => set("playing"));
    a.addEventListener("waiting", () => set("loading"));
    // Al cambiar de muestra, la pausa de la anterior llega cuando la nueva ya está pedida: solo cuenta si sigue en pausa.
    a.addEventListener("pause", () => {
      if (a.paused && !a.ended) set("paused");
    });
    a.addEventListener("ended", () => {
      set(null);
      playingIdRef.current = null;
    });
    a.addEventListener("error", () => {
      const id = playingIdRef.current;
      if (id && a.error) markFailed(id);
    });
    audioRef.current = a;
    return a;
  }

  function toggle(v: VoiceProfile) {
    const a = audio();
    if (current?.id === v.id && current.state !== "paused") {
      a.pause();
      return;
    }
    if (current?.id === v.id && current.state === "paused") {
      a.play().catch(() => markFailed(v.id));
      return;
    }
    a.pause();
    playingIdRef.current = v.id;
    setFailed((s) => {
      if (!s.has(v.id)) return s;
      const n = new Set(s);
      n.delete(v.id);
      return n;
    });
    setCurrent({ id: v.id, state: "loading" });
    a.src = voiceSample(v);
    a.play().catch((e: unknown) => {
      // AbortError: otra muestra ha sustituido a esta antes de empezar (no es un fallo).
      if (e instanceof DOMException && e.name === "AbortError") return;
      if (playingIdRef.current === v.id) markFailed(v.id);
    });
  }

  const status = current
    ? `${current.state === "loading" ? "Cargando" : current.state === "playing" ? "Reproduciendo" : "En pausa"}: muestra de la voz ${voices.find((v) => v.id === current.id)?.label ?? ""}`
    : "";

  return (
    <fieldset>
      <legend className="mb-1 text-sm font-semibold">Voz</legend>
      <p className="mb-2 text-xs text-ink-soft">Escucha las muestras y elige una. Se usará en sus próximas notas de voz; las anteriores no cambian.</p>
      {groups.map((g) => (
        <div key={g.id} className={g.label ? "mt-3 first-of-type:mt-0" : undefined}>
          {g.label && <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-soft">{g.label}</p>}
          <ul className="grid gap-2 sm:grid-cols-2">
            {g.voices.map((v) => {
              const selected = value === v.id;
              const state = current?.id === v.id ? current.state : null;
              const error = failed.has(v.id);
              const action = state === "playing" || state === "loading" ? "Pausar" : state === "paused" ? "Reanudar" : "Escuchar";
              return (
                <li
                  key={v.id}
                  data-voice={v.id}
                  className={`flex items-center gap-2 rounded-2xl border p-2 pl-3 transition ${selected ? "border-brand bg-brand-soft/60" : "border-line bg-paper"}`}
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-xl py-1 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand">
                    <input type="radio" name={name} value={v.id} checked={selected} onChange={() => onChange(v.id)} className="sr-only" />
                    <span
                      aria-hidden
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${selected ? "border-brand bg-brand text-paper" : "border-line bg-paper"}`}
                    >
                      {selected && <Icon name="check" className="h-3 w-3" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block font-semibold leading-tight">{v.label}</span>
                      {v.description && <span className="block text-xs leading-snug text-ink-soft">{v.description}</span>}
                      {error && (
                        <span className="mt-0.5 flex items-center gap-1 text-xs text-brand-deep">
                          <Icon name="alert" className="h-3.5 w-3.5 shrink-0" />
                          Muestra no disponible
                        </span>
                      )}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => toggle(v)}
                    aria-label={`${action} la muestra de la voz ${v.label}`}
                    className={`flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
                      state ? "border-ink bg-ink text-paper" : "border-line bg-paper text-ink hover:bg-cream-2"
                    }`}
                  >
                    {state === "loading" ? (
                      <span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                    ) : (
                      <Icon name={state === "playing" ? "pause" : "play"} className="h-4 w-4" />
                    )}
                    <span aria-hidden>{action}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      <p className="sr-only" aria-live="polite">
        {status}
      </p>
    </fieldset>
  );
}
