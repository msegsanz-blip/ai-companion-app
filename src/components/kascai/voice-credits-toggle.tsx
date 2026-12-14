"use client";

import { useState } from "react";

/** Texto exacto de la autorización (decisión del usuario, F3). */
export const VOICE_CREDITS_LABEL = "Utilizar mis créditos para notas de voz adicionales";

/** «Cada nota de voz adicional consume 1 crédito…». El precio sale del catálogo (tarifa `audio`). */
export function voiceCreditsHelp(price: number): string {
  const each = `${price} ${price === 1 ? "crédito" : "créditos"}`;
  return (
    `Cada nota de voz adicional consume ${each}. Solo se usa cuando ya no te quedan notas incluidas en tu plan. ` +
    "Mientras esté activada no te pediremos confirmar cada nota, y puedes desactivarla cuando quieras. Si una nota falla, no se descuenta nada."
  );
}

/**
 * Autorización voluntaria y revocable para usar créditos en notas de voz adicionales. Desactivada por defecto: el
 * servidor la guarda (wallets.voice_auto_credits) y solo con ella activada cobra una nota sin confirmar cada una.
 */
export function VoiceCreditsToggle({ enabled, price, onChange }: { enabled: boolean; price: number; onChange?: (enabled: boolean) => void }) {
  const [value, setValue] = useState(enabled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/account/voice-credits", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: next }) });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(typeof d?.error === "string" ? d.error : "No se ha podido guardar. Inténtalo de nuevo.");
      setValue(d?.enabled === true);
      onChange?.(d?.enabled === true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se ha podido guardar. Inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-testid="voice-credits" data-enabled={value ? "1" : "0"}>
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          data-testid="voice-credits-toggle"
          className="mt-0.5 h-5 w-5 shrink-0 accent-brand"
          checked={value}
          disabled={busy}
          onChange={(e) => void toggle(e.target.checked)}
        />
        <span>
          <span className="font-semibold text-ink">{VOICE_CREDITS_LABEL}</span>
          <span className="mt-1 block text-ink-soft">{voiceCreditsHelp(price)}</span>
          <span className="mt-1 block text-xs font-semibold text-ink-soft" role="status">
            {busy ? "Guardando…" : value ? "Activada" : "Desactivada"}
          </span>
        </span>
      </label>
      {error && (
        <p role="alert" className="mt-2 text-sm text-brand-deep">
          {error}
        </p>
      )}
    </div>
  );
}
