import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSupabaseServerClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { authProviders, otpResendSeconds } from "@/lib/auth/config";
import { AccessForm } from "./access-form";

const ERRORS: Record<string, string> = {
  oauth: "No se ha podido iniciar sesión con Google. Inténtalo de nuevo o usa tu correo.",
  provider: "Ese método de acceso todavía no está disponible.",
  terms: "Acepta los términos y la política de privacidad para continuar.",
};

/**
 * Pantalla de acceso y registro (mismo flujo sin contraseñas: código por correo o Google). «?modo=entrar» y
 * «?modo=registro» (botones «Iniciar sesión» y «Registrarse» de la cabecera de inicio) solo adaptan los textos a la
 * acción elegida. Con sesión válida no se vuelve a pedir: se continúa directamente.
 */
export default function AccessPage({ searchParams }: PageProps<"/acceder">) {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-dvh items-center justify-center">
          <span role="status" aria-label="Cargando" className="h-7 w-7 animate-spin rounded-full border-2 border-brand border-t-transparent" />
        </main>
      }
    >
      <AccessGate searchParams={searchParams} />
    </Suspense>
  );
}

async function AccessGate({ searchParams }: { searchParams: PageProps<"/acceder">["searchParams"] }) {
  const { error, sesion, cuenta, modo } = await searchParams;
  const enabled = isSupabaseConfigured();
  if (enabled) {
    const supabase = await getSupabaseServerClient();
    const { data } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
    if (data.user) redirect("/auth/continue");
  }
  return (
    <AccessForm
      enabled={enabled}
      mode={modo === "registro" ? "signup" : modo === "entrar" ? "login" : null}
      providers={authProviders()}
      resendSeconds={otpResendSeconds()}
      initialError={typeof error === "string" ? (ERRORS[error] ?? null) : null}
      notice={
        cuenta === "eliminada"
          ? "Tu cuenta se ha eliminado definitivamente. Si quieres, puedes registrarte de nuevo y empezar desde cero."
          : sesion === "cerrada"
            ? "Has cerrado sesión. Tu pareja y vuestras conversaciones siguen guardadas en tu cuenta."
            : null
      }
    />
  );
}
