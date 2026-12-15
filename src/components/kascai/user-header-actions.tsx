import Link from "next/link";
import { AccountMenu } from "@/components/kascai/account-menu";
import { btn } from "@/components/kascai/ui";

/**
 * Cabecera de usuario con sesión (portada y páginas internas): solo «Mis parejas» y el icono de perfil.
 * «Mis parejas» lleva a /parejas, que abre directamente el formulario de creación si aún no hay ninguna pareja.
 * Tamaños como los de la cabecera de visitante: caben en una fila desde 320 px.
 */
export function UserHeaderActions({ onBeforeLogout }: { onBeforeLogout?: () => void }) {
  return (
    <div className="ml-auto flex shrink-0 items-center gap-1 min-[360px]:gap-2">
      <Link
        href="/parejas"
        className={`${btn.base} ${btn.ghost} h-10 whitespace-nowrap px-3.5 text-sm sm:h-11 sm:px-5 sm:text-[15px]`}
      >
        Mis parejas
      </Link>
      <AccountMenu onBeforeLogout={onBeforeLogout} />
    </div>
  );
}
