"use client";

import { IDENTITIES, type PartnerIdentity } from "@/lib/voice/catalog";

/**
 * Campo «Identidad» de la pareja: tres opciones visibles (sin desplegable), como grupo de radio nativo para que funcione
 * con teclado (flechas) y lectores de pantalla. La identidad la elige siempre el usuario: nunca se deduce del nombre,
 * la descripción ni el retrato.
 */
export function IdentityPicker({
  value,
  onChange,
  name,
  required = false,
  size = "lg",
  hint,
}: {
  value: PartnerIdentity | null;
  onChange: (v: PartnerIdentity) => void;
  /** Nombre del grupo de radio (único en la página). */
  name: string;
  required?: boolean;
  size?: "md" | "lg";
  hint?: string;
}) {
  const height = size === "lg" ? "h-12 rounded-2xl" : "h-11 rounded-xl";
  return (
    <fieldset>
      <legend className={`${size === "lg" ? "mb-2" : "mb-1"} text-sm font-semibold`}>
        Identidad
        {required && (
          <span className="font-normal text-ink-soft">
            {" "}
            <span aria-hidden>*</span>
            <span className="sr-only">(obligatorio)</span>
          </span>
        )}
      </legend>
      <div className="grid grid-cols-3 gap-2">
        {IDENTITIES.map((opt) => {
          const checked = value === opt.id;
          return (
            <label
              key={opt.id}
              className={`relative flex ${height} cursor-pointer items-center justify-center border px-1 text-center text-sm font-semibold leading-tight transition has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand ${
                checked ? "border-brand bg-brand-soft text-brand-deep" : "border-line bg-paper text-ink hover:bg-cream-2"
              }`}
            >
              <input
                type="radio"
                name={name}
                value={opt.id}
                checked={checked}
                required={required}
                onChange={() => onChange(opt.id)}
                className="sr-only"
              />
              {opt.label}
            </label>
          );
        })}
      </div>
      {hint && <p className="mt-1.5 text-xs text-ink-soft">{hint}</p>}
    </fieldset>
  );
}
