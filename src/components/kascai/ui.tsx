import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

/** Estilos de botón del sistema Kascai (para enlaces y botones). */
export const btn = {
  base: "inline-flex items-center justify-center gap-2 rounded-full font-semibold transition active:scale-[.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-50",
  primary: "bg-ink text-paper hover:bg-ink/90",
  brand: "bg-brand text-paper shadow-lift hover:bg-brand-deep",
  ghost: "border border-line bg-paper text-ink hover:bg-cream-2",
  size: { md: "h-11 px-5 text-[15px]", lg: "h-13 px-7 text-base" },
};

type ButtonLinkProps = ComponentProps<typeof Link> & { variant?: "primary" | "brand" | "ghost"; size?: "md" | "lg" };

export function ButtonLink({ variant = "primary", size = "md", className = "", ...props }: ButtonLinkProps) {
  return <Link {...props} className={`${btn.base} ${btn[variant]} ${btn.size[size]} ${className}`} />;
}

/**
 * Jerarquía tipográfica de la landing pública (solo la landing): titular (h1) > título de sección (h2, SectionHeading)
 * > título de tarjeta o apartado > texto explicativo. Móvil: 22 px bold / 17 px regular con 12 px entre ambos;
 * escritorio (lg, desde 1024 px): 24 px / 18 px; en tablet, con tarjetas en columnas estrechas, se mantiene 22/17. Las preguntas del FAQ van un escalón por debajo del título de tarjeta (19/20 px).
 */
export const landingType = {
  cardTitle: "font-display text-[22px] font-bold leading-tight tracking-tight text-balance lg:text-2xl",
  cardBody: "mt-3 text-[17px] font-normal leading-relaxed text-ink-soft text-pretty lg:text-lg",
  faqQuestion: "text-[19px] font-bold leading-snug lg:text-xl",
};

export function SectionHeading({ eyebrow, title, intro, center = true }: { eyebrow: string; title: ReactNode; intro?: ReactNode; center?: boolean }) {
  return (
    <div className={center ? "mx-auto max-w-2xl text-center" : "max-w-2xl"}>
      <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-brand">{eyebrow}</p>
      <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-balance md:text-[2.6rem] md:leading-[1.1]">{title}</h2>
      {intro && <p className="mt-4 text-[17px] leading-relaxed text-ink-soft text-pretty md:text-lg">{intro}</p>}
    </div>
  );
}

export function Pill({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border border-line bg-paper px-3 py-1 text-[13px] font-medium text-ink-soft ${className}`}>
      {children}
    </span>
  );
}
