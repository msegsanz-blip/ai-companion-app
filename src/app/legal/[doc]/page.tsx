import Link from "next/link";
import { notFound } from "next/navigation";
import { KascaiLogo } from "@/components/kascai/brand";
import { ButtonLink } from "@/components/kascai/ui";

/** Documentos legales de Kascai. Los textos definitivos debe redactarlos o revisarlos un profesional. */
const DOCS = {
  terminos: "Términos de uso",
  privacidad: "Política de privacidad",
  cookies: "Política de cookies",
  contenido: "Normas de contenido",
  contratacion: "Condiciones de contratación",
} as const;

type DocKey = keyof typeof DOCS;

export function generateStaticParams() {
  return Object.keys(DOCS).map((doc) => ({ doc }));
}

/**
 * Plantilla de las páginas legales: título, aviso de estado y navegación entre documentos.
 * Mientras no haya texto definitivo se muestra el aviso «en preparación»; no se inventa contenido legal.
 */
export default async function LegalPage({ params }: PageProps<"/legal/[doc]">) {
  const { doc } = await params;
  if (!(doc in DOCS)) notFound();
  const title = DOCS[doc as DocKey];
  return (
    <div className="min-h-dvh bg-cream">
      <header className="mx-auto flex h-16 max-w-3xl items-center px-5">
        <KascaiLogo />
      </header>
      <main className="mx-auto max-w-3xl px-5 pb-16 pt-8">
        <nav aria-label="Documentos legales" className="-mx-1 mb-8 flex flex-wrap gap-2">
          {(Object.keys(DOCS) as DocKey[]).map((key) => (
            <Link
              key={key}
              href={`/legal/${key}`}
              aria-current={key === doc ? "page" : undefined}
              className={`inline-flex min-h-11 items-center rounded-full border px-4 text-sm ${
                key === doc ? "border-brand bg-brand-soft font-medium text-brand-deep" : "border-line bg-paper text-ink-soft hover:text-ink"
              }`}
            >
              {DOCS[key]}
            </Link>
          ))}
        </nav>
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
