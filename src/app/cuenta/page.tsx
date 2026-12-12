"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { KascaiLogo } from "@/components/kascai/brand";
import { Icon } from "@/components/kascai/icons";
import { AccountMenu } from "@/components/kascai/account-menu";
import { btn } from "@/components/kascai/ui";

const PHRASE = "ELIMINAR";
const providerLabel = (p: string) => (p === "google" ? "Google" : p === "apple" ? "Apple" : p === "email" ? "correo electrónico" : p);

/** Perfil → Configuración → Eliminar cuenta. El navegador solo confirma: qué cuenta se borra lo decide la sesión en el servidor. */
export default function AccountPage() {
  const [account, setAccount] = useState<{ email: string | null; providers: string[] } | null>(null);
  const [open, setOpen] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Uso automático de créditos para notas de voz (autorización única, se puede retirar aquí).
  const [voiceAuto, setVoiceAuto] = useState<boolean | null>(null);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/billing/summary", { cache: "no-store" })
      .then(async (res) => (res.ok ? setVoiceAuto((await res.json())?.voiceAutoCredits === true) : undefined))
      .catch(() => undefined);
  }, []);

  async function toggleVoiceAuto(enabled: boolean) {
    setVoiceBusy(true);
    setVoiceError(null);
    try {
      const res = await fetch("/api/account/voice-credits", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error ?? "No se pudo guardar. Inténtalo de nuevo.");
      setVoiceAuto(d?.enabled === true);
    } catch (e) {
      setVoiceError(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setVoiceBusy(false);
    }
  }

  useEffect(() => {
    fetch("/api/auth/me", { cache: "no-store" })
      .then(async (res) => {
        if (res.status === 401) return void window.location.replace("/acceder?next=/cuenta");
        const d = await res.json();
        if (d?.mode === "supabase") setAccount({ email: d.email, providers: d.providers ?? [] });
      })
      .catch(() => setError("No se pudo cargar tu cuenta."));
  }, []);

  const canDelete = understood && typed.trim() === PHRASE && !busy;

  async function remove() {
    if (!canDelete) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: PHRASE }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error ?? "No se pudo eliminar la cuenta. Inténtalo de nuevo.");
      // Restos locales del modo sin cuentas (si los hubiera) y vuelta al registro.
      try {
        indexedDB.deleteDatabase("alma");
      } catch {}
      window.location.replace(d?.next ?? "/acceder?cuenta=eliminada");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo eliminar la cuenta.");
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh bg-cream text-ink">
      <header className="border-b border-line/70 bg-cream/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-5">
          <KascaiLogo />
          <div className="flex items-center gap-2">
            <Link href="/chat" className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>Ir al chat</Link>
            <AccountMenu />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 pb-16 pt-8 md:pt-12">
        <h1 className="font-display text-3xl font-bold tracking-tight md:text-4xl">Perfil y configuración</h1>

        <section className="mt-6 rounded-[1.75rem] border border-line bg-paper p-6 shadow-soft">
          <h2 className="text-lg font-semibold">Tu cuenta</h2>
          <p className="mt-2 text-sm text-ink-soft">
            {account ? (
              <>
                Has entrado como <span className="font-semibold text-ink">{account.email ?? "tu cuenta"}</span>
                {account.providers.length > 0 && <> con {account.providers.map(providerLabel).join(" y ")}</>}.
              </>
            ) : (
              "Cargando…"
            )}
          </p>
          <p className="mt-3 text-sm text-ink-soft">
            Tu plan, tus créditos y tus movimientos están en <Link href="/planes" className="font-semibold text-ink underline">Planes y créditos</Link>.
          </p>
        </section>

        {voiceAuto !== null && (
          <section aria-labelledby="voz" className="mt-6 rounded-[1.75rem] border border-line bg-paper p-6 shadow-soft">
            <h2 id="voz" className="text-lg font-semibold">Notas de voz con créditos</h2>
            <label className="mt-3 flex items-start gap-3 text-sm text-ink-soft">
              <input
                type="checkbox"
                className="mt-0.5 h-5 w-5 shrink-0 accent-brand"
                checked={voiceAuto}
                disabled={voiceBusy}
                onChange={(e) => toggleVoiceAuto(e.target.checked)}
              />
              <span>
                Cuando tu plan no incluya más notas de voz, usar mis créditos para que tu pareja te responda con su voz:{" "}
                1 crédito por nota y 2 si es larga. Sin confirmar cada nota. Si una nota falla, no se descuenta nada.
              </span>
            </label>
            {voiceError && <p role="alert" className="mt-2 text-sm text-brand-deep">{voiceError}</p>}
          </section>
        )}

        <section aria-labelledby="borrar" className="mt-6 rounded-[1.75rem] border border-brand/30 bg-paper p-6 shadow-soft">
          <h2 id="borrar" className="flex items-center gap-2 text-lg font-semibold text-brand-deep">
            <Icon name="alert" className="h-5 w-5" /> Eliminar cuenta
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">
            Elimina tu cuenta de forma <strong className="text-ink">definitiva e irreversible</strong>. No se puede deshacer ni recuperar.
          </p>

          {!open ? (
            <button type="button" onClick={() => setOpen(true)} className={`${btn.base} ${btn.ghost} ${btn.size.md} mt-5 text-brand-deep`}>
              Quiero eliminar mi cuenta
            </button>
          ) : (
            <div className="mt-5 space-y-5 text-sm leading-relaxed">
              <div>
                <h3 className="font-semibold text-ink">Se borrará para siempre</h3>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-soft">
                  <li>Tu acceso: la cuenta de correo o Google con la que entras en Kascai.</li>
                  <li>Tu pareja IA, su retrato, su voz y su configuración.</li>
                  <li>Todas las conversaciones, mensajes y la memoria de tu pareja.</li>
                  <li>Todas las fotos, vídeos y notas de voz, incluidas las bloqueadas y las desbloqueadas.</li>
                  <li>Tus créditos (también los no gastados), las reservas en curso, tus límites y tus preferencias.</li>
                  <li>Tus aceptaciones de condiciones y tus datos de perfil.</li>
                </ul>
              </div>
              <div>
                <h3 className="font-semibold text-ink">Suscripción y pagos</h3>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-soft">
                  <li>Si tienes una suscripción, se cancela en el momento y no se renovará. No se generan cargos nuevos.</li>
                  <li>Los créditos no gastados y el periodo de suscripción en curso se pierden; la eliminación no genera reembolsos automáticos.</li>
                  <li>Borramos tu ficha de cliente en nuestro proveedor de pagos (Stripe) y tus métodos de pago guardados.</li>
                </ul>
              </div>
              <div className="rounded-2xl border border-line bg-cream-2 px-4 py-3">
                <h3 className="font-semibold text-ink">Qué se conserva y por qué</h3>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-soft">
                  <li>
                    El registro contable de cada pago (importe, moneda, fecha, plan o paquete, estado y referencia del pago), sin tu correo ni ningún dato que
                    te identifique en Kascai, durante el plazo que exige la normativa fiscal y mercantil.
                  </li>
                  <li>
                    Stripe conserva por su cuenta los registros de los cobros y facturas que la ley le obliga a guardar; Kascai no puede borrarlos. Puedes
                    ejercer tus derechos directamente ante Stripe.
                  </li>
                  <li>Estadísticas anónimas de moderación (tipo de aviso y fecha), sin tu usuario ni el texto.</li>
                </ul>
              </div>
              <p className="text-ink-soft">
                Después podrás registrarte de nuevo con el mismo correo o la misma cuenta de Google, pero empezarás desde cero.
              </p>

              <label className="flex items-start gap-3">
                <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="mt-1 h-4 w-4 accent-brand" />
                <span className="text-ink">Entiendo que la eliminación es definitiva y que perderé mi pareja, mis conversaciones, mi contenido y mis créditos.</span>
              </label>
              <label className="block">
                <span className="text-ink">
                  Para confirmar, escribe <strong>{PHRASE}</strong>
                </span>
                <input
                  type="text"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  className="mt-2 block h-11 w-full max-w-xs rounded-xl border border-line bg-paper px-3 text-ink focus:border-brand focus:outline-none"
                  aria-describedby="borrar"
                />
              </label>

              {error && <p role="alert" className="rounded-2xl border border-brand/30 bg-brand-soft px-4 py-3 text-brand-deep">{error}</p>}

              <div className="flex flex-wrap gap-3">
                <button type="button" disabled={!canDelete} onClick={() => void remove()} className={`${btn.base} ${btn.brand} ${btn.size.md}`}>
                  {busy ? "Eliminando tu cuenta…" : "Eliminar mi cuenta definitivamente"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setOpen(false);
                    setUnderstood(false);
                    setTyped("");
                    setError(null);
                  }}
                  className={`${btn.base} ${btn.ghost} ${btn.size.md}`}
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
