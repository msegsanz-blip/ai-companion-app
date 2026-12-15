"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/kascai/icons";
import { forgetPartner } from "@/lib/client/api";

type Account = { email: string | null; providers: string[] };

/** Con cuentas (Supabase configurado al compilar) el icono se dibuja desde el primer fotograma, sin esperar a /api/auth/me. */
const ACCOUNTS = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL);

const providerLabel = (p: string) => (p === "google" ? "Google" : p === "apple" ? "Apple" : p === "email" ? "correo" : p);

/**
 * Menú de la cuenta (solo con cuentas de Supabase): correo con el que se ha entrado y «Cerrar sesión».
 * El panel se dibuja dentro de la cabecera, que crea su propio contexto de apilamiento (backdrop-blur): por eso la
 * CABECERA que lo contiene debe estar por encima del contenido de la página («relative z-20»), o las fotos y tarjetas
 * posicionadas que vienen después lo tapan (prueba: tests/e2e/account-menu-e2e.js).
 * El icono se muestra desde el primer fotograma (sin salto al cargar); el correo llega después. Si la sesión ha caducado,
 * el menú lo dice y ofrece «Iniciar sesión» (las rutas privadas ya llevan a /acceder por sí solas).
 * Cerrar sesión no borra la cuenta, la pareja ni las conversaciones: solo la sesión de este dispositivo.
 */
export function AccountMenu({ onBeforeLogout }: { onBeforeLogout?: () => void }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [expired, setExpired] = useState(false);
  const [local, setLocal] = useState(!ACCOUNTS);
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/me", { cache: "no-store" })
      .then(async (r) => {
        if (cancelled) return;
        if (r.status === 401) return setExpired(true);
        const d = r.ok ? await r.json() : null;
        if (cancelled) return;
        if (d?.mode === "supabase") setAccount({ email: d.email, providers: d.providers ?? [] });
        else if (d?.mode === "local") setLocal(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (local) return null;

  async function logout() {
    setLeaving(true);
    onBeforeLogout?.();
    await fetch("/api/auth/logout", { method: "POST", cache: "no-store" }).catch(() => {});
    try {
      sessionStorage.clear();
    } catch {}
    forgetPartner();
    // Navegación completa: descarta el estado en memoria y la caché del enrutador de esta sesión.
    window.location.replace("/acceder?sesion=cerrada");
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Tu cuenta"
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-cream-2"
      >
        <Icon name="user" />
      </button>
      {open && (
        <div role="menu" aria-label="Tu cuenta" className="absolute right-0 top-12 z-30 w-64 animate-rise rounded-2xl border border-line bg-paper p-2 text-sm shadow-soft">
          {expired ? (
            <>
              <p className="px-3 py-2 text-ink">Tu sesión ha caducado. Vuelve a iniciar sesión para seguir con tus parejas.</p>
              <a role="menuitem" href="/acceder?modo=entrar" className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left font-semibold text-ink hover:bg-cream-2">
                <Icon name="user" className="h-4 w-4 text-brand-deep" />
                Iniciar sesión
              </a>
            </>
          ) : (
            <>
              <div className="px-3 py-2">
                <p className="text-xs text-ink-soft">Has entrado como</p>
                <p className="truncate font-semibold text-ink" title={account?.email ?? undefined}>{account ? (account.email ?? "tu cuenta") : "…"}</p>
                {account && account.providers.length > 0 && (
                  <p className="mt-0.5 text-xs text-ink-soft">con {account.providers.map(providerLabel).join(" y ")}</p>
                )}
              </div>
              <div className="my-1 border-t border-line/70" />
              <a role="menuitem" href="/parejas" className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left font-semibold text-ink hover:bg-cream-2">
                <Icon name="memory" className="h-4 w-4 text-brand-deep" />
                Mis parejas
              </a>
              <a role="menuitem" href="/planes" className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left font-semibold text-ink hover:bg-cream-2">
                <Icon name="heart" className="h-4 w-4 text-brand-deep" />
                Planes y créditos
              </a>
              <a role="menuitem" href="/cuenta" className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left font-semibold text-ink hover:bg-cream-2">
                <Icon name="user" className="h-4 w-4 text-brand-deep" />
                Perfil y configuración
              </a>
              <button
                type="button"
                role="menuitem"
                disabled={leaving}
                onClick={() => void logout()}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left font-semibold text-ink hover:bg-cream-2 disabled:opacity-60"
              >
                <Icon name="logout" className="h-4 w-4 text-brand-deep" />
                {leaving ? "Cerrando sesión…" : "Cerrar sesión"}
              </button>
            </>
          )}
          <p className="px-3 pb-1 pt-1 text-xs leading-relaxed text-ink-soft">Tus parejas y vuestras conversaciones se conservan en tu cuenta.</p>
        </div>
      )}
    </div>
  );
}
