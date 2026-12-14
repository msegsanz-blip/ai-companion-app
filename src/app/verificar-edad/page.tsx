"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { KascaiLogo } from "@/components/kascai/brand";
import { btn } from "@/components/kascai/ui";
import { MONTHS_ES, birthdateFromParts, yearOptions } from "@/lib/age/birthdate";

/**
 * Puerta de edad: declaración de mayoría de edad (fecha de nacimiento + casilla) y aceptación de las normas
 * de contenido. Es una autodeclaración, no una verificación de identidad. Los términos de uso y la política de
 * privacidad se aceptan una sola vez, al crear la cuenta en /acceder (donde se registra la versión aceptada).
 */
export default function AgeGatePage() {
  const [day, setDay] = useState("");
  const [month, setMonth] = useState("");
  const [year, setYear] = useState("");
  const [declareAdult, setDeclareAdult] = useState(false);
  const [acceptRules, setAcceptRules] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Los años dependen de la fecha actual: se calculan en el navegador, no durante el prerender (año 0 = aún no).
  const currentYear = useSyncExternalStore(noSubscribe, () => new Date().getFullYear(), () => 0);
  const years = currentYear ? yearOptions(new Date(currentYear, 6, 1)) : [];
  // Hasta que la página no está hidratada (año 0) el formulario está inactivo: lo que se eligiera antes se perdería al
  // hidratar (React restablece los controles a su estado vacío) y el botón quedaría desactivado sin explicación.
  const ready = currentYear !== 0;
  const complete = Boolean(day && month && year);
  const birthdate = complete ? birthdateFromParts(day, month, year) : null;
  const invalidDate = complete && !birthdate;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!birthdate || loading) return;
    setError(null);
    setLoading(true);
    const res = await fetch("/api/verificar-edad", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ birthdate, declareAdult, acceptRules }),
    }).catch(() => null);
    if (res?.ok) {
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.replace(next?.startsWith("/") && !next.startsWith("//") ? next : "/");
      return;
    }
    const data = res ? await res.json().catch(() => ({})) : {};
    if (data.error === "underage") {
      window.location.replace("/bloqueado");
      return;
    }
    setError(res ? (data.error ?? "No hemos podido continuar. Inténtalo de nuevo.") : "Sin conexión. Revisa tu red e inténtalo de nuevo.");
    setLoading(false);
  }

  const select =
    "h-12 w-full min-w-0 rounded-2xl border bg-paper px-2 text-base sm:px-3 text-ink outline-none focus:border-brand invalid:text-ink-soft";

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-6 py-10">
      <KascaiLogo href={null} className="mb-8" />
      <div className="animate-rise">
        <div className="mb-5 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-lg font-bold text-brand-deep">
          18+
        </div>
        <h1 className="font-display text-3xl font-bold leading-tight tracking-tight">Solo para adultos</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-ink-soft">
          Kascai ofrece conversaciones con personajes ficticios generados por IA y puede incluir temas para adultos.
        </p>
      </div>

      <form onSubmit={submit} className="mt-7" noValidate aria-busy={!ready}>
        <fieldset disabled={!ready} className="min-w-0 space-y-4">
        <fieldset>
          <legend className="mb-2 block text-sm font-medium text-ink">Fecha de nacimiento</legend>
          <div className="grid grid-cols-[3.75rem_1fr_4.75rem] gap-1.5 sm:grid-cols-[5rem_1fr_6rem] sm:gap-2">
            <select
              aria-label="Día"
              required
              value={day}
              onChange={(e) => setDay(e.target.value)}
              className={`${select} ${invalidDate ? "border-brand" : "border-line"}`}
            >
              <option value="">Día</option>
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              aria-label="Mes"
              required
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className={`${select} ${invalidDate ? "border-brand" : "border-line"}`}
            >
              <option value="">Mes</option>
              {MONTHS_ES.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
            <select
              aria-label="Año"
              required
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className={`${select} ${invalidDate ? "border-brand" : "border-line"}`}
            >
              <option value="">Año</option>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
          {invalidDate && (
            <p role="alert" className="mt-2 text-sm text-brand-deep">
              Esa fecha no existe. Revisa el día y el mes.
            </p>
          )}
        </fieldset>

        <Check checked={declareAdult} onChange={setDeclareAdult}>
          Declaro que tengo 18 años o más (o la mayoría de edad legal en mi país).
        </Check>
        <Check checked={acceptRules} onChange={setAcceptRules}>
          Acepto las{" "}
          <Link href="/legal/contenido" className="font-medium text-ink underline underline-offset-2">
            normas de contenido
          </Link>
          : los personajes son ficticios y adultos, y está prohibido cualquier contenido con menores, no consentido, de
          personas reales o ilegal.
        </Check>

        {error && (
          <p role="alert" className="rounded-2xl border border-brand/30 bg-brand-soft px-4 py-3 text-sm text-brand-deep">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={loading || !birthdate || !declareAdult || !acceptRules}
          className={`${btn.base} ${btn.brand} ${btn.size.lg} w-full`}
        >
          {loading ? "Comprobando…" : "Continuar"}
        </button>
        <p className="text-center text-xs leading-relaxed text-ink-soft">
          Al crear tu cuenta aceptarás los{" "}
          <Link href="/legal/terminos" className="underline underline-offset-2">
            términos de uso
          </Link>{" "}
          y la{" "}
          <Link href="/legal/privacidad" className="underline underline-offset-2">
            política de privacidad
          </Link>
          .
        </p>
        </fieldset>
      </form>
    </main>
  );
}

const noSubscribe = () => () => {};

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
