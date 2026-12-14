import Link from "next/link";
import { ButtonLink, btn } from "@/components/kascai/ui";

/**
 * Acciones de la cabecera de inicio. Cada variante de la portada es estática (ver src/app/landing.tsx):
 * - Visitante: solo «Iniciar sesión» y «Registrarse», cada uno a su modo de /acceder.
 * - Con sesión: las acciones de siempre («Entrar», que lleva a la app, y «Crear mi pareja»).
 */
export function LandingHeaderActions({ signedIn }: { signedIn: boolean }) {
  if (!signedIn) return <VisitorActions />;
  return (
    <div className="ml-auto flex items-center gap-6">
      <a href="/acceder" className="text-[15px] font-medium text-ink-soft transition hover:text-ink">
        Entrar
      </a>
      <ButtonLink href="/crear" variant="primary">
        Crear mi pareja
      </ButtonLink>
    </div>
  );
}

function VisitorActions() {
  return (
    <div className="ml-auto flex shrink-0 items-center gap-1 min-[360px]:gap-2 sm:gap-3">
      <Link href="/acceder?modo=entrar" className={`${btn.base} ${btn.ghost} h-10 whitespace-nowrap px-2.5 text-xs min-[360px]:px-3.5 min-[360px]:text-sm sm:h-11 sm:px-5 sm:text-[15px]`}>
        Iniciar sesión
      </Link>
      <Link href="/acceder?modo=registro" className={`${btn.base} ${btn.primary} h-10 whitespace-nowrap px-2.5 text-xs min-[360px]:px-3.5 min-[360px]:text-sm sm:h-11 sm:px-5 sm:text-[15px]`}>
        Registrarse
      </Link>
    </div>
  );
}
