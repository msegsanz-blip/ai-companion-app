import { notFound } from "next/navigation";
import { KascaiLogo } from "@/components/kascai/brand";
import { ButtonLink } from "@/components/kascai/ui";

const DOCS = {
  terminos: "Términos de uso",
  privacidad: "Política de privacidad",
  cookies: "Política de cookies",
} as const;

export function generateStaticParams() {
  return Object.keys(DOCS).map((doc) => ({ doc }));
}

/** Páginas legales provisionales: el texto definitivo debe redactarlo un profesional. */
export default async function LegalPage({ params }: PageProps<"/legal/[doc]">) {
  const { doc } = await params;
  const title = DOCS[doc as keyof typeof DOCS];
  if (!title) notFound();
  return (
    <div className="min-h-dvh bg-cream">
      <header className="mx-auto flex h-16 max-w-3xl items-center px-5">
        <KascaiLogo />
      </header>
      <main className="mx-auto max-w-3xl px-5 py-12">
        <h1 className="font-display text-3xl font-bold tracking-tight">{title}</h1>
        <p className="mt-6 rounded-2xl border border-line bg-paper p-6 leading-relaxed text-ink-soft">
          Documento en preparación. Estará disponible antes del lanzamiento de Kascai.
        </p>
        <ButtonLink href="/" variant="ghost" className="mt-8">
          Volver al inicio
        </ButtonLink>
      </main>
    </div>
  );
}
