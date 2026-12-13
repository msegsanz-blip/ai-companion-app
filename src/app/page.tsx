import Link from "next/link";
import { KascaiLogo } from "@/components/kascai/brand";
import { ChatPreview } from "@/components/kascai/chat-preview";
import { Icon } from "@/components/kascai/icons";
import { ButtonLink, Pill, SectionHeading } from "@/components/kascai/ui";
import { CREDIT_PACKS, CREDIT_PRICES, FAQ, FEATURES, PLANS, STEPS } from "@/lib/kascai/content";

const NAV = [
  { href: "#como-funciona", label: "Cómo funciona" },
  { href: "#caracteristicas", label: "Características" },
  { href: "#planes", label: "Planes" },
  { href: "#faq", label: "FAQ" },
];

export default function Landing() {
  return (
    <div className="min-h-dvh bg-cream text-ink">
      <header className="sticky top-0 z-30 border-b border-line/70 bg-cream/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5">
          <KascaiLogo />
          <nav aria-label="Secciones" className="hidden flex-1 justify-center gap-7 text-[15px] text-ink-soft md:flex">
            {NAV.map((n) => (
              <a key={n.href} href={n.href} className="transition hover:text-ink">
                {n.label}
              </a>
            ))}
          </nav>
          <a href="/acceder" className="ml-auto text-[15px] font-medium text-ink-soft transition hover:text-ink md:ml-0">
            Entrar
          </a>
          <ButtonLink href="/crear" variant="primary">
            Crear mi pareja
          </ButtonLink>
        </div>
        <nav aria-label="Secciones" className="flex gap-5 overflow-x-auto px-5 pb-3 text-sm text-ink-soft [scrollbar-width:none] md:hidden">
          {NAV.map((n) => (
            <a key={n.href} href={n.href} className="shrink-0 transition hover:text-ink">
              {n.label}
            </a>
          ))}
        </nav>
      </header>

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden">
          <div aria-hidden className="absolute inset-x-0 top-0 -z-0 h-[520px] bg-gradient-to-b from-cream-2/70 to-transparent" />
          <div className="relative mx-auto grid max-w-6xl items-center gap-14 px-5 pb-20 pt-12 md:grid-cols-[1.1fr_1fr] md:pb-28 md:pt-20">
            <div className="animate-rise">
              <Pill>
                <span className="h-1.5 w-1.5 rounded-full bg-brand" /> Solo +18 · Personajes ficticios con IA
              </Pill>
              <h1 className="mt-6 font-display text-[2.6rem] font-extrabold leading-[1.03] tracking-[-0.03em] text-balance md:text-[4rem]">
                Tu pareja virtual, <span className="text-brand">a tu manera</span>.
              </h1>
              <p className="mt-5 max-w-[46ch] text-[18px] leading-relaxed text-ink-soft text-pretty">
                Descríbela en una frase, conoce su cara y su voz, y empieza a hablar. Texto, fotos, vídeos y notas de voz con
                alguien que se acuerda de ti.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <ButtonLink href="/crear" variant="brand" size="lg">
                  Crear mi pareja
                </ButtonLink>
                <ButtonLink href="#como-funciona" variant="ghost" size="lg">
                  Ver cómo funciona
                </ButtonLink>
              </div>
              <p className="mt-5 text-sm text-ink-soft">Gratis para empezar. Sin tarjeta.</p>
            </div>
            <ChatPreview />
          </div>
        </section>

        {/* Cómo funciona */}
        <section id="como-funciona" className="scroll-mt-24 border-t border-line/70 bg-paper py-20 md:py-28">
          <div className="mx-auto max-w-6xl px-5">
            <SectionHeading eyebrow="Cómo funciona" title="En un minuto, sin formularios eternos" intro="Una sola pantalla para crearla. Todo lo demás pasa conversando." />
            <ol className="mt-14 grid gap-5 md:grid-cols-3">
              {STEPS.map((s, i) => (
                <li key={s.title} className="rounded-[1.75rem] border border-line bg-cream p-7">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-ink font-display text-sm font-bold text-paper">{i + 1}</span>
                  <h3 className="mt-5 font-display text-xl font-bold tracking-tight">{s.title}</h3>
                  <p className="mt-2 leading-relaxed text-ink-soft">{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Características */}
        <section id="caracteristicas" className="scroll-mt-24 py-20 md:py-28">
          <div className="mx-auto max-w-6xl px-5">
            <SectionHeading
              eyebrow="Características"
              title="Una relación que se siente de verdad"
              intro="Habla como hablarías con cualquiera: con mensajes, fotos y audios. Kascai se encarga de que siempre sea la misma persona."
            />
            <ul className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((f) => (
                <li key={f.title} className="rounded-[1.75rem] border border-line bg-paper p-7 shadow-soft">
                  <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-soft text-brand-deep">
                    <Icon name={f.icon} />
                  </span>
                  <h3 className="mt-5 font-display text-lg font-bold tracking-tight">{f.title}</h3>
                  <p className="mt-2 leading-relaxed text-ink-soft">{f.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Planes (visual, sin pasarela de pago) */}
        <section id="planes" className="scroll-mt-24 border-y border-line/70 bg-cream-2/50 py-20 md:py-28">
          <div className="mx-auto max-w-6xl px-5">
            <SectionHeading eyebrow="Planes" title="Empieza gratis y sube cuando quieras" intro="Precios provisionales: los pagos todavía no están disponibles." />
            <div className="mt-14 grid gap-5 lg:grid-cols-3">
              {PLANS.map((p) => (
                <article
                  key={p.id}
                  className={`relative flex flex-col rounded-[1.75rem] border p-7 ${p.highlight ? "border-brand bg-paper shadow-lift" : "border-line bg-paper"}`}
                >
                  {p.highlight && (
                    <span className="absolute -top-3 left-7 rounded-full bg-brand px-3 py-1 text-xs font-semibold text-paper">Más elegido</span>
                  )}
                  <h3 className="font-display text-xl font-bold">{p.name}</h3>
                  <p className="mt-1 text-sm text-ink-soft">{p.tagline}</p>
                  <p className="mt-6 flex items-baseline gap-2">
                    <span className="font-display text-4xl font-extrabold tracking-tight">{p.price}</span>
                    <span className="text-sm text-ink-soft">{p.period}</span>
                  </p>
                  <ul className="mt-6 flex-1 space-y-3 text-[15px]">
                    {p.features.map((f) => (
                      <li key={f.label} className={`flex gap-3 ${f.included ? "" : "text-ink-soft/70 line-through decoration-ink-soft/30"}`}>
                        <Icon name={f.included ? "check" : "minus"} className={`mt-0.5 h-5 w-5 shrink-0 ${f.included ? "text-brand" : "text-ink-soft/60"}`} />
                        {f.label}
                      </li>
                    ))}
                  </ul>
                  {p.id === "gratis" ? (
                    <ButtonLink href="/crear" variant="primary" className="mt-8 w-full">
                      Empezar gratis
                    </ButtonLink>
                  ) : (
                    <button type="button" disabled className="mt-8 h-11 w-full rounded-full border border-line bg-cream-2 text-[15px] font-semibold text-ink-soft">
                      Próximamente
                    </button>
                  )}
                </article>
              ))}
            </div>
            <div className="mt-8 rounded-[1.75rem] border border-line bg-paper p-7">
              <h3 className="font-display text-xl font-bold">Kascai Credits</h3>
              <p className="mt-2 max-w-2xl text-[15px] text-ink-soft">
                Con o sin suscripción, puedes comprar créditos para fotos, notas de voz y vídeos. No caducan, siempre ves el
                coste antes de usarlos y, si una generación falla, no se descuentan.
              </p>
              <div className="mt-5 flex flex-wrap gap-3 text-[15px]">
                {CREDIT_PACKS.map((c) => (
                  <span key={c.price} className="rounded-full border border-line bg-cream px-4 py-2">
                    <strong>{c.price}</strong> · {c.credits} créditos
                  </span>
                ))}
              </div>
              <p className="mt-4 text-sm text-ink-soft">{CREDIT_PRICES.map((c) => `${c.label}: ${c.credits} ${c.credits === 1 ? "crédito" : "créditos"}`).join(" · ")}</p>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="scroll-mt-24 py-20 md:py-28">
          <div className="mx-auto max-w-3xl px-5">
            <SectionHeading eyebrow="Preguntas frecuentes" title="Lo que suele preguntarse" />
            <div className="mt-12 divide-y divide-line rounded-[1.75rem] border border-line bg-paper">
              {FAQ.map((f) => (
                <details key={f.q} className="group px-6 py-5 [&_summary::-webkit-details-marker]:hidden">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold">
                    {f.q}
                    <Icon name="plus" className="h-5 w-5 shrink-0 text-ink-soft transition group-open:rotate-45" />
                  </summary>
                  <p className="mt-3 leading-relaxed text-ink-soft">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Llamada final */}
        <section className="px-5 pb-20 md:pb-28">
          <div className="mx-auto max-w-6xl rounded-[2rem] bg-ink px-8 py-14 text-center text-paper md:py-20">
            <h2 className="font-display text-3xl font-bold tracking-tight text-balance md:text-5xl">¿Cómo sería tu pareja ideal?</h2>
            <p className="mx-auto mt-4 max-w-xl text-paper/75">Descríbela y conócela en menos de un minuto.</p>
            <ButtonLink href="/crear" variant="brand" size="lg" className="mt-8">
              Crear mi pareja
            </ButtonLink>
          </div>
        </section>
      </main>

      <footer className="border-t border-line/70 bg-paper">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 py-10 md:flex-row md:items-start md:justify-between">
          <div className="max-w-sm">
            <KascaiLogo />
            <p className="mt-3 text-sm leading-relaxed text-ink-soft">
              Servicio exclusivo para mayores de 18 años. Los personajes son ficticios y están generados por inteligencia artificial.
            </p>
          </div>
          <nav aria-label="Legal" className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-soft">
            <Link href="/legal/terminos" className="hover:text-ink">Términos</Link>
            <Link href="/legal/privacidad" className="hover:text-ink">Privacidad</Link>
            <Link href="/legal/cookies" className="hover:text-ink">Cookies</Link>
            <Link href="/legal/contenido" className="hover:text-ink">Normas de contenido</Link>
            <Link href="/legal/contratacion" className="hover:text-ink">Contratación</Link>
          </nav>
        </div>
        <p className="border-t border-line/70 py-5 text-center text-xs text-ink-soft">© 2026 Kascai</p>
      </footer>
    </div>
  );
}
