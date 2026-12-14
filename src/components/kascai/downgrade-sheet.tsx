"use client";

import { useState } from "react";
import { Sheet, primaryButton, secondaryButton } from "@/components/kascai/sheet";

type Partner = { id: string; name: string; portraitUrl: string };
type Target = { id: string; name: string; price: string; maxPartners: number };

const fmt = (iso: string) => new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" });
const list = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} y ${names.at(-1)}`);

/**
 * Bajada de plan al final del periodo pagado (F4). Si hay más parejas de las que permite el plan nuevo, el usuario
 * elige EXPRESAMENTE cuáles conserva y confirma que las demás se eliminarán DEFINITIVAMENTE cuando el cambio sea
 * efectivo (sin recuperación). El servidor vuelve a comprobarlo todo; nada se elimina antes de esa fecha.
 */
export function DowngradeSheet({
  currentName,
  target,
  periodEnd,
  partners,
  onClose,
  onDone,
}: {
  currentName: string;
  target: Target;
  periodEnd: string;
  partners: Partner[];
  onClose: () => void;
  onDone: (r: { at: string; retired: string[] }) => void;
}) {
  const needsChoice = partners.length > target.maxPartners;
  const [keep, setKeep] = useState<string[]>([]);
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key] = useState(() => crypto.randomUUID());
  const retired = needsChoice && keep.length === target.maxPartners ? partners.filter((p) => !keep.includes(p.id)).map((p) => p.name) : [];
  const ready = !needsChoice || (keep.length === target.maxPartners && understood);

  async function submit() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/downgrade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetPlan: target.id, keepIds: needsChoice ? keep : [], confirmRetire: needsChoice ? understood : undefined, idempotencyKey: key }),
      }).catch(() => null);
      const d = ((await res?.json().catch(() => null)) ?? {}) as { error?: unknown; scheduled?: { at: string } };
      if (!res?.ok || !d.scheduled) throw new Error(typeof d.error === "string" ? d.error : "No se ha podido programar el cambio. No ha cambiado nada; inténtalo de nuevo.");
      onDone({ at: d.scheduled.at, retired });
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se ha podido programar el cambio.");
      setBusy(false);
    }
  }

  return (
    <Sheet
      title={`Pasar a ${target.name}`}
      testId="downgrade-sheet"
      busy={busy}
      onClose={onClose}
      actions={
        <>
          <button type="button" onClick={onClose} disabled={busy} className={secondaryButton}>
            Cancelar
          </button>
          <button type="button" data-testid="downgrade-confirm" disabled={!ready || busy} onClick={() => void submit()} className={primaryButton}>
            {busy ? "Programando…" : `Programar cambio a ${target.name}`}
          </button>
        </>
      }
    >
      <p className="text-sm text-ink-soft">
        Seguirás con {currentName} hasta el <strong className="text-ink">{fmt(periodEnd)}</strong>, sin perder nada de lo que has pagado. Desde ese día
        pagarás {target.price} al mes con {target.name}. Puedes anular el cambio antes de esa fecha.
      </p>
      {needsChoice && (
        <fieldset className="mt-4">
          <legend className="text-sm font-semibold text-ink">
            {target.name} permite {target.maxPartners === 1 ? "1 pareja" : `${target.maxPartners} parejas`}. Elige {target.maxPartners === 1 ? "la que quieres" : "las que quieres"} conservar:
          </legend>
          <div className="mt-2 space-y-1.5">
            {partners.map((p) => {
              const checked = keep.includes(p.id);
              const full = !checked && keep.length >= target.maxPartners;
              return (
                <label key={p.id} className={`flex items-center gap-3 rounded-xl px-2 py-1.5 ${full ? "opacity-50" : "hover:bg-cream-2"}`}>
                  <input
                    type="checkbox"
                    data-keep={p.id}
                    checked={checked}
                    disabled={full || busy}
                    onChange={() => {
                      setUnderstood(false);
                      setKeep((k) => (k.includes(p.id) ? k.filter((x) => x !== p.id) : [...k, p.id]));
                    }}
                    className="h-4 w-4 accent-brand"
                  />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.portraitUrl} alt="" className="h-9 w-9 rounded-full object-cover" />
                  <span className="font-semibold">{p.name}</span>
                </label>
              );
            })}
          </div>
          {retired.length > 0 && (
            <div className="mt-3 rounded-2xl border border-brand/30 bg-brand-soft px-3 py-2 text-sm text-brand-deep" data-testid="downgrade-retire">
              <p>
                El {fmt(periodEnd)} se eliminará{retired.length > 1 ? "n" : ""} definitivamente <strong>{list(retired)}</strong>: perderás{" "}
                {retired.length > 1 ? "esas parejas" : "esa pareja"}, vuestras conversaciones, sus recuerdos y sus archivos (fotos, vídeos y notas de voz).
                No se podrá recuperar. Hasta esa fecha puedes anular el cambio.
              </p>
              <label className="mt-2 flex items-start gap-2 text-ink">
                <input
                  type="checkbox"
                  data-testid="downgrade-understood"
                  checked={understood}
                  disabled={busy}
                  onChange={(e) => setUnderstood(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-brand"
                />
                <span>
                  Entiendo que el {fmt(periodEnd)} se eliminará{retired.length > 1 ? "n" : ""} definitivamente {list(retired)}, con sus conversaciones,
                  recuerdos y archivos, y que no podré recuperar{retired.length > 1 ? "las" : "la"}.
                </span>
              </label>
            </div>
          )}
        </fieldset>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-brand-deep">
          {error}
        </p>
      )}
    </Sheet>
  );
}
