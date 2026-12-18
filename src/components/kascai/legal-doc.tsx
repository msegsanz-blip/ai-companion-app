import Link from "next/link";
import type { ReactNode } from "react";
import type { LegalBlock, LegalDoc } from "@/lib/legal/types";

const TOKEN = /\[\[pendiente: ([^\]]+)\]\]|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;

/** Texto con el marcado mínimo de los documentos legales: **negrita**, [enlace](destino) y [[pendiente: dato]]. */
export function LegalInline({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = m.index;
    if (m[1]) {
      out.push(
        <mark key={key} data-pending className="rounded bg-amber-100 px-1 text-amber-900">
          Pendiente: {m[1]}
        </mark>,
      );
    } else if (m[2]) {
      out.push(
        <strong key={key} className="font-semibold text-ink">
          {m[2]}
        </strong>,
      );
    } else {
      const [label, href] = [m[3], m[4]];
      const cls = "font-medium text-brand-deep underline underline-offset-2";
      out.push(
        href.startsWith("/") ? (
          <Link key={key} href={href} className={cls}>
            {label}
          </Link>
        ) : (
          <a key={key} href={href} className={cls} {...(href.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
            {label}
          </a>
        ),
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

function Block({ block }: { block: LegalBlock }) {
  if (typeof block === "string")
    return (
      <p>
        <LegalInline text={block} />
      </p>
    );
  if ("list" in block)
    return (
      <ul className="list-disc space-y-2 pl-5 marker:text-brand">
        {block.list.map((item) => (
          <li key={item}>
            <LegalInline text={item} />
          </li>
        ))}
      </ul>
    );
  if ("note" in block)
    return (
      <p className="rounded-2xl border border-line bg-cream-2 p-4 text-sm">
        <LegalInline text={block.note} />
      </p>
    );
  const { head, rows } = block.table;
  return (
    <>
      {/* Móvil: cada fila es una ficha legible sin desplazamiento horizontal. */}
      <div className="space-y-3 md:hidden">
        {rows.map((row) => (
          <dl key={row.join("|")} className="rounded-2xl border border-line bg-paper p-4 text-sm">
            {/* La primera columna es el título de la ficha; las demás llevan su encabezado como etiqueta. */}
            <dt className="font-semibold text-ink">
              <LegalInline text={row[0]} />
            </dt>
            {row.slice(1).map((cell, i) => (
              <dd key={head[i + 1]} className="mt-1.5">
                {row.length > 2 && <span className="block text-xs font-semibold text-ink-soft">{head[i + 1]}</span>}
                <LegalInline text={cell} />
              </dd>
            ))}
          </dl>
        ))}
      </div>
      <div className="hidden overflow-hidden rounded-2xl border border-line md:block">
        <table className="w-full text-left text-sm">
          <thead className="bg-cream-2 text-ink">
            <tr>
              {head.map((h) => (
                <th key={h} scope="col" className="px-4 py-3 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line bg-paper">
            {rows.map((row) => (
              <tr key={row.join("|")} className="align-top">
                {row.map((cell, i) => (
                  <td key={head[i]} className={`px-4 py-3 ${i ? "" : "font-medium text-ink"}`}>
                    <LegalInline text={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Cuerpo de un documento legal: resumen, índice y apartados con anclas. */
export function LegalDocument({ doc }: { doc: LegalDoc }) {
  return (
    <>
      <p className="mt-4 text-lg leading-relaxed text-ink-soft">{doc.summary}</p>
      <nav aria-label="Índice" className="mt-8 rounded-2xl border border-line bg-paper p-5">
        <p className="text-sm font-semibold text-ink">En este documento</p>
        <ol className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {doc.sections.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`} className="inline-flex min-h-8 items-center text-ink-soft hover:text-ink">
                {s.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      {doc.sections.map((s) => (
        <section key={s.id} id={s.id} aria-labelledby={`${s.id}-h`} className="mt-10 scroll-mt-6">
          <h2 id={`${s.id}-h`} className="font-display text-xl font-bold tracking-tight text-ink sm:text-2xl">
            {s.title}
          </h2>
          <div className="mt-4 space-y-4 leading-relaxed text-ink-soft">
            {s.blocks.map((b, i) => (
              <Block key={i} block={b} />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
