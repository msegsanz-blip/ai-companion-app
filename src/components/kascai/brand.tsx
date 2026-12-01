import Link from "next/link";

/** Logotipo tipográfico provisional de Kascai. */
export function KascaiLogo({ className = "", href = "/" }: { className?: string; href?: string | null }) {
  const mark = (
    <span className={`inline-flex items-baseline font-display text-[1.35rem] font-extrabold tracking-[-0.04em] text-ink ${className}`}>
      kascai
      <span aria-hidden className="ml-0.5 inline-block h-[0.42em] w-[0.42em] rounded-full bg-brand" />
    </span>
  );
  return href ? (
    <Link href={href} aria-label="Kascai, inicio" className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand">
      {mark}
    </Link>
  ) : (
    mark
  );
}
