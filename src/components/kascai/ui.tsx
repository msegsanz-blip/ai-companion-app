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
 * Jerarquía tipográfica de la landing pública (solo la landing; el titular de la portada va aparte):
 * título de sección («CÓMO FUNCIONA») > subtítulo de sección > título de tarjeta > texto.
 *
 * | Nivel                 | Móvil      | Tablet (md) | Escritorio (lg) |
 * | Título de sección     | 30 px 700  | 34 px       | 40 px           |
 * | Subtítulo de sección  | 23 px 600  | 26 px       | 30 px           |
 * | Texto de sección      | 17 px 400  | 17 px       | 18 px           |
 * | Título de tarjeta     | 21 px 700  | 21 px       | 24 px           |
 * | Pregunta del FAQ      | 19 px 700  | 19 px       | 20 px           |
 * | Texto de tarjeta      | 16 px 400  | 16 px       | 17 px           |
 *
 * En tablet las tarjetas van en columnas estrechas: sus tamaños suben solo desde 1024 px.
 * Por debajo de 375 px el título de sección se reduce con el ancho (≈ 25 px a 320) para que «CARACTERÍSTICAS»
 * quepa en una línea sin salirse.
 */
export const landingType = {
  sectionTitle: "font-display text-[min(30px,calc((100vw-2.5rem)*0.0896))] font-bold uppercase leading-[1.1] tracking-[0.04em] text-balance text-brand md:text-[34px] lg:text-[40px]",
  sectionSubtitle: "font-display text-[23px] font-semibold leading-snug tracking-tight text-balance md:text-[26px] lg:text-[30px]",
  sectionText: "text-[17px] font-normal leading-relaxed text-ink-soft text-pretty lg:text-lg",
  cardTitle: "font-display text-[21px] font-bold leading-tight tracking-tight text-balance lg:text-2xl",
  cardBody: "mt-3 text-base font-normal leading-relaxed text-ink-soft text-pretty lg:text-[17px]",
  faqQuestion: "text-[19px] font-bold leading-snug lg:text-xl",
};

export function SectionHeading({ eyebrow, title, intro, center = true }: { eyebrow: string; title: ReactNode; intro?: ReactNode; center?: boolean }) {
  return (
    <div className={center ? "mx-auto max-w-2xl text-center" : "max-w-2xl"}>
      <p className={landingType.sectionTitle}>{eyebrow}</p>
      <h2 className={`mt-3 ${landingType.sectionSubtitle}`}>{title}</h2>
      {intro && <p className={`mt-4 ${landingType.sectionText}`}>{intro}</p>}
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
