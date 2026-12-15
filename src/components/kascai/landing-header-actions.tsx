import Link from "next/link";
import { btn } from "@/components/kascai/ui";
import { UserHeaderActions } from "@/components/kascai/user-header-actions";

/**
 * Acciones de la cabecera de inicio. Cada variante de la portada es estática (ver src/app/landing.tsx):
 * - Visitante: solo «Iniciar sesión» y «Registrarse», cada uno a su modo de /acceder.
 * - Con sesión: «Mis parejas» y el icono de perfil (como en las páginas internas).
 */
export function LandingHeaderActions({ signedIn }: { signedIn: boolean }) {
  return signedIn ? <UserHeaderActions /> : <VisitorActions />;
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
