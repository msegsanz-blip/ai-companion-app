"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { KascaiLogo } from "@/components/kascai/brand";
import { btn } from "@/components/kascai/ui";

type Step = "options" | "email" | "code";
type Mode = "login" | "signup" | null;

/** Textos según la acción elegida en la cabecera de inicio; sin modo, los textos generales de siempre. */
const COPY: Record<"login" | "signup" | "both", { title: string; intro: string }> = {
  login: { title: "Inicia sesión", intro: "Sin contraseñas: entra con la misma opción con la que te registraste. Tu pareja y vuestras conversaciones te esperan." },
  signup: { title: "Crea tu cuenta", intro: "Sin contraseñas y gratis para empezar, sin tarjeta. Crea tu cuenta y conoce a tu pareja en un minuto." },
  both: { title: "Entra o crea tu cuenta", intro: "Sin contraseñas. Tu pareja y vuestras conversaciones se guardan en tu cuenta y las recuperas en cualquier dispositivo." },
};

export function AccessForm({
  enabled,
  mode = null,
  providers,
  resendSeconds,
  initialError,
  notice,
}: {
  enabled: boolean;
  mode?: Mode;
  providers: { email: boolean; google: boolean; apple: boolean };
  resendSeconds: number;
  initialError: string | null;
  notice?: string | null;
}) {
  const [step, setStep] = useState<Step>("options");
  const [terms, setTerms] = useState(false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(initialError);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  useEffect(() => {
    if (step === "code") codeRef.current?.focus();
  }, [step]);

  async function post(path: string, body: unknown) {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { ok: res.ok, data: await res.json().catch(() => ({})) };
  }

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy) return;
    if (!terms) return setError("Acepta los términos y la política de privacidad para continuar.");
    setBusy(true);
    setError(null);
    setInfo(null);
    const { ok, data } = await post("/api/auth/otp", { email, acceptTerms: terms });
    setBusy(false);
    if (!ok) {
      if (data.retryAfter) setWait(data.retryAfter);
      return setError(data.error ?? "No se ha podido enviar el código.");
    }
    setWait(data.cooldown ?? resendSeconds);
    setCode("");
    setStep("code");
    setInfo(`Te hemos enviado un código de 6 dígitos a ${email.trim().toLowerCase()}.`);
  }

  async function verify(value = code) {
    if (busy || value.length !== 6) return;
    setBusy(true);
    setError(null);
    const { ok, data } = await post("/api/auth/verify", { email, code: value, acceptTerms: terms });
    if (!ok) {
      setBusy(false);
      setCode("");
      return setError(data.error ?? "No se ha podido comprobar el código.");
    }
    // Solo los dos destinos posibles tras el acceso: nunca el último chat ni un destino recordado.
    window.location.replace(data.next === "/parejas" ? "/parejas" : "/crear");
  }

  function google() {
    if (!terms) return setError("Acepta los términos y la política de privacidad para continuar.");
    setBusy(true);
    // Carga completa a propósito: la ruta redirige fuera de la app (Google) con el verificador PKCE en cookie.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/api/auth/google?terms=1");
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-6 py-10">
      <KascaiLogo className="mb-10" />
      <div className="animate-rise">
        <h1 className="font-display text-3xl font-bold leading-tight tracking-tight">
          {step === "code" ? "Revisa tu correo" : COPY[mode ?? "both"].title}
        </h1>
        <p className="mt-3 text-[15px] leading-relaxed text-ink-soft">
          {step === "code"
            ? "Escribe el código para entrar. Caduca en unos minutos."
            : COPY[mode ?? "both"].intro}
        </p>
      </div>

      {!enabled ? (
        <div className="mt-8 space-y-4">
          <p className="rounded-2xl border border-line bg-paper p-4 text-sm leading-relaxed text-ink-soft">
            El acceso con cuenta estará disponible muy pronto. Mientras tanto, puedes crear tu pareja en este navegador.
          </p>
          <Link href="/crear" className={`${btn.base} ${btn.brand} ${btn.size.lg} w-full`}>
            Continuar sin cuenta
          </Link>
        </div>
      ) : (
        <div className="mt-8 space-y-4">
          {step !== "code" && (
            <label className="flex cursor-pointer gap-3 rounded-2xl border border-line bg-paper p-4 text-sm leading-relaxed text-ink-soft">
              <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--brand)]" />
              <span>
                Acepto los{" "}
                <Link href="/legal/terminos" className="font-medium text-ink underline underline-offset-2">
                  términos de uso
                </Link>
                , la{" "}
                <Link href="/legal/privacidad" className="font-medium text-ink underline underline-offset-2">
                  política de privacidad
                </Link>{" "}
                y las{" "}
                <Link href="/legal/contenido" className="font-medium text-ink underline underline-offset-2">
                  normas de contenido
                </Link>
                .
              </span>
            </label>
          )}

          {step === "options" && (
            <div className="space-y-3">
              {providers.google && (
                <button type="button" onClick={google} disabled={busy} className={`${btn.base} ${btn.ghost} ${btn.size.lg} w-full`}>
                  <GoogleIcon /> Continuar con Google
                </button>
              )}
              <button
                type="button"
                disabled={!providers.apple || busy}
                title={providers.apple ? undefined : "Próximamente"}
                className={`${btn.base} ${btn.ghost} ${btn.size.lg} w-full`}
              >
                <AppleIcon /> {providers.apple ? "Continuar con Apple" : "Apple · próximamente"}
              </button>
              <button type="button" onClick={() => setStep("email")} disabled={busy} className={`${btn.base} ${btn.brand} ${btn.size.lg} w-full`}>
                <MailIcon /> Continuar con correo electrónico
              </button>
            </div>
          )}

          {step === "email" && (
            <form onSubmit={sendCode} className="space-y-3">
              <label className="block">
                <span className="mb-2 block text-sm font-medium text-ink">Tu correo electrónico</span>
                <input
                  type="email"
                  required
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="tu@correo.com"
                  autoComplete="email"
                  inputMode="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="h-12 w-full rounded-2xl border border-line bg-paper px-4 text-ink outline-none focus:border-brand"
                />
              </label>
              <button type="submit" disabled={busy || !email.includes("@") || wait > 0} className={`${btn.base} ${btn.brand} ${btn.size.lg} w-full`}>
                {busy ? "Enviando…" : wait > 0 ? `Espera ${wait} s` : "Enviarme el código"}
              </button>
              <button type="button" onClick={() => setStep("options")} className="w-full text-center text-sm text-ink-soft hover:text-ink">
                ← Otras opciones
              </button>
            </form>
          )}

          {step === "code" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void verify();
              }}
              className="space-y-3"
            >
              <label className="block">
                <span className="mb-2 block text-sm font-medium text-ink">Código de 6 dígitos</span>
                <input
                  ref={codeRef}
                  value={code}
                  onChange={(e) => {
                    const v = e.target.value.replace(/\D/g, "").slice(0, 6);
                    setCode(v);
                    if (v.length === 6) void verify(v);
                  }}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  aria-label="Código de 6 dígitos"
                  placeholder="······"
                  className="h-14 w-full rounded-2xl border border-line bg-paper px-4 text-center font-display text-2xl tracking-[0.5em] text-ink outline-none focus:border-brand"
                />
              </label>
              <button type="submit" disabled={busy || code.length !== 6} className={`${btn.base} ${btn.brand} ${btn.size.lg} w-full`}>
                {busy ? "Comprobando…" : "Entrar"}
              </button>
              <div className="flex items-center justify-between text-sm">
                <button type="button" onClick={() => void sendCode()} disabled={busy || wait > 0} className="font-medium text-brand-deep disabled:text-ink-soft">
                  {wait > 0 ? `Reenviar código en ${wait} s` : "Reenviar código"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStep("email");
                    setError(null);
                    setInfo(null);
                  }}
                  className="text-ink-soft hover:text-ink"
                >
                  Cambiar correo
                </button>
              </div>
            </form>
          )}

          {notice && !info && !error && step === "options" && (
            <p role="status" className="rounded-2xl border border-line bg-cream-2 px-4 py-3 text-sm text-ink">
              {notice}
            </p>
          )}
          {info && !error && (
            <p role="status" className="rounded-2xl border border-line bg-cream-2 px-4 py-3 text-sm text-ink">
              {info} Si no lo ves, revisa la carpeta de spam.
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-2xl border border-brand/30 bg-brand-soft px-4 py-3 text-sm text-brand-deep">
              {error}
            </p>
          )}
        </div>
      )}

      {enabled && mode && step !== "code" && (
        <p className="mt-6 text-center text-sm text-ink-soft">
          {mode === "login" ? "¿Aún no tienes cuenta? " : "¿Ya tienes cuenta? "}
          <Link href={mode === "login" ? "/acceder?modo=registro" : "/acceder?modo=entrar"} className="font-semibold text-ink underline underline-offset-2">
            {mode === "login" ? "Regístrate" : "Inicia sesión"}
          </Link>
        </p>
      )}

      <p className="mt-8 text-center text-xs text-ink-soft">
        Solo para mayores de 18 años. Personajes ficticios generados por IA.{" "}
        <Link href="/legal/privacidad" className="underline underline-offset-2">
          Privacidad
        </Link>
      </p>
    </main>
  );
}

const GoogleIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.63h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.56-5.17 3.56-8.8Z" />
    <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.88-3c-1.08.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.95H1.27v3.1A12 12 0 0 0 12 24Z" />
    <path fill="#FBBC05" d="M5.27 14.29A7.2 7.2 0 0 1 4.9 12c0-.8.14-1.57.37-2.29v-3.1H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.39l4-3.1Z" />
    <path fill="#EA4335" d="M12 4.77c1.77 0 3.35.61 4.6 1.8l3.44-3.44A11.97 11.97 0 0 0 12 0 12 12 0 0 0 1.27 6.61l4 3.1C6.22 6.88 8.87 4.77 12 4.77Z" />
  </svg>
);
const AppleIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="currentColor"
      d="M17.05 20.28c-.98.95-2.05.88-3.08.4-1.09-.5-2.08-.48-3.24 0-1.44.62-2.2.44-3.06-.4C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-.06.03-1.96 1.19-1.94 3.52.02 2.82 2.47 3.77 2.51 3.78-.03.1-.39 1.35-1.51 2.66-.91 1.06-1.86 2.12-3.26 2.15-.72.01-1.2-.2-1.71-.42ZM12.03 7.25c-.15-2.1 1.64-3.84 3.68-3.94.29 2.32-2.07 4.46-3.68 3.94Z"
    />
  </svg>
);
const MailIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="currentColor" d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Zm0 4-8 5-8-5V6l8 5 8-5v2Z" />
  </svg>
);
