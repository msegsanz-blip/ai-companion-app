"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KascaiLogo } from "@/components/kascai/brand";
import { Icon } from "@/components/kascai/icons";
import { AccountMenu } from "@/components/kascai/account-menu";
import { btn } from "@/components/kascai/ui";
import { ErrorScreen } from "@/components/kascai/error-screen";
import { api, ApiError, errorText, rememberPartner, uiError, type UiError, type PartnerSummary, type PartnersResponse } from "@/lib/client/api";
import { MAX_APPEARANCE_LENGTH, moderateText } from "@/lib/safety/moderation";
import { IdentityPicker } from "@/components/kascai/identity-picker";
import { VoicePicker } from "@/components/kascai/voice-picker";
import { partnersLine } from "@/lib/kascai/quotas";
import { identityLabel, type PartnerIdentity, voiceById, voiceFitsIdentity, voiceSummary } from "@/lib/voice/catalog";

type Data = Omit<PartnersResponse, "mode">;

/**
 * «Mis parejas»: tarjetas con foto y nombre, estado (activa, conservada o pendiente de elegir), chatear, editar, eliminar y crear.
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

  const apply = useCallback((d: PartnersResponse | (Data & { ok?: boolean })) => {
    setData((prev) => ({
      partners: d.partners,
      planLimit: d.planLimit,
      accountMax: d.accountMax,
      canCreate: d.canCreate,
      state: d.state,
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
      })
      .catch((e) => !cancelled && setLoadError(uiError(e, "No se pudieron cargar tus parejas.")));
    return () => {
      cancelled = true;
    };
  }, [apply, router]);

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
  const summary =
    partnersLine({ held: data.held ?? data.partners.length, allowance, active: activeCount, state: data.state ?? "plan" }) ??
    `${activeCount} de ${allowance} parejas en tu plan`;
  const canChoose = blockedCount > 0 || data.selectionRequired === true;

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
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight">Mis parejas</h1>
            <p data-testid="partners-line" className="mt-2 text-ink-soft">
              {summary}
            </p>
          </div>
          {data.canCreate === "allowed" ? (
            <Link href="/crear" className={`${btn.base} ${btn.brand} ${btn.size.md}`}>
              <Icon name="plus" className="h-4 w-4" /> Crear pareja
            </Link>
          ) : null}
        </div>

        {data.canCreate !== "allowed" && (
          <p className="mt-5 rounded-2xl border border-line bg-paper px-4 py-3 text-sm text-ink-soft">
            {creditsOnly ? (
              <>
                Sin suscripción puedes seguir con 1 pareja usando créditos. Para crear otra o hablar con varias, elige un plan.{" "}
                <Link href="/planes" className="font-semibold text-brand-deep underline underline-offset-2">
                  Ver planes
                </Link>
              </>
            ) : data.canCreate === "account_limit" ? (
              <>Has alcanzado el máximo de {data.accountMax} parejas de tu plan. Para crear otra, elimina una de las actuales.</>
            ) : (
              <>
                Tu plan permite {data.planLimit === 1 ? "1 pareja activa" : `${data.planLimit} parejas activas`}. Con Basic puedes tener 2 y con Premium, 3.{" "}
                <Link href="/planes" className="font-semibold text-brand-deep underline underline-offset-2">
                  Ver planes
                </Link>
              </>
            )}
          </p>
        )}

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
                <div className="mt-4 flex flex-wrap gap-2">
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
                      setDeleting(deleting === p.id ? null : p.id);
                    }}
                    aria-expanded={deleting === p.id}
                    className={`${btn.base} ${btn.ghost} ${btn.size.md}`}
                  >
                    Eliminar
                  </button>
                </div>
                {editing === p.id && (
                  <EditPartner
                    partner={p}
                    onDone={(d) => {
                      apply(d);
                      setEditing(null);
                      setNotice(`Se han guardado los cambios de ${d.partners.find((x) => x.id === p.id)?.name ?? p.name}.`);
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

function EditPartner({ partner, onDone }: { partner: PartnerSummary; onDone: (d: Data) => void }) {
  const [name, setName] = useState(partner.name);
  const [appearance, setAppearance] = useState(partner.appearance);
  const [voiceId, setVoiceId] = useState(partner.voiceId ?? "");
  const [identity, setIdentity] = useState<PartnerIdentity | null>(partner.identity ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedVoice = voiceById(partner.voiceId);
  // Cambiar la identidad no cambia la voz guardada: si la actual no es de su grupo, hay que elegir una antes de guardar.
  const voiceChanged = voiceId !== (partner.voiceId ?? "");
  const identityChanged = identity !== (partner.identity ?? null);
  const needsVoice = identity !== null && (identityChanged || voiceChanged) && !voiceFitsIdentity(voiceId, identity);

  async function save() {
    if (needsVoice) return setError("Elige una de las cuatro voces de esta identidad antes de guardar.");
    const mod = moderateText(`${name} ${appearance}`, { media: true });
    if (!mod.allowed) return setError(mod.reason);
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, string> = {};
      if (name.trim() !== partner.name) body.name = name.trim();
      if (appearance.trim() !== partner.appearance) body.appearance = appearance.trim();
      if (identity && identityChanged) body.identity = identity;
      if (voiceId && voiceChanged) body.voiceId = voiceId;
      onDone(await api<Data>(`/api/partners/${partner.id}`, { method: "PATCH", body }));
    } catch (e) {
      setError(errorText(e, "No se pudieron guardar los cambios."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 space-y-3 border-t border-line/70 pt-4 text-sm">
      <label className="block">
        <span className="mb-1 block font-semibold">Nombre</span>
        <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className="h-11 w-full rounded-xl border border-line bg-cream px-3 outline-none focus:border-brand" />
      </label>
      <label className="block">
        <span className="mb-1 block font-semibold">Descripción física</span>
        <textarea
          value={appearance}
          maxLength={MAX_APPEARANCE_LENGTH}
          rows={4}
          onChange={(e) => setAppearance(e.target.value)}
          className="w-full resize-none rounded-xl border border-line bg-cream px-3 py-2 outline-none focus:border-brand"
        />
        <span className="mt-1 block text-xs text-ink-soft">El retrato no cambia: se usa como referencia de su cara en fotos y vídeos.</span>
      </label>
      <IdentityPicker
        name={`identity-${partner.id}`}
        value={identity}
        size="md"
        onChange={setIdentity}
        hint={partner.identity ? undefined : "Sin indicar. Elígela para ver sus voces; mientras tanto el chat funciona con normalidad."}
      />
      {identity ? (
        <>
          <VoicePicker key={identity} name={`voice-${partner.id}`} identity={identity} value={voiceId || null} onChange={setVoiceId} />
          {needsVoice && (
            <p className="rounded-xl border border-gold/50 bg-gold/10 px-3 py-2 text-xs text-ink" data-testid="voice-required">
              {savedVoice ? `Su voz actual (${savedVoice.label}) no está entre las voces de «${identityLabel(identity)}».` : "Todavía no tiene una voz de este grupo."}{" "}
              Elige una para guardar los cambios.
            </p>
          )}
        </>
      ) : (
        savedVoice && <p className="text-xs text-ink-soft">Voz actual: {voiceSummary(savedVoice)}.</p>
      )}
      {error && (
        <p role="alert" className="text-brand-deep">
          {error}
        </p>
      )}
      <button type="button" disabled={busy || needsVoice || !name.trim() || appearance.trim().length < 10} onClick={() => void save()} className={`${btn.base} ${btn.primary} ${btn.size.md}`}>
        {busy ? "Guardando…" : "Guardar cambios"}
      </button>
    </div>
  );
}

function DeletePartner({ partner, onDone }: { partner: PartnerSummary; onDone: (d: Data) => void }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ok = typed.trim() === partner.name.trim() && !busy;

  async function remove() {
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await api<Data>(`/api/partners/${partner.id}`, { method: "DELETE", body: { confirm: typed.trim() } }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "No se pudo eliminar la pareja.");
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 space-y-3 border-t border-line/70 pt-4 text-sm">
      <p>
        Se borrarán definitivamente {partner.name}, vuestra conversación, sus recuerdos, fotos, vídeos y notas de voz. Tus otras parejas, tu plan y
        tus créditos no cambian. No se puede deshacer.
      </p>
      <label className="block">
        <span className="mb-1 block font-semibold">Para confirmar, escribe «{partner.name}»</span>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="h-11 w-full rounded-xl border border-line bg-cream px-3 outline-none focus:border-brand" />
      </label>
      {error && (
        <p role="alert" className="text-brand-deep">
          {error}
        </p>
      )}
      <button type="button" disabled={!ok} onClick={() => void remove()} className={`${btn.base} ${btn.brand} ${btn.size.md}`}>
        {busy ? "Eliminando…" : `Eliminar a ${partner.name}`}
      </button>
    </div>
  );
}
