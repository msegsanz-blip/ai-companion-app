"use client";

import { useState } from "react";
import { Button, Notice } from "@/components/ui";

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
    <main className="flex flex-1 flex-col justify-center px-6 py-10">
      <div className="animate-rise">
        <div className="mb-6 inline-flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-xl font-bold">
          18+
        </div>
        <h1 className="font-display text-3xl font-semibold leading-tight">Contenido solo para adultos</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-white/65">
          Esta aplicación ofrece conversaciones con personajes ficticios generados por IA y puede incluir temas para
          adultos. Para continuar debes confirmar que eres mayor de edad.
        </p>
      </div>

      <form onSubmit={submit} className="mt-8 space-y-5">
        <label className="block">
          <span className="mb-2 block text-sm font-medium text-white/80">Fecha de nacimiento</span>
          <input
            type="date"
            required
            value={birthdate}
            onChange={(e) => setBirthdate(e.target.value)}
            className="h-12 w-full rounded-2xl border border-white/10 bg-white/5 px-4 text-white outline-none focus:border-rose-400/60"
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

        {error && <Notice>{error}</Notice>}

        <Button type="submit" className="w-full" loading={loading} disabled={!birthdate || !acceptTerms || !acceptRules}>
          Entrar
        </Button>
        <p className="text-center text-xs text-white/40">
          Verificación provisional por autodeclaración. Antes del lanzamiento se usará un proveedor de verificación de edad
          certificado.
        </p>
      </form>
    </main>
  );
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer gap-3 rounded-2xl border border-white/10 bg-white/[.03] p-4 text-sm leading-relaxed text-white/75">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-5 w-5 shrink-0 accent-rose-500"
      />
      <span>{children}</span>
    </label>
  );
}
