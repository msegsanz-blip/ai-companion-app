import type { Metadata } from "next";
import Link from "next/link";
import { KascaiLogo } from "@/components/kascai/brand";
import { btn } from "@/components/kascai/ui";

export const metadata: Metadata = { title: "Página no encontrada · Kascai" };

/**
 * 404 en español (UX-021). Estática y sin contenido privado: el proxy la deja ver sin la puerta de edad en las rutas
 * que no existen (UX-031); las rutas privadas siguen protegidas por la puerta de edad y la cuenta.
 */
export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-cream text-ink" data-testid="not-found">
      <header className="border-b border-line/70 bg-cream/85">
        <div className="mx-auto flex h-16 max-w-5xl items-center px-5">
          <KascaiLogo />
        </div>
      </header>
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-8 py-12 text-center">
        <p className="font-display text-6xl font-extrabold tracking-tight text-brand">404</p>
        <h1 className="font-display text-2xl font-bold tracking-tight">Esta página no existe</h1>
        <p className="max-w-md text-ink-soft">Puede que el enlace esté mal escrito o que la página ya no esté disponible.</p>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
          <Link href="/" className={`${btn.base} ${btn.primary} ${btn.size.md}`}>
            Volver al inicio
          </Link>
          <Link href="/parejas" className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
            Ir a Mis parejas
          </Link>
        </div>
      </main>
    </div>
  );
}
