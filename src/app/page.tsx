"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, DemoBadge, Notice, Spinner } from "@/components/ui";
import { demoStore, uid } from "@/lib/demo/store";
import { MAX_APPEARANCE_LENGTH, moderateText } from "@/lib/safety/moderation";

const SUGGESTIONS = [
  "Mujer de unos 30 años, melena ondulada castaña, ojos verdes, sonrisa cálida, estilo urbano elegante",
  "Hombre de unos 35 años, barba corta, pelo oscuro despeinado, mirada tranquila, chaqueta de cuero",
  "Persona adulta andrógina, pelo plateado corto, pecas, gafas redondas, jersey de punto",
];

export default function CreateCharacterPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [appearance, setAppearance] = useState("");
  const [portrait, setPortrait] = useState<string | null>(null);
  const [seed, setSeed] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existing, setExisting] = useState<string | null>(null);

  useEffect(() => {
    const c = demoStore.getCharacter();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hidratación desde localStorage
    if (c) setExisting(c.name);
  }, []);

  const canGenerate = name.trim().length > 0 && appearance.trim().length >= 10;

  async function generate() {
    setError(null);
    const mod = moderateText(`${name} ${appearance}`);
    if (!mod.allowed) return setError(mod.reason);
    setLoading(true);
    try {
      const res = await fetch("/api/venice/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, appearance }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No se pudo generar el retrato.");
      setPortrait(data.url);
      setSeed(data.seed);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  function startChat() {
    if (!portrait) return;
    demoStore.reset();
    demoStore.saveCharacter({
      id: uid(),
      name: name.trim(),
      appearance: appearance.trim(),
      portraitUrl: portrait,
      portraitSeed: seed,
      createdAt: new Date().toISOString(),
    });
    router.push("/chat");
  }

  return (
    <main className="flex flex-1 flex-col px-5 pt-6 pb-safe">
      <header className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="font-display text-2xl font-semibold tracking-tight">Alma</span>
          <DemoBadge />
        </div>
        {existing && (
          <button onClick={() => router.push("/chat")} className="text-sm text-rose-300 hover:text-rose-200">
            Volver con {existing} →
          </button>
        )}
      </header>

      <section className="animate-rise">
        <h1 className="font-display text-[28px] font-semibold leading-tight">Crea a tu compañía</h1>
        <p className="mt-2 text-[15px] text-white/60">Dale un nombre y describe cómo es. Nosotros le damos rostro.</p>
      </section>

      {/* Retrato */}
      <div className="relative mx-auto mt-6 aspect-[4/5] w-full max-w-[280px] overflow-hidden rounded-[28px] border border-white/10 bg-white/[.04] shadow-2xl shadow-black/40">
        {portrait ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={portrait} alt={`Retrato de ${name}`} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-white/40">
            <svg viewBox="0 0 24 24" className="h-10 w-10" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9a7 7 0 0 1 14 0" strokeLinecap="round" />
            </svg>
            <span className="text-sm">Aquí aparecerá su retrato</span>
          </div>
        )}
        {loading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/60 backdrop-blur-sm">
            <Spinner className="h-7 w-7 text-rose-300" />
            <span className="text-sm text-white/80">Generando retrato…</span>
          </div>
        )}
        {portrait && !loading && (
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-4">
            <p className="font-display text-xl font-semibold">{name}</p>
          </div>
        )}
      </div>

      {/* Formulario */}
      <div className="mt-6 space-y-4">
        <label className="block">
          <span className="mb-2 block text-sm font-medium text-white/80">Nombre</span>
          <input
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ej. Lucía"
            className="h-12 w-full rounded-2xl border border-white/10 bg-white/5 px-4 outline-none placeholder:text-white/30 focus:border-rose-400/60"
          />
        </label>

        <label className="block">
          <span className="mb-2 flex items-baseline justify-between text-sm font-medium text-white/80">
            Apariencia
            <span className="text-xs font-normal text-white/40">
              {appearance.length}/{MAX_APPEARANCE_LENGTH}
            </span>
          </span>
          <textarea
            value={appearance}
            maxLength={MAX_APPEARANCE_LENGTH}
            onChange={(e) => setAppearance(e.target.value)}
            rows={4}
            placeholder="Describe a un personaje adulto: edad aproximada, pelo, ojos, estilo…"
            className="w-full resize-none rounded-2xl border border-white/10 bg-white/5 px-4 py-3 leading-relaxed outline-none placeholder:text-white/30 focus:border-rose-400/60"
          />
        </label>

        {!appearance && (
          <div className="-mt-1 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                onClick={() => setAppearance(s)}
                className="shrink-0 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white/70 hover:bg-white/10"
              >
                {s.split(",")[0]}…
              </button>
            ))}
          </div>
        )}

        <p className="text-xs leading-relaxed text-white/40">
          Solo personajes ficticios y adultos. No se permiten menores, personas reales ni contenido no consentido.
        </p>

        {error && <Notice>{error}</Notice>}
      </div>

      <div className="mt-auto space-y-3 pt-6">
        {portrait ? (
          <>
            <Button className="w-full" onClick={startChat}>
              Empezar a conversar
            </Button>
            <Button variant="soft" className="w-full" onClick={generate} loading={loading}>
              ↻ Regenerar retrato
            </Button>
          </>
        ) : (
          <Button className="w-full" onClick={generate} loading={loading} disabled={!canGenerate}>
            ✦ Generar retrato
          </Button>
        )}
      </div>
    </main>
  );
}
