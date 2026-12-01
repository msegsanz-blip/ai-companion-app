"use client";

import { useState } from "react";
import { KascaiLogo } from "@/components/kascai/brand";
import { btn } from "@/components/kascai/ui";

export default function AgeGatePage() {
  const [birthdate, setBirthdate] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptRules, setAcceptRules] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const res = await fetch("/api/verificar-edad", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ birthdate, acceptTerms, acceptRules }),
    });
    if (res.ok) {
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.replace(next?.startsWith("/") && !next.startsWith("//") ? next : "/");
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (data.error === "underage") {
      window.location.replace("/bloqueado");
      return;
    }
    setError(data.error ?? "No se pudo verificar tu edad.");
    setLoading(false);
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-6 py-10">
      <KascaiLogo href={null} className="mb-10" />
      <div className="animate-rise">
        <div className="mb-6 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-soft text-xl font-bold text-brand-deep">
          18+
        </div>
        <h1 className="font-display text-3xl font-bold leading-tight tracking-tight">Contenido solo para adultos</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-ink-soft">
          Esta aplicación ofrece conversaciones con personajes ficticios generados por IA y puede incluir temas para
          adultos. Para continuar debes confirmar que eres mayor de edad.
        </p>
      </div>

      <form onSubmit={submit} className="mt-8 space-y-5">
        <label className="block">
          <span className="mb-2 block text-sm font-medium text-ink">Fecha de nacimiento</span>
          <input
            type="date"
            required
            value={birthdate}
            onChange={(e) => setBirthdate(e.target.value)}
            className="h-12 w-full rounded-2xl border border-line bg-paper px-4 text-ink outline-none focus:border-brand"
          />
        </label>

        <Check checked={acceptTerms} onChange={setAcceptTerms}>
          Tengo 18 años o más (o la mayoría de edad legal en mi país) y acepto los términos de uso y la política de
          privacidad.
        </Check>
        <Check checked={acceptRules} onChange={setAcceptRules}>
          Entiendo que los personajes son ficticios y adultos, y que está prohibido cualquier contenido con menores,
          no consentido, de personas reales o ilegal. Las infracciones conllevan el cierre de la cuenta.
        </Check>

        {error && (
          <p role="alert" className="rounded-2xl border border-brand/30 bg-brand-soft px-4 py-3 text-sm text-brand-deep">
            {error}
          </p>
        )}

        <button type="submit" disabled={loading || !birthdate || !acceptTerms || !acceptRules} className={`${btn.base} ${btn.brand} ${btn.size.lg} w-full`}>
          {loading ? "Comprobando…" : "Entrar"}
        </button>
        <p className="text-center text-xs text-ink-soft">
          Verificación provisional por autodeclaración. Antes del lanzamiento se usará un proveedor de verificación de edad
          certificado.
        </p>
      </form>
    </main>
  );
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer gap-3 rounded-2xl border border-line bg-paper p-4 text-sm leading-relaxed text-ink-soft">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--brand)]"
      />
      <span>{children}</span>
    </label>
  );
}
