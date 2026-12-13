"use client";

import Link from "next/link";
import { KascaiLogo } from "@/components/kascai/brand";
import { btn } from "@/components/kascai/ui";

/** Código de soporte discreto (la referencia del registro del servidor), aparte del mensaje. */
export function SupportCode({ code, className = "" }: { code: string | null | undefined; className?: string }) {
  if (!code) return null;
  return (
    <p className={`text-[11px] text-ink-soft/80 ${className}`} data-testid="support-code">
      Código de soporte: <span className="font-mono select-all">{code}</span>
    </p>
  );
}

/**
 * Pantalla de error con salida (UX-020): cabecera con el logotipo, mensaje humano, «Reintentar» y «Volver al inicio».
 * Nunca muestra códigos HTTP ni datos internos; el código de soporte, si existe, va en pequeño.
 */
export function ErrorScreen({
  title = "No se ha podido cargar esta página",
  message,
  code,
  onRetry,
  homeHref = "/",
  homeLabel = "Volver al inicio",
}: {
  title?: string;
  message: string;
  code?: string | null;
  onRetry?: () => void;
  homeHref?: string;
  homeLabel?: string;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-cream text-ink" data-testid="error-screen">
      <header className="border-b border-line/70 bg-cream/85">
        <div className="mx-auto flex h-16 max-w-5xl items-center px-5">
          <KascaiLogo />
        </div>
      </header>
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-8 py-12 text-center">
        <h1 className="font-display text-2xl font-bold tracking-tight">{title}</h1>
        <p role="alert" className="max-w-md text-ink-soft">
          {message}
        </p>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
          <button type="button" onClick={onRetry ?? (() => window.location.reload())} className={`${btn.base} ${btn.primary} ${btn.size.md}`}>
            Reintentar
          </button>
          <Link href={homeHref} className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
            {homeLabel}
          </Link>
        </div>
        <SupportCode code={code} className="mt-2" />
      </main>
    </div>
  );
}
