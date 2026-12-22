"use client";

import { useState } from "react";

/** Textos exactos de la autorización (decisión del usuario). */
export const AUTO_CREDITS_LABEL = "Usar mis créditos automáticamente";
export const AUTO_CREDITS_HELP =
  "Cuando agotes las prestaciones incluidas en tu plan, podrás seguir utilizando fotos, vídeos y notas de voz con tus créditos, sin confirmar cada uso";

/**
 * «Usar mis créditos automáticamente» (0029), solo en «Planes y créditos». Desactivada por defecto; solo se activa con
 * este gesto expreso y se puede retirar en cualquier momento. La guarda y la aplica el servidor en cada reserva.
 * `voiceOnly`: permiso anterior (0022) solo para notas de voz, que se conserva tal cual hasta que el usuario autorice el
 * uso general; aquí se puede retirar.
 */
export function AutoCreditsToggle({ enabled, voiceOnly, prices }: { enabled: boolean; voiceOnly: boolean; prices: { photo?: number; video_5s?: number; audio?: number } }) {
  const [value, setValue] = useState(enabled);
  const [legacy, setLegacy] = useState(voiceOnly && !enabled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function post(url: string, next: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: next }) });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(typeof d?.error === "string" ? d.error : "No se ha podido guardar. Inténtalo de nuevo.");
      return d as { enabled?: boolean; voice?: boolean };
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se ha podido guardar. Inténtalo de nuevo.");
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function toggle(next: boolean) {
    const d = await post("/api/account/auto-credits", next);
    if (!d) return;
    setValue(d.enabled === true);
    setLegacy(false); // activarla o retirarla sustituye el permiso anterior solo de voz
  }
  async function dropLegacy() {
    if (await post("/api/account/voice-credits", false)) setLegacy(false);
  }
  const c = (n?: number) => (typeof n === "number" ? `${n} ${n === 1 ? "crédito" : "créditos"}` : null);
  const costs = [c(prices.photo) && `foto, ${c(prices.photo)}`, c(prices.video_5s) && `vídeo, ${c(prices.video_5s)}`, c(prices.audio) && `nota de voz, ${c(prices.audio)}`].filter(Boolean);

  return (
    <div id="uso-automatico" data-testid="auto-credits" data-enabled={value ? "1" : "0"} className="scroll-mt-24">
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          data-testid="auto-credits-toggle"
          className="mt-0.5 h-5 w-5 shrink-0 accent-brand"
          checked={value}
          disabled={busy}
          onChange={(e) => void toggle(e.target.checked)}
        />
        <span>
          <span className="font-semibold text-ink">{AUTO_CREDITS_LABEL}</span>
          <span className="mt-1 block text-ink-soft">{AUTO_CREDITS_HELP}.</span>
          {costs.length > 0 && <span className="mt-1 block text-xs text-ink-soft">Cada uso: {costs.join(" · ")}. Si algo falla, no se descuenta nada.</span>}
          <span className="mt-1 block text-xs font-semibold text-ink-soft" role="status">
            {busy ? "Guardando…" : value ? "Activado" : "Desactivado"}
          </span>
        </span>
      </label>
      {legacy && (
        <p data-testid="auto-credits-voice-only" className="mt-3 rounded-2xl bg-cream-2 px-3 py-2 text-xs text-ink-soft">
          Ahora mismo tienes autorizado el uso automático de créditos solo para notas de voz.{" "}
          <button type="button" disabled={busy} onClick={() => void dropLegacy()} className="inline-flex min-h-9 items-center font-semibold text-brand-deep underline underline-offset-2">
            Retirar
          </button>
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-brand-deep">
          {error}
        </p>
      )}
    </div>
  );
}
