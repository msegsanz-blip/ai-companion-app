import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { KascaiLogo } from "@/components/kascai/brand";
import { LegalDocument } from "@/components/kascai/legal-doc";
import { ButtonLink } from "@/components/kascai/ui";
import { companyLine } from "@/lib/legal/company";
import { legalDocument, pendingItems } from "@/lib/legal/documents";
import { LEGAL_DOC_KEYS, LEGAL_TITLES, LEGAL_UPDATED, type LegalDocKey } from "@/lib/legal/types";
import { publicOffer } from "@/lib/server/offer";

const isDoc = (doc: string): doc is LegalDocKey => (LEGAL_DOC_KEYS as readonly string[]).includes(doc);

export function generateStaticParams() {
  return LEGAL_DOC_KEYS.map((doc) => ({ doc }));
}

export async function generateMetadata({ params }: PageProps<"/legal/[doc]">): Promise<Metadata> {
  const { doc } = await params;
  return isDoc(doc) ? { title: `${LEGAL_TITLES[doc]} · Kascai` } : {};
}

/**
 * Documentos legales de Kascai (src/lib/legal). Las condiciones de contratación muestran el catálogo vigente, leído de
 * la misma fuente que la página de planes. Los datos no verificados aparecen como «Pendiente», nunca inventados.
 */
export default async function LegalPage({ params }: PageProps<"/legal/[doc]">) {
  const { doc } = await params;
  if (!isDoc(doc)) notFound();
  const content = legalDocument(doc, doc === "contratacion" ? await publicOffer() : null);
  const pending = pendingItems(content);
  return (
    <div className="min-h-dvh bg-cream">
      <header className="mx-auto flex h-16 max-w-3xl items-center px-5">
        <KascaiLogo />
      </header>
      <main className="mx-auto max-w-3xl px-5 pb-16 pt-6">
        <nav aria-label="Documentos legales" className="-mx-5 mb-8 overflow-x-auto px-5 pb-1">
          <ul className="flex gap-2 sm:flex-wrap">
            {LEGAL_DOC_KEYS.map((key) => (
              <li key={key} className="shrink-0">
                <Link
                  href={`/legal/${key}`}
                  aria-current={key === doc ? "page" : undefined}
                  className={`inline-flex min-h-11 items-center rounded-full border px-4 text-sm ${
                    key === doc ? "border-brand bg-brand-soft font-medium text-brand-deep" : "border-line bg-paper text-ink-soft hover:text-ink"
                  }`}
                >
                  {LEGAL_TITLES[key]}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">{content.title}</h1>
        <p className="mt-2 text-sm text-ink-soft">Última actualización: {LEGAL_UPDATED}</p>
        {pending.length > 0 && (
          <p data-testid="legal-pending" className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            Algunos datos de este documento están pendientes de confirmación y aparecen marcados.
          </p>
        )}
        <LegalDocument doc={content} />
        <div className="mt-12 border-t border-line pt-6 text-sm text-ink-soft">
          <p>{companyLine()}</p>
          <ButtonLink href="/" variant="ghost" className="mt-6">
            Volver al inicio
          </ButtonLink>
        </div>
      </main>
    </div>
  );
}
