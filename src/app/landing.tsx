import Link from "next/link";
import { KascaiLogo } from "@/components/kascai/brand";
import { LandingHeaderActions } from "@/components/kascai/landing-header-actions";
import { DemoVideo } from "@/components/kascai/demo-video";
import { Icon } from "@/components/kascai/icons";
import { ButtonLink, Pill, SectionHeading } from "@/components/kascai/ui";
import { PLAN_TAGLINE, PlanCard } from "@/components/kascai/plan-card";
import { SupportLink } from "@/components/kascai/support";
import { FEATURES, STEPS, faq } from "@/lib/kascai/content";
import { POPULAR_PLAN_ID, creditPricesLine, euros, planFeatures, trialFeatures } from "@/lib/kascai/offer";
import { publicOffer } from "@/lib/server/offer";

/**
 * Portada pública. Hay dos variantes estáticas que solo difieren en la cabecera: «/» (visitante) e
 * «/inicio-con-sesion» (con sesión), que el proxy sirve en lugar de «/» cuando ve la cookie de sesión de Supabase.
 * Así la cabecera correcta llega en el HTML prerenderizado, sin parpadeo y sin ejecutar nada por visita.
 */
/** Ancho de las llamadas de la portada: todo el ancho útil en móvil y un máximo razonable en pantallas grandes. */
const CTA_WIDTH = "w-full sm:max-w-80";

/** Llamada principal (portada y tras la conversación de ejemplo): «Crear mi pareja gratis» o, con sesión, «Mis parejas». */
function MainCta({ signedIn }: { signedIn: boolean }) {
  return (
    <ButtonLink href={signedIn ? "/parejas" : "/crear"} variant="brand" size="lg" className={CTA_WIDTH}>
      {signedIn ? "Ir a Mis parejas" : "Crear mi pareja gratis"}
    </ButtonLink>
  );
}

export async function LandingPage({ signedIn }: { signedIn: boolean }) {
  // Planes, precios y créditos del catálogo de la base de datos (una sola fuente; en caché de servidor).
  const offer = await publicOffer();
  return (
    <div className="min-h-dvh bg-cream text-ink">
      <header className="sticky top-0 z-30 border-b border-line/70 bg-cream/85 backdrop-blur-xl">
        {/* Cabecera mínima: logotipo y acceso/registro (con sesión: «Mis parejas» y perfil). Las secciones (cómo funciona, características, planes, FAQ)
            siguen en la página, accesibles con scroll y con sus anclas. */}
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-1.5 px-5 min-[360px]:gap-3 sm:gap-6">
          <KascaiLogo />
          <LandingHeaderActions signedIn={signedIn} />
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden">
          <div aria-hidden className="absolute inset-x-0 top-0 -z-0 h-[520px] bg-gradient-to-b from-cream-2/70 to-transparent" />
          <div className="relative mx-auto grid max-w-6xl items-center gap-14 px-5 pb-20 pt-12 md:grid-cols-[1.1fr_1fr] md:pb-28 md:pt-20">
            <div className="animate-rise text-center">
              <Pill>
                <span className="h-1.5 w-1.5 rounded-full bg-brand" /> Solo +18 · Personajes ficticios con IA
              </Pill>
              {/* Tamaño ajustado al ancho de la columna para que «Tu pareja virtual.» quepa en una sola línea (≈ 7,8 em). */}
              <h1 className="mt-6 font-display text-[min(2.6rem,calc((100vw-2.5rem)/8))] font-extrabold leading-[1.03] tracking-[-0.03em] text-balance md:text-[min(4rem,calc((min(100vw,72rem)-6rem)*0.0655))]">
                <span className="block">Tu pareja virtual.</span>
                {/* Segunda línea más pequeña para que no sea más ancha que la primera. */}
                <span data-testid="hero-subline" className="mt-1 block text-[0.78em] text-brand">
                  Fantasías sin filtros.
                </span>
              </h1>
              <p className="mx-auto mt-5 max-w-[46ch] text-[18px] leading-relaxed text-ink-soft text-pretty">
                Crea tu pareja ideal y disfruta de conversaciones sin filtros, fotos, vídeos y notas de voz. Te conoce, te
                recuerda y evoluciona contigo. <span className="whitespace-nowrap font-semibold text-brand">Empieza en un minuto.</span>
              </p>
              <div className="mt-8 flex flex-col items-center gap-3">
                {/* Con sesión, la llamada principal lleva a sus parejas (o a crear la primera), nunca a un aviso de límite. */}
                <MainCta signedIn={signedIn} />
                <ButtonLink href="#como-funciona" variant="ghost" size="lg" className={CTA_WIDTH}>
                  Ver cómo funciona
                </ButtonLink>
              </div>
            </div>
            <div>
              <DemoVideo />
              {/* Segunda llamada, justo después de la conversación de ejemplo: solo para visitantes. */}
              {!signedIn && (
                <div className="mt-8 flex justify-center">
                  <MainCta signedIn={false} />
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Cómo funciona */}
        <section id="como-funciona" className="scroll-mt-24 border-t border-line/70 bg-paper py-20 md:py-28">
          <div className="mx-auto max-w-6xl px-5">
            <SectionHeading eyebrow="Cómo funciona" title="En un minuto, sin formularios eternos" intro="Una sola pantalla para crearla. Todo lo demás pasa conversando." />
            <ol className="mt-14 grid gap-5 md:grid-cols-3">
              {STEPS.map((s, i) => (
                <li key={s.title} className="rounded-[1.75rem] border border-line bg-cream p-7 text-center">
                  <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-ink font-display text-sm font-bold text-paper">{i + 1}</span>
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
              intro="Habla como hablarías con cualquiera: con mensajes, fotos y audios. lofyou se encarga de que siempre sea la misma persona."
            />
            <ul className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((f) => (
                <li key={f.title} className="rounded-[1.75rem] border border-line bg-paper p-7 text-center shadow-soft">
                  <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-soft text-brand-deep">
                    <Icon name={f.icon} />
                  </span>
                  <h3 className="mt-5 font-display text-lg font-bold tracking-tight">{f.title}</h3>
                  <p className="mt-2 leading-relaxed text-ink-soft">{f.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Planes: datos del catálogo (plans, credit_packs, content_prices, app_settings) */}
        <section id="planes" className="scroll-mt-24 border-y border-line/70 bg-cream-2/50 py-20 md:py-28">
          <div className="mx-auto max-w-6xl px-5">
            <SectionHeading
              eyebrow="Planes"
              title="Empieza gratis y sube cuando quieras"
              intro="Sin tarjeta para empezar. Suscríbete cuando quieras y cancela desde «Planes» cuando lo necesites."
            />
            <div className="mt-12 grid items-stretch gap-6 lg:grid-cols-3">
              <PlanCard
                testId="plan-trial"
                name="Prueba gratuita"
                price={offer ? euros(0) : "Gratis"}
                period="para empezar"
                tagline={PLAN_TAGLINE.trial}
                features={offer ? trialFeatures(offer.trial) : ["Tu primera pareja, con retrato y voz", "Tiempo de prueba para conoceros"]}
                action={
                  <ButtonLink href="/crear" variant="primary" className="w-full">
                    Empezar gratis
                  </ButtonLink>
                }
              />
              {offer?.plans.map((p) => (
                <PlanCard
                  key={p.id}
                  testId={`plan-${p.id}`}
                  name={p.name}
                  price={euros(p.price_cents, p.currency)}
                  period="al mes"
                  tagline={PLAN_TAGLINE[p.id]}
                  features={planFeatures(p)}
                  popular={p.id === POPULAR_PLAN_ID}
                  action={
                    <ButtonLink href="/planes" variant={p.id === POPULAR_PLAN_ID ? "brand" : "primary"} className="w-full">
                      Elegir {p.name}
                    </ButtonLink>
                  }
                />
              ))}
            </div>
            {!offer && (
              <p className="mt-6 text-center text-[15px] text-ink-soft">
                Consulta los planes y sus precios en «Planes», dentro de tu cuenta.
              </p>
            )}
            {offer && offer.packs.length > 0 && (
              <div className="mt-8 rounded-[1.75rem] border border-line bg-paper p-6 sm:p-7" data-testid="credits-box">
                <h3 className="font-display text-xl font-bold">lofyou Credits</h3>
                <p className="mt-2 max-w-2xl text-[15px] text-ink-soft">
                  Con o sin suscripción, para añadir horas de conversación, fotos, notas de voz y vídeos. No caducan, solo se
                  gastan cuando tú lo eliges, con el coste a la vista, y si una generación falla no se descuentan.
                </p>
                <div className="mt-5 flex flex-wrap gap-3 text-[15px]">
                  {offer.packs.map((c) => (
                    <span key={c.id} className="rounded-full border border-line bg-cream px-4 py-2">
                      <strong>{euros(c.price_cents, c.currency)}</strong> · {c.credits} créditos
                    </span>
                  ))}
                </div>
                <p className="mt-4 text-sm text-ink-soft">{creditPricesLine(offer.prices)}</p>
              </div>
            )}
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="scroll-mt-24 py-20 md:py-28">
          <div className="mx-auto max-w-3xl px-5">
            <SectionHeading eyebrow="Preguntas frecuentes" title="Lo que suele preguntarse" />
            <div className="mt-12 divide-y divide-line rounded-[1.75rem] border border-line bg-paper">
              {faq(offer).map((f) => (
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
            <ButtonLink href={signedIn ? "/parejas" : "/crear"} variant="brand" size="lg" className="mt-8">
              {signedIn ? "Ir a Mis parejas" : "Crear mi pareja gratis"}
            </ButtonLink>
          </div>
        </section>
      </main>

      <footer className="border-t border-line/70 bg-paper">
        <div className="mx-auto flex max-w-6xl flex-col items-center gap-6 px-5 py-10 text-center">
          <div className="max-w-sm">
            <KascaiLogo />
            <p className="mt-3 text-sm leading-relaxed text-ink-soft">
              Servicio exclusivo para mayores de 18 años. Los personajes son ficticios y están generados por inteligencia artificial.
            </p>
          </div>
          <nav aria-label="Legal" className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-ink-soft">
            <Link href="/legal/terminos" className="hover:text-ink">Términos</Link>
            <Link href="/legal/privacidad" className="hover:text-ink">Privacidad</Link>
            <Link href="/legal/cookies" className="hover:text-ink">Cookies</Link>
            <Link href="/legal/contenido" className="hover:text-ink">Normas de contenido</Link>
            <Link href="/legal/contratacion" className="hover:text-ink">Contratación</Link>
            <Link href="/legal/aviso-legal" className="hover:text-ink">Aviso legal</Link>
          </nav>
        </div>
        <p className="border-t border-line/70 py-5 text-center text-xs text-ink-soft">
          © 2026 lofyou
          <SupportLink className="ml-1" prefix=" · Soporte: " />
        </p>
      </footer>
    </div>
  );
}
