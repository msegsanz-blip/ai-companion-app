"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Notice, Spinner } from "@/components/ui";
import { api, ApiError, type CompanionResponse } from "@/lib/client/api";
import { localStore } from "@/lib/client/local-store";
import { MAX_APPEARANCE_LENGTH, moderateText } from "@/lib/safety/moderation";

type Portrait = { image: string; token: string; blurred: boolean; for: string };

export default function CreateCharacterPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [appearance, setAppearance] = useState("");
  const [portrait, setPortrait] = useState<Portrait | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existing, setExisting] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api<CompanionResponse>("/api/companion");
        const state = res.mode === "local" ? await localStore.load() : res.state;
        if (!cancelled && state) setExisting(state.character.name);
      } catch {
        /* sin personaje previo */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const canGenerate = name.trim().length > 0 && appearance.trim().length >= 10;
  const key = `${name.trim()}\n${appearance.trim()}`;
  // La firma del retrato está ligada al nombre y la descripción con que se generó.
  const stale = portrait !== null && portrait.for !== key;

  async function generate() {
    setError(null);
    const mod = moderateText(`${name} ${appearance}`);
    if (!mod.allowed) return setError(mod.reason);
    setLoading(true);
    try {
      const res = await api<Omit<Portrait, "for">>("/api/companion/portrait", { body: { name, appearance } });
      setPortrait({ ...res, for: key });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "No se pudo generar el retrato.");
    } finally {
      setLoading(false);
    }
  }

  async function startChat() {
    if (!portrait) return;
    setError(null);
    setSaving(true);
    try {
      const body = { name: name.trim(), appearance: appearance.trim(), portrait: portrait.image, token: portrait.token };
      const res = await api<CompanionResponse>("/api/companion", { body });
      if (res.mode === "local") {
        await localStore.saveCharacter({
          id: crypto.randomUUID(),
          name: body.name,
          appearance: body.appearance,
          portraitUrl: portrait.image,
          portraitToken: portrait.token,
          createdAt: new Date().toISOString(),
        });
      }
      router.push("/chat");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "No se pudo guardar el personaje.");
      setSaving(false);
    }
  }

  return (
    <main className="flex flex-1 flex-col px-5 pt-6 pb-safe">
      <header className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="font-display text-2xl font-semibold tracking-tight">Kascai</span>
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
          <img src={portrait.image} alt={`Retrato de ${name}`} className="h-full w-full object-cover" />
        ) : (
          <div className={`flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-white/40 ${loading ? "invisible" : ""}`}>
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
            <span className="text-xs text-white/50">Puede tardar hasta un minuto</span>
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

        <p className="text-xs leading-relaxed text-white/40">
          Solo personajes ficticios y adultos. No se permiten menores, personas reales ni contenido no consentido.
        </p>

        {portrait?.blurred && (
          <Notice tone="info">Venice ha difuminado la imagen por su filtro de contenido adulto. Prueba a regenerarla.</Notice>
        )}
        {portrait && stale && (
          <Notice tone="info">Has cambiado el nombre o la descripción: regenera el retrato para continuar.</Notice>
        )}
        {error && <Notice>{error}</Notice>}
      </div>

      <div className="mt-auto space-y-3 pt-6">
        {portrait ? (
          <>
            <Button className="w-full" onClick={startChat} loading={saving} disabled={loading || stale}>
              Empezar a conversar
            </Button>
            <Button variant="soft" className="w-full" onClick={generate} loading={loading} disabled={saving || !canGenerate}>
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
