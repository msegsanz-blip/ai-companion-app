"use client";

import { useEffect, useRef, useState } from "react";
import { centerInView, onManualScroll, revealWhenStable, whenSettled } from "@/lib/client/reveal";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KascaiLogo } from "@/components/kascai/brand";
import { Icon } from "@/components/kascai/icons";
import { UserHeaderActions } from "@/components/kascai/user-header-actions";
import { btn } from "@/components/kascai/ui";
import { useConfirmSheet } from "@/components/kascai/sheet";
import { api, ApiError, type CompanionResponse, errorText, type PartnersResponse, rememberPartner, supportCode } from "@/lib/client/api";
import { localStore } from "@/lib/client/local-store";
import { MAX_APPEARANCE_LENGTH, moderateText } from "@/lib/safety/moderation";
import { IdentityPicker } from "@/components/kascai/identity-picker";
import { identityLabel, type PartnerIdentity, voiceById, voiceFitsIdentity, voiceFor } from "@/lib/voice/catalog";

const AGES = Array.from({ length: 80 - 18 + 1 }, (_, i) => 18 + i);

type AssignedVoice = { id: string; label: string; identity: PartnerIdentity; description: string };
type Portrait = { image: string; token: string; blurred: boolean; voice: AssignedVoice; for: string };
type Existing = { name: string; portraitUrl: string };
type NoSlot = { code: "plan_limit" | "account_limit"; planLimit: number; accountMax: number; count: number; creditsOnly?: boolean };

/**
 * Crear pareja en una única pantalla: nombre + descripción física → retrato
 * (Venice) y voz asignada automáticamente → confirmar → chat.
 * Con cuenta: varias parejas según el plan (el servidor aplica los límites). Si no queda hueco, se explica antes
 * de generar ningún retrato. Modo local (solo desarrollo): una sola pareja, que se sustituye.
 */
export default function CreatePartnerPage() {
  const router = useRouter();
  // Fase 4 UX: confirmaciones con el diálogo propio de Kascai (sin window.confirm).
  const { confirm: askConfirm, dialog } = useConfirmSheet();
  const [name, setName] = useState("");
  const [age, setAge] = useState("");
  const [identity, setIdentity] = useState<PartnerIdentity | null>(null);
  const [appearance, setAppearance] = useState("");
  const [portrait, setPortrait] = useState<Portrait | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setErrorText] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  /** Error para el usuario y, aparte, su código de soporte (UX-014). */
  const setError = (text: string | null, code: string | null = null) => {
    setErrorText(text);
    setErrorCode(code);
  };
  const [mode, setMode] = useState<"local" | "supabase" | null>(null);
  const [existing, setExisting] = useState<Existing | null>(null);
  const [checked, setChecked] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [noSlot, setNoSlot] = useState<NoSlot | null>(null);
  const portraitRef = useRef<HTMLElement>(null);
  const portraitBoxRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  /** Generación pedida desde el botón (para acompañarla con el desplazamiento) y cómo terminó. */
  const follow = useRef<"pending" | "ok" | "error" | null>(null);
  /** La persona se ha desplazado por su cuenta durante la generación: no se fuerza ningún desplazamiento más. */
  const userMoved = useRef(false);

  // En móvil el retrato queda bajo el formulario. Al empezar a generarse, la tarjeta «Creando su retrato…» se centra
  // una sola vez (cuando el teclado ya se ha cerrado y la posición es estable); al terminar, se deja a la vista el
  // retrato y, si cabe, «Confirmar» (o el error, si falló). Si la persona se mueve por su cuenta, se respeta.
  useEffect(() => {
    const box = portraitBoxRef.current;
    if (loading) {
      if (!box || follow.current !== "pending") return;
      const stopListening = onManualScroll(() => (userMoved.current = true));
      const cancel = whenSettled(box, () => {
        if (!userMoved.current) centerInView(box);
      });
      return () => {
        cancel();
        stopListening();
      };
    }
    const outcome = follow.current;
    if (outcome !== "ok" && outcome !== "error") return;
    follow.current = null;
    if (userMoved.current) return;
    if (outcome === "ok" && portraitRef.current) return revealWhenStable(portraitRef.current, confirmRef.current ?? portraitRef.current, "nearest");
    if (outcome === "error" && errorRef.current) return revealWhenStable(errorRef.current, errorRef.current, "nearest");
  }, [loading]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api<PartnersResponse | { mode: "local" }>("/api/partners");
        if (cancelled) return;
        setMode(res.mode);
        if (res.mode === "local") {
          const state = await localStore.load();
          if (!cancelled && state) setExisting({ name: state.character.name, portraitUrl: state.character.portraitUrl });
        } else if (res.canCreate !== "allowed") {
          setNoSlot({ code: res.canCreate, planLimit: res.planLimit, accountMax: res.accountMax, count: res.partners.length, creditsOnly: res.state === "credits_only" });
        }
      } catch {
        /* sin pareja previa */
      } finally {
        if (!cancelled) setChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const ageNumber = age ? Number(age) : null;
  const canGenerate = name.trim().length > 0 && identity !== null && ageNumber !== null && appearance.trim().length >= 10 && !loading && !saving;
  const key = `${name.trim()}\n${appearance.trim()}\n${age}`;
  // La firma del retrato está ligada al nombre, la descripción y la edad con que se generó.
  const stale = portrait !== null && portrait.for !== key;
  // La voz inicial se asigna entre las cuatro de la identidad elegida. Si la identidad cambia tras generar el retrato,
  // se usa la voz equivalente (mismo tono) del nuevo grupo, sin regenerar el retrato.
  const voice = portrait && identity && !voiceFitsIdentity(portrait.voice.id, identity) ? voiceFor(identity, voiceById(portrait.voice.id)?.tone) : portrait?.voice;
  const showForm = checked && !noSlot && (!existing || replacing);

  async function generate() {
    setError(null);
    const mod = moderateText(`${name} ${appearance}`, { media: true });
    if (!mod.allowed) return setError(mod.reason);
    // Cierra el teclado virtual (si un campo tenía el foco) para que la tarjeta se centre en la pantalla real.
    const active = document.activeElement;
    if (active instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) active.blur();
    follow.current = "pending";
    userMoved.current = false;
    setLoading(true);
    try {
      const res = await api<Omit<Portrait, "for">>("/api/companion/portrait", { body: { name, appearance, age: ageNumber, identity } });
      setPortrait({ ...res, for: key });
      follow.current = "ok";
    } catch (e) {
      follow.current = "error";
      if (e instanceof ApiError && (e.code === "plan_limit" || e.code === "account_limit")) await refreshSlots();
      setError(errorText(e, "No se pudo generar el retrato."), supportCode(e));
    } finally {
      setLoading(false);
    }
  }

  async function confirm() {
    if (!portrait || stale || !identity || !voice) return;
    if (
      existing &&
      !(await askConfirm({
        title: `¿Sustituir a ${existing.name}?`,
        body: `${portrait.for.split("\n")[0]} sustituirá a ${existing.name} y se borrará vuestra conversación.`,
        confirmLabel: "Sustituir",
        destructive: true,
      }))
    )
      return;
    setError(null);
    setSaving(true);
    try {
      const body = { name: name.trim(), age: ageNumber!, appearance: appearance.trim(), portrait: portrait.image, token: portrait.token, identity, voiceId: voice.id };
      const res = await api<CompanionResponse & { voiceId?: string }>("/api/companion", { body });
      if (res.mode === "local") {
        await localStore.saveCharacter({
          id: crypto.randomUUID(),
          name: body.name,
          appearance: body.appearance,
          age: body.age,
          portraitUrl: portrait.image,
          portraitToken: portrait.token,
          voiceId: res.voiceId ?? voice.id,
          identity,
          createdAt: new Date().toISOString(),
        });
      }
      const id = (res as { partnerId?: string }).partnerId;
      if (id) rememberPartner(id);
      router.push(id ? `/chat?p=${id}` : "/chat");
    } catch (e) {
      if (e instanceof ApiError && (e.code === "plan_limit" || e.code === "account_limit")) await refreshSlots();
      setError(errorText(e, "No se pudo guardar tu pareja."), supportCode(e));
      setSaving(false);
    }
  }

  async function refreshSlots() {
    const res = await api<PartnersResponse>("/api/partners").catch(() => null);
    if (res && res.mode === "supabase" && res.canCreate !== "allowed") {
      setNoSlot({ code: res.canCreate, planLimit: res.planLimit, accountMax: res.accountMax, count: res.partners.length, creditsOnly: res.state === "credits_only" });
    }
  }

  async function deleteExisting() {
    if (!existing) return;
    const ok = await askConfirm({
      title: `¿Eliminar a ${existing.name}?`,
      body: "Se borrarán vuestra conversación, fotos, vídeos y notas de voz. No se puede deshacer.",
      confirmLabel: "Eliminar",
      destructive: true,
    });
    if (!ok) return;
    try {
      if (mode === "local") await localStore.reset();
      setExisting(null);
    } catch (e) {
      setError(errorText(e, "No se pudo eliminar la pareja."), supportCode(e));
    }
  }

  return (
    <div className="min-h-dvh bg-cream text-ink">
      <header className="relative z-20 border-b border-line/70 bg-cream/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5">
          <KascaiLogo />
          <div className="flex items-center gap-2">
            {/* Desde el primer fotograma (sin esperar a saber el modo); en el modo local de desarrollo desaparece. */}
            {mode !== "local" && <UserHeaderActions />}
            {existing && (
              <Link href="/chat" className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
                Ir al chat
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 pb-16 pt-10 md:pt-14">
        {!checked && <p className="py-20 text-center text-ink-soft">Cargando…</p>}

        {checked && noSlot && (
          <section className="mx-auto max-w-lg animate-rise rounded-[1.75rem] border border-line bg-paper p-7 text-center shadow-soft">
            <h1 className="font-display text-2xl font-bold tracking-tight">
              {noSlot.code === "account_limit"
                ? `Ya tienes ${noSlot.accountMax} parejas`
                : noSlot.creditsOnly
                  ? "Para crear otra pareja necesitas un plan"
                  : "Tu plan no permite más parejas activas"}
            </h1>
            <p className="mt-3 text-ink-soft">
              {noSlot.code === "account_limit"
                ? `Has alcanzado el máximo de ${noSlot.accountMax} parejas de tu plan. Puedes seguir hablando con todas ellas desde «Mis parejas».`
                : noSlot.creditsOnly
                  ? "Sin suscripción puedes seguir hablando con 1 de tus parejas usando créditos. Con Basic puedes tener 2 y con Premium, 3."
                  : `Tu plan actual permite ${noSlot.planLimit === 1 ? "1 pareja activa" : `${noSlot.planLimit} parejas activas`}. Con Basic puedes tener 2 y con Premium, 3.`}
            </p>
            {/* Siempre las dos salidas: seguir con las parejas que ya tiene o ver los planes. Nunca bloquea las existentes. */}
            <div className="mt-7 flex flex-col gap-3">
              {noSlot.code === "plan_limit" ? (
                <>
                  <Link href="/planes" className={`${btn.base} ${btn.brand} ${btn.size.lg}`}>
                    Ver planes
                  </Link>
                  <Link href="/parejas" className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
                    Ir a Mis parejas
                  </Link>
                </>
              ) : (
                <>
                  <Link href="/parejas" className={`${btn.base} ${btn.brand} ${btn.size.lg}`}>
                    Ir a Mis parejas
                  </Link>
                  <Link href="/planes" className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
                    Ver planes
                  </Link>
                </>
              )}
            </div>
          </section>
        )}

        {checked && existing && !replacing && (
          <section className="mx-auto max-w-lg animate-rise rounded-[1.75rem] border border-line bg-paper p-7 text-center shadow-soft">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={existing.portraitUrl} alt={`Retrato de ${existing.name}`} className="mx-auto h-28 w-28 rounded-[1.75rem] object-cover" />
            <h1 className="mt-5 font-display text-2xl font-bold tracking-tight">Ya tienes pareja: {existing.name}</h1>
            <p className="mt-2 text-ink-soft">En el modo local de desarrollo hay una sola pareja.</p>
            <div className="mt-7 flex flex-col gap-3">
              <Link href="/chat" className={`${btn.base} ${btn.brand} ${btn.size.lg}`}>
                Seguir hablando con {existing.name}
              </Link>
              <button type="button" onClick={() => void deleteExisting()} className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
                Eliminar pareja
              </button>
            </div>
            <p className="mt-4 text-xs text-ink-soft">Para crear otra pareja, primero tienes que eliminar a {existing.name} y vuestra conversación.</p>
          </section>
        )}

        {showForm && (
          <div className="grid items-start gap-10 md:grid-cols-[1fr_minmax(0,380px)]">
            <section className="animate-rise">
              <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-brand">Crear tu pareja</p>
              <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-balance md:text-[2.6rem] md:leading-[1.1]">
                ¿Cómo es?
              </h1>
              <p className="mt-3 max-w-[48ch] text-[17px] leading-relaxed text-ink-soft">
                Dale un nombre, elige su identidad y describe su aspecto con tus palabras. Nosotros le damos cara y voz.
              </p>

              {replacing && existing && (
                <p className="mt-5 rounded-2xl border border-gold/50 bg-gold/10 px-4 py-3 text-sm text-ink">
                  La nueva pareja sustituirá a {existing.name} cuando la confirmes.{" "}
                  <button type="button" onClick={() => setReplacing(false)} className="font-semibold underline underline-offset-2">
                    Cancelar
                  </button>
                </p>
              )}

              <div className="mt-8 space-y-5">
                <label className="block">
                  <span className="mb-2 block text-sm font-semibold">Nombre</span>
                  <input
                    value={name}
                    maxLength={40}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ej. Nora"
                    autoComplete="off"
                    className="h-12 w-full rounded-2xl border border-line bg-paper px-4 outline-none transition placeholder:text-ink-soft/60 focus:border-brand"
                  />
                </label>

                <IdentityPicker name="identity" value={identity} onChange={setIdentity} required />

                <label className="block">
                  <span className="mb-2 block text-sm font-semibold">Edad</span>
                  <span className="relative block">
                    <select
                      value={age}
                      required
                      onChange={(e) => setAge(e.target.value)}
                      className={`h-12 w-full appearance-none rounded-2xl border border-line bg-paper pl-4 pr-11 outline-none transition focus:border-brand ${age ? "text-ink" : "text-ink-soft/60"}`}
                    >
                      <option value="" disabled>
                        Elige su edad
                      </option>
                      {AGES.map((a) => (
                        <option key={a} value={a}>
                          {a} años
                        </option>
                      ))}
                    </select>
                    <svg aria-hidden viewBox="0 0 24 24" className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-soft" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </span>
                </label>

                <label className="block">
                  <span className="mb-2 flex items-baseline justify-between text-sm font-semibold">
                    Descripción física
                    <span className="text-xs font-normal text-ink-soft tabular-nums">
                      {appearance.length}/{MAX_APPEARANCE_LENGTH}
                    </span>
                  </span>
                  <textarea
                    value={appearance}
                    maxLength={MAX_APPEARANCE_LENGTH}
                    onChange={(e) => setAppearance(e.target.value)}
                    rows={5}
                    placeholder="Ej. Pelo castaño ondulado, ojos verdes, piel ligeramente bronceada, pecas, labios carnosos y una sonrisa cálida."
                    className="w-full resize-none rounded-2xl border border-line bg-paper px-4 py-3 leading-relaxed outline-none transition placeholder:text-ink-soft/60 focus:border-brand"
                  />
                </label>

                <p className="flex gap-2 text-sm leading-relaxed text-ink-soft">
                  <Icon name="shield" className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
                  Describe a una persona adulta y ficticia. No se permiten menores, personas reales ni contenido no consentido.
                </p>

                {error && (
                  <p ref={errorRef} role="alert" className="scroll-mt-[calc(1rem+env(safe-area-inset-top))] scroll-mb-[calc(1rem+env(safe-area-inset-bottom))] rounded-2xl border border-brand/30 bg-brand-soft px-4 py-3 text-sm text-brand-deep">
                    {error}
                    {errorCode && (
                      <span className="mt-1 block text-[11px] text-ink-soft/80" data-testid="support-code">
                        Código de soporte: <span className="font-mono">{errorCode}</span>
                      </span>
                    )}
                  </p>
                )}

                <button
                  type="button"
                  onClick={generate}
                  disabled={!canGenerate}
                  className={`${btn.base} ${portrait ? btn.ghost : btn.primary} ${btn.size.lg} w-full md:w-auto`}
                >
                  {loading ? "Generando…" : portrait ? "Regenerar retrato" : "Generar retrato"}
                </button>
              </div>
            </section>

            <aside ref={portraitRef} className="scroll-mt-[calc(1rem+env(safe-area-inset-top))] scroll-mb-[calc(1rem+env(safe-area-inset-bottom))] space-y-4 md:sticky md:top-8">
              <div
                ref={portraitBoxRef}
                data-testid="portrait-box"
                className="relative aspect-[4/5] scroll-mt-[calc(1rem+env(safe-area-inset-top))] scroll-mb-[calc(1rem+env(safe-area-inset-bottom))] overflow-hidden rounded-[1.75rem] border border-line bg-paper shadow-soft">
                {portrait ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={portrait.image} alt={`Retrato de ${portrait.for.split("\n")[0]}`} className="h-full w-full object-cover" />
                ) : (
                  <div className={`flex h-full flex-col items-center justify-center gap-3 bg-gradient-to-br from-cream-2 to-brand-soft/60 p-8 text-center text-ink-soft ${loading ? "invisible" : ""}`}>
                    <Icon name="photo" className="h-9 w-9" />
                    <p className="text-sm">Aquí aparecerá su retrato</p>
                  </div>
                )}
                {loading && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-paper/85 backdrop-blur-sm" role="status">
                    <span className="h-8 w-8 animate-spin rounded-full border-2 border-brand border-t-transparent" />
                    <p className="font-semibold">Creando su retrato…</p>
                    <p className="text-xs text-ink-soft">Suele tardar unos 20 segundos</p>
                  </div>
                )}
                {portrait && !loading && (
                  <p className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink/70 to-transparent px-5 pb-4 pt-10 font-display text-xl font-bold text-paper">
                    {portrait.for.split("\n")[0]}
                  </p>
                )}
              </div>

              {portrait && !loading && (
                <div className="animate-rise space-y-4">
                  <div className="flex items-center gap-3 rounded-2xl border border-line bg-paper p-4">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-deep">
                      <Icon name="voice" className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold">
                        Su voz: {voice?.label}
                      </p>
                      <p className="text-xs text-ink-soft">
                        Una de las cuatro voces de «{identityLabel(identity)}». La oirás cuando te responda con una nota de voz; podrás escucharlas todas y
                        cambiarla en «Mis parejas».
                      </p>
                    </div>
                  </div>

                  {portrait.blurred && (
                    <p className="rounded-2xl border border-line bg-cream-2 px-4 py-3 text-sm text-ink-soft">
                      El retrato ha salido difuminado por los filtros de contenido. Prueba a regenerarlo.
                    </p>
                  )}
                  {stale && (
                    <p className="rounded-2xl border border-line bg-cream-2 px-4 py-3 text-sm text-ink-soft">
                      Has cambiado el nombre, la edad o la descripción: regenera el retrato para continuar.
                    </p>
                  )}

                  <button
                    ref={confirmRef}
                    type="button"
                    data-testid="portrait-confirm"
                    onClick={confirm}
                    disabled={saving || stale}
                    className={`${btn.base} ${btn.brand} ${btn.size.lg} w-full`}
                  >
                    {saving ? "Guardando…" : `Confirmar y hablar con ${portrait.for.split("\n")[0]}`}
                  </button>
                </div>
              )}
            </aside>
          </div>
        )}
      </main>
      {dialog}
    </div>
  );
}
