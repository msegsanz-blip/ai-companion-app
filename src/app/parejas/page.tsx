"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KascaiLogo } from "@/components/kascai/brand";
import { Icon } from "@/components/kascai/icons";
import { AccountMenu } from "@/components/kascai/account-menu";
import { btn } from "@/components/kascai/ui";
import { ErrorScreen } from "@/components/kascai/error-screen";
import { api, ApiError, errorText, rememberPartner, uiError, type UiError, type PartnerSummary, type PartnersResponse } from "@/lib/client/api";
import { moderateText } from "@/lib/safety/moderation";
import { VoicePicker } from "@/components/kascai/voice-picker";
import { identityLabel, voiceFitsIdentity } from "@/lib/voice/catalog";
import { revealWhenStable } from "@/lib/client/reveal";

type Data = Omit<PartnersResponse, "mode">;

/**
 * «Mis parejas»: tarjetas con foto y nombre, estado (activa, conservada o pendiente de elegir), chatear, editar, eliminar y crear.
 * Junto al título, un contador informativo «N de M» (parejas activas / parejas que permite el plan vigente, ambos del
 * servidor; las eliminadas no cuentan) y de dónde sale ese límite: el plan vigente («Premium»), «Prueba gratuita» o
 * «Sin suscripción». Se vuelve a pedir al volver a la página (p. ej. desde el portal de pago). Alcanzar el máximo no muestra avisos ni bloquea nada aquí: solo desaparece
 * «Crear pareja»; el aviso de límite aparece únicamente al intentar crear otra (/crear).
 * Las parejas que el plan no cubre se conservan con todos sus datos; nunca se eligen solas (0025).
 * Todo lo decide el servidor (límites del plan, máximo por cuenta, propiedad): la pantalla solo lo muestra.
 */
export default function PartnersPage() {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState<UiError | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  // Confirmación discreta en la propia tarjeta tras guardar (la de arriba de la página quedaría fuera de la vista).
  const [saved, setSaved] = useState<{ id: string; text: string } | null>(null);
  // Al cerrar la edición (guardar o cancelar) se devuelve a la vista la fila de botones de esa tarjeta, si quedó fuera.
  const revealActions = useRef<string | null>(null);
  useEffect(() => {
    const id = revealActions.current;
    if (!id || editing) return;
    revealActions.current = null;
    const el = document.querySelector<HTMLElement>(`[data-card-actions="${id}"]`);
    if (el) return revealWhenStable(el, el, "nearest");
  }, [editing]);

  const apply = useCallback((d: PartnersResponse | (Data & { ok?: boolean })) => {
    setData((prev) => ({
      partners: d.partners,
      planLimit: d.planLimit,
      accountMax: d.accountMax,
      canCreate: d.canCreate,
      state: d.state,
      planName: d.planName,
      held: d.held,
      activeCount: d.activeCount,
      selectionRequired: d.selectionRequired,
      // Las respuestas de guardar o editar no traen el cambio programado: se conserva el último conocido.
      scheduledRetention: d.scheduledRetention !== undefined ? d.scheduledRetention : (prev?.scheduledRetention ?? null),
    }));
  }, []);

  useEffect(() => {
    let cancelled = false;
    api<PartnersResponse | { mode: "local" }>("/api/partners")
      .then((d) => {
        if (cancelled) return;
        if (d.mode === "local") return router.replace("/chat");
        if (!d.partners.length) return router.replace("/crear");
        apply(d);
        // Desde la ficha «Sobre [nombre]» del chat: /parejas?editar=<id> o ?eliminar=<id> abre esa tarjeta con el mismo
        // formulario de siempre (y su desplazamiento hasta él). El parámetro se quita para no reabrirlo al recargar.
        const q = new URLSearchParams(window.location.search);
        const target = (id: string | null) => (id && d.partners.some((p) => p.id === id) ? id : null);
        const edit = target(q.get("editar"));
        const del = edit ? null : target(q.get("eliminar"));
        if (edit) setEditing(edit);
        if (del) setDeleting(del);
        if (q.has("editar") || q.has("eliminar")) window.history.replaceState(window.history.state, "", "/parejas");
      })
      .catch((e) => !cancelled && setLoadError(uiError(e, "No se pudieron cargar tus parejas.")));
    return () => {
      cancelled = true;
    };
  }, [apply, router]);

  // Si la suscripción cambia en otra pestaña (portal de pago, /planes), el plan y el límite se actualizan al volver.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      api<PartnersResponse | { mode: "local" }>("/api/partners")
        .then((d) => d.mode !== "local" && d.partners.length && apply(d))
        .catch(() => {});
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [apply]);

  if (!data) {
    // Error de carga (UX-020): pantalla con cabecera, mensaje humano, «Reintentar» y «Volver al inicio».
    if (loadError) return <ErrorScreen title="No se han podido cargar tus parejas" message={loadError.message} code={loadError.code} />;
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-cream px-8 text-center text-ink">
        <span role="status" aria-label="Cargando" className="h-7 w-7 animate-spin rounded-full border-2 border-brand border-t-transparent" />
      </main>
    );
  }

  const activeCount = data.activeCount ?? data.partners.filter((p) => p.active).length;
  const blockedCount = data.partners.length - activeCount;
  const creditsOnly = data.state === "credits_only";
  const allowance = Math.max(1, data.planLimit);
  const canChoose = blockedCount > 0 || data.selectionRequired === true;
  // De dónde sale el límite, con los mismos nombres que /planes: el plan vigente (tabla plans), la prueba gratuita o,
  // sin suscripción, «Sin suscripción». Si el servidor no da el nombre del plan, solo se muestra el contador.
  const planLabel = data.state === "plan" ? (data.planName ?? null) : data.state === "trial" ? "Prueba gratuita" : data.state === "credits_only" ? "Sin suscripción" : null;

  async function saveActive() {
    if (!choosing?.length) return;
    setBusy(true);
    setError(null);
    try {
      apply(await api<Data>("/api/partners", { method: "PUT", body: { active: choosing } }));
      setChoosing(null);
      setNotice(creditsOnly ? "Listo: ya puedes hablar con tu pareja usando créditos." : "Listo: ya puedes hablar con las parejas activas.");
    } catch (e) {
      setError(errorText(e, "No se pudieron guardar las parejas activas."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh bg-cream text-ink">
      <header className="relative z-20 border-b border-line/70 bg-cream/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5">
          <KascaiLogo />
          <AccountMenu />
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 pb-16 pt-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="font-display text-3xl font-bold tracking-tight">
            Mis parejas{" "}
            {/* Contador y plan juntos: si no caben junto al título, bajan juntos a la línea siguiente (sin cortarse). */}
            <span className="inline-block max-w-full align-middle font-sans text-base font-normal tracking-normal text-ink-soft">
              <span data-testid="partners-count" className="whitespace-nowrap">
                · {activeCount} de {data.planLimit}
              </span>
              {planLabel && (
                <>
                  {" "}
                  <span data-testid="partners-plan" className="whitespace-nowrap">
                    · {planLabel}
                  </span>
                </>
              )}
            </span>
          </h1>
          {data.canCreate === "allowed" ? (
            <Link href="/crear" className={`${btn.base} ${btn.brand} ${btn.size.md}`}>
              <Icon name="plus" className="h-4 w-4" /> Crear pareja
            </Link>
          ) : null}
        </div>

        {canChoose && !choosing && (
          <div data-testid="partners-choose" className="mt-5 rounded-2xl border border-gold/50 bg-gold/10 px-4 py-3 text-sm">
            <p>
              {data.selectionRequired
                ? creditsOnly
                  ? "Ahora no tienes suscripción. Elige 1 pareja para seguir hablando con ella usando créditos."
                  : `Tienes más parejas de las que permite tu plan. Elige ${allowance === 1 ? "1 pareja" : `hasta ${allowance} parejas`} para seguir hablando.`
                : creditsOnly
                  ? "Sin suscripción puedes hablar con 1 pareja usando créditos."
                  : `Tu plan permite ${allowance === 1 ? "1 pareja activa" : `${allowance} parejas activas`}.`}{" "}
              Las demás se conservan con su conversación, recuerdos y archivos; no se borra nada y puedes cambiar tu elección o tu plan cuando quieras.
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => setChoosing(data.partners.filter((p) => p.active).map((p) => p.id))}
                className={`${btn.base} ${btn.ghost} ${btn.size.md}`}
              >
                {data.selectionRequired ? "Elegir ahora" : "Cambiar elección"}
              </button>
              <Link href="/planes" className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
                Ver planes
              </Link>
            </div>
          </div>
        )}

        {choosing && (
          <fieldset className="mt-5 rounded-2xl border border-line bg-paper p-4">
            <legend className="px-1 text-sm font-semibold">
              {allowance === 1 ? "Elige 1 pareja" : `Elige hasta ${allowance} parejas`}{creditsOnly ? " para usar con créditos" : ""}
            </legend>
            <div className="mt-2 space-y-2">
              {data.partners.map((p) => {
                const checked = choosing.includes(p.id);
                // Con 1 permitida es un selector único (cambiar de una a otra); con más, se limita el número marcado.
                const full = allowance > 1 && !checked && choosing.length >= allowance;
                return (
                  <label key={p.id} className={`flex items-center gap-3 rounded-xl px-2 py-2 ${full ? "opacity-50" : "hover:bg-cream-2"}`}>
                    <input
                      type={allowance === 1 ? "radio" : "checkbox"}
                      name="active-partners"
                      checked={checked}
                      disabled={full}
                      onChange={() =>
                        setChoosing((list) =>
                          allowance === 1 ? [p.id] : list!.includes(p.id) ? list!.filter((x) => x !== p.id) : [...list!, p.id],
                        )
                      }
                      className="h-4 w-4 accent-[var(--color-brand,#c2410c)]"
                    />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.portraitUrl} alt="" className="h-9 w-9 rounded-full object-cover" />
                    <span className="font-semibold">{p.name}</span>
                  </label>
                );
              })}
            </div>
            <div className="mt-4 flex gap-3">
              <button type="button" disabled={busy || !choosing.length} onClick={() => void saveActive()} className={`${btn.base} ${btn.brand} ${btn.size.md}`}>
                {busy ? "Guardando…" : "Guardar"}
              </button>
              <button type="button" onClick={() => setChoosing(null)} className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
                Cancelar
              </button>
            </div>
          </fieldset>
        )}

        {data.scheduledRetention && (
          <p data-testid="scheduled-retention" className="mt-5 rounded-2xl border border-gold/50 bg-gold/10 px-4 py-3 text-sm">
            Has programado el cambio de plan. Cuando empiece, se eliminarán definitivamente{" "}
            <strong>{data.partners.filter((p) => !data.scheduledRetention!.keepIds.includes(p.id)).map((p) => p.name).join(", ") || "las parejas no elegidas"}</strong>
            , con sus conversaciones, recuerdos y archivos. No se podrán recuperar. Hasta entonces puedes anular el cambio en{" "}
            <Link href="/planes" className="font-semibold text-brand-deep underline underline-offset-2">
              Planes y créditos
            </Link>
            .
          </p>
        )}

        {notice && (
          <p role="status" className="mt-5 rounded-2xl border border-line bg-paper px-4 py-3 text-sm">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-5 rounded-2xl border border-brand/30 bg-brand-soft px-4 py-3 text-sm text-brand-deep">
            {error}
          </p>
        )}

        <ul className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {data.partners.map((p) => (
            <li key={p.id} className="overflow-hidden rounded-[1.75rem] border border-line bg-paper shadow-soft">
              <div className="relative aspect-[4/5] bg-cream-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.portraitUrl} alt={`Retrato de ${p.name}`} className={`h-full w-full object-cover ${p.active ? "" : "opacity-60 grayscale"}`} />
                <span
                  className={`absolute left-3 top-3 rounded-full px-3 py-1 text-xs font-semibold ${p.active ? "bg-emerald-600 text-paper" : "bg-ink/80 text-paper"}`}
                >
                  {p.active ? "Activa" : p.status === "selection_required" ? "Elige" : "Conservada"}
                </span>
              </div>
              <div className="p-5">
                <p className="font-display text-xl font-bold">
                  {p.name}
                  {p.age ? <span className="font-normal text-ink-soft"> · {p.age} años</span> : null}
                </p>
                {data.scheduledRetention && !data.scheduledRetention.keepIds.includes(p.id) && (
                  <p className="mt-1 text-xs font-semibold text-brand-deep">Se eliminará definitivamente cuando empiece tu nuevo plan</p>
                )}
                <div data-card-actions={p.id} className="mt-4 flex flex-wrap gap-2 scroll-mt-[calc(env(safe-area-inset-top)+1rem)]">
                  {p.active ? (
                    <Link
                      href={`/chat?p=${p.id}`}
                      onClick={() => rememberPartner(p.id)}
                      className={`${btn.base} ${btn.brand} ${btn.size.md}`}
                    >
                      Chatear
                    </Link>
                  ) : (
                    <span className="inline-flex h-11 items-center text-sm text-ink-soft">
                      {p.status === "selection_required" ? "Elígela para hablar" : "Conservada, sin chat"}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setDeleting(null);
                      setSaved(null);
                      setEditing(editing === p.id ? null : p.id);
                    }}
                    aria-expanded={editing === p.id}
                    className={`${btn.base} ${btn.ghost} ${btn.size.md}`}
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(null);
                      setSaved(null);
                      setDeleting(deleting === p.id ? null : p.id);
                    }}
                    aria-expanded={deleting === p.id}
                    className={`${btn.base} ${btn.ghost} ${btn.size.md}`}
                  >
                    Eliminar
                  </button>
                </div>
                {saved?.id === p.id && (
                  <p role="status" data-testid="partner-saved" className="mt-3 flex items-center gap-1.5 text-sm text-ink-soft">
                    <Icon name="check" className="h-4 w-4 text-brand" />
                    {saved.text}
                  </p>
                )}
                {editing === p.id && (
                  <EditPartner
                    partner={p}
                    onCancel={() => {
                      revealActions.current = p.id;
                      setEditing(null);
                    }}
                    onDone={(d) => {
                      apply(d);
                      revealActions.current = p.id;
                      setEditing(null);
                      setSaved({ id: p.id, text: `Se han guardado los cambios de ${d.partners.find((x) => x.id === p.id)?.name ?? p.name}.` });
                    }}
                  />
                )}
                {deleting === p.id && (
                  <DeletePartner
                    partner={p}
                    onDone={(d) => {
                      setDeleting(null);
                      if (!d.partners.length) return router.replace("/crear");
                      apply(d);
                      setNotice(`${p.name} se ha eliminado con su conversación y sus archivos. Tus otras parejas no se han tocado.`);
                    }}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>

      </main>
    </div>
  );
}

/**
 * Campos de texto a 16 px (text-base), aunque el formulario vaya en letra pequeña (text-sm): iOS Safari amplía la página
 * al enfocar un campo de menos de 16 px y no la devuelve al quitarlo, así que tras eliminar una pareja la página quedaba
 * ampliada, con desplazamiento lateral y había que pellizcar para recuperarla.
 */
const FIELD = "h-11 w-full rounded-xl border border-line bg-cream px-3 text-base outline-none focus:border-brand";

/**
 * «Editar pareja»: solo el nombre y la voz se pueden cambiar. La identidad y el aspecto (identidad, edad, descripción
 * física y retrato) se muestran en modo lectura: se fijan al crearla y el servidor rechaza cualquier cambio.
 * Al abrirse, la página se desplaza hasta el encabezado del formulario (con el nombre a la vista), sin dar el foco a
 * ningún campo: no se abre el teclado.
 */
function EditPartner({ partner, onDone, onCancel }: { partner: PartnerSummary; onDone: (d: Data) => void; onCancel: () => void }) {
  const [name, setName] = useState(partner.name);
  const [voiceId, setVoiceId] = useState(partner.voiceId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nameRef = useRef<HTMLLabelElement>(null);
  const identity = partner.identity ?? null;
  const voiceChanged = voiceId !== (partner.voiceId ?? "");
  const nameChanged = name.trim() !== partner.name;
  const voiceOk = !identity || !voiceId || voiceFitsIdentity(voiceId, identity);

  // Al abrir: hasta el inicio del formulario, cuando ya está pintado y su posición es estable.
  useEffect(() => {
    if (!headingRef.current) return;
    return revealWhenStable(headingRef.current, nameRef.current ?? headingRef.current, "start");
  }, []);

  async function save() {
    const mod = moderateText(name, { media: true });
    if (!mod.allowed) return setError(mod.reason);
    setBusy(true);
    setError(null);
    try {
      // Solo nombre y voz: nada más viaja al servidor.
      const body: { name?: string; voiceId?: string } = {};
      if (nameChanged) body.name = name.trim();
      if (voiceId && voiceChanged) body.voiceId = voiceId;
      onDone(await api<Data>(`/api/partners/${partner.id}`, { method: "PATCH", body }));
    } catch (e) {
      setError(errorText(e, "No se pudieron guardar los cambios."));
    } finally {
      setBusy(false);
    }
  }

  const created = new Date(partner.createdAt);
  return (
    <section aria-labelledby={`edit-${partner.id}`} data-testid="edit-partner" className="mt-4 border-t border-line/70 pt-4 text-sm">
      <h2 id={`edit-${partner.id}`} ref={headingRef} className="scroll-mt-[calc(env(safe-area-inset-top)+1rem)] font-display text-lg font-bold">
        Editar pareja
      </h2>

      <div className="mt-3 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-brand-deep">Personalización</h3>
        <label ref={nameRef} className="block">
          <span className="mb-1 block font-semibold">Nombre</span>
          <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className={FIELD} />
        </label>
        <VoicePicker name={`voice-${partner.id}`} identity={identity} value={voiceId || null} onChange={setVoiceId} />
      </div>

      <div data-testid="partner-permanent" className="mt-5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-brand-deep">Identidad y apariencia</h3>
        <dl className="mt-2 divide-y divide-line/70 rounded-2xl border border-line bg-cream px-4">
          <div className="flex items-baseline justify-between gap-4 py-2.5">
            <dt className="text-ink-soft">Género</dt>
            <dd className="text-right font-semibold">{identity ? identityLabel(identity) : "Sin indicar"}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-4 py-2.5">
            <dt className="text-ink-soft">Edad</dt>
            <dd className="text-right font-semibold">{partner.age ? `${partner.age} años` : "Sin indicar"}</dd>
          </div>
          <div className="py-2.5">
            <dt className="text-ink-soft">Descripción física</dt>
            <dd className="mt-1 whitespace-pre-line break-words leading-relaxed">{partner.appearance}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-4 py-2.5">
            <dt className="text-ink-soft">Retrato</dt>
            <dd className="text-right">El de su foto de perfil</dd>
          </div>
          {!Number.isNaN(created.getTime()) && (
            <div className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="text-ink-soft">Creada el</dt>
              <dd className="text-right">{created.toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" })}</dd>
            </div>
          )}
        </dl>
        <p className="mt-2 text-xs leading-relaxed text-ink-soft">
          La identidad y el aspecto de tu pareja se mantienen desde su creación. Para cambiarlos, tendrás que crear una pareja nueva.
        </p>
      </div>

      {error && (
        <p role="alert" className="mt-3 text-brand-deep">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || !name.trim() || !voiceOk || (!nameChanged && !voiceChanged)}
          onClick={() => void save()}
          className={`${btn.base} ${btn.primary} ${btn.size.md}`}
        >
          {busy ? "Guardando…" : "Guardar cambios"}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
          Cancelar
        </button>
      </div>
    </section>
  );
}

function DeletePartner({ partner, onDone }: { partner: PartnerSummary; onDone: (d: Data) => void }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ok = typed.trim() === partner.name.trim() && !busy;
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // Al abrir: si la confirmación queda fuera de la pantalla, se lleva a la vista (sin foco: no abre el teclado).
  useEffect(() => {
    if (!boxRef.current) return;
    return revealWhenStable(boxRef.current, buttonRef.current ?? boxRef.current, "start");
  }, []);

  async function remove() {
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const d = await api<Data>(`/api/partners/${partner.id}`, { method: "DELETE", body: { confirm: typed.trim() } });
      // El formulario desaparece con la pareja: se suelta antes el foco para cerrar el teclado del móvil.
      (document.activeElement as HTMLElement | null)?.blur();
      onDone(d);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "No se pudo eliminar la pareja.");
      setBusy(false);
    }
  }

  return (
    <div ref={boxRef} data-testid="delete-partner" className="mt-4 scroll-mt-[calc(env(safe-area-inset-top)+1rem)] space-y-3 border-t border-line/70 pt-4 text-sm">
      <p>
        Se borrarán definitivamente {partner.name}, vuestra conversación, sus recuerdos, fotos, vídeos y notas de voz. Tus otras parejas, tu plan y
        tus créditos no cambian. No se puede deshacer.
      </p>
      <label className="block">
        <span className="mb-1 block font-semibold">Para confirmar, escribe «{partner.name}»</span>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className={FIELD} />
      </label>
      {error && (
        <p role="alert" className="text-brand-deep">
          {error}
        </p>
      )}
      <button ref={buttonRef} type="button" disabled={!ok} onClick={() => void remove()} className={`${btn.base} ${btn.brand} ${btn.size.md}`}>
        {busy ? "Eliminando…" : `Eliminar a ${partner.name}`}
      </button>
    </div>
  );
}
