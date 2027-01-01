import type { ReactNode } from "react";
import { Icon } from "@/components/kascai/icons";
import { landingType } from "@/components/kascai/ui";
import { POPULAR_LABEL } from "@/lib/kascai/offer";

/**
 * Tarjeta de plan común a la landing y a /planes (misma jerarquía, etiqueta «Popular» y prestaciones).
 * Sin estado ni efectos: sirve en componentes de servidor y de cliente.
 */
export function PlanCard({
  name,
  price,
  period,
  tagline,
  features,
  popular = false,
  current = false,
  action,
  testId,
  landing = false,
}: {
  name: string;
  price: string;
  period: string;
  tagline?: string;
  features: string[];
  popular?: boolean;
  current?: boolean;
  action: ReactNode;
  testId?: string;
  /** En la landing pública, el nombre del plan sigue su jerarquía (landingType.cardTitle). En la app, como siempre. */
  landing?: boolean;
}) {
  return (
    <article
      data-testid={testId}
      className={`relative flex flex-col rounded-[1.75rem] border bg-paper p-6 sm:p-7 ${popular || current ? "border-brand shadow-lift" : "border-line shadow-soft"}`}
    >
      {(popular || current) && (
        <span className="absolute -top-3 left-6 rounded-full bg-brand px-3 py-1 text-xs font-semibold text-paper sm:left-7">
          {current ? "Tu plan" : POPULAR_LABEL}
        </span>
      )}
      <h3 className={landing ? landingType.cardTitle : "font-display text-xl font-bold"}>{name}</h3>
      {tagline && <p className="mt-1 text-sm text-ink-soft">{tagline}</p>}
      <p className="mt-5 flex items-baseline gap-2">
        <span className="font-display text-4xl font-extrabold tracking-tight">{price}</span>
        <span className="text-sm text-ink-soft">{period}</span>
      </p>
      <ul className="mt-5 flex-1 space-y-2.5 text-[15px]">
        {features.map((f) => (
          <li key={f} className="flex gap-2.5">
            <Icon name="check" className="mt-0.5 h-5 w-5 shrink-0 text-brand" />
            {f}
          </li>
        ))}
      </ul>
      <div className="mt-6">{action}</div>
    </article>
  );
}

/** Frases de presentación de cada plan (texto comercial; los datos salen del catálogo). */
export const PLAN_TAGLINE: Record<string, string> = {
  trial: "Conócela sin compromiso.",
  basic: "Para hablar a diario.",
  premium: "Todo, con más margen.",
};
