import { Icon } from "./icons";

/**
 * Vista previa ilustrada de una conversación (sin fotos de personas reales ni
 * recursos de terceros): texto, nota de voz y foto representada con un degradado.
 */
export function ChatPreview() {
  return (
    <div className="relative mx-auto w-full max-w-[360px]" aria-label="Ejemplo de conversación en Kascai" role="img">
      <div aria-hidden className="absolute -inset-6 -z-10 rounded-[3rem] bg-gradient-to-br from-brand-soft via-cream-2 to-transparent blur-2xl" />
      <div className="overflow-hidden rounded-[2rem] border border-line bg-paper shadow-soft">
        <div className="flex items-center gap-3 border-b border-line px-5 py-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-brand to-gold font-display text-sm font-bold text-paper">
            N
          </span>
          <div className="leading-tight">
            <p className="font-semibold">Nora</p>
            <p className="text-xs text-ink-soft">en línea</p>
          </div>
        </div>

        <div className="space-y-3 px-4 py-5 text-[14px] leading-snug">
          <Bubble side="left">¡Hola! Hoy me he acordado de ti cuando he pasado por esa librería de la que me hablaste 📚</Bubble>
          <Bubble side="right">¿En serio? ¿Te has comprado algo?</Bubble>

          <div className="flex justify-start">
            <div className="flex w-[78%] items-center gap-3 rounded-3xl rounded-bl-md bg-cream-2 px-3 py-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand text-paper">
                <Icon name="play" className="ml-0.5 h-3.5 w-3.5" />
              </span>
              <span className="flex h-6 flex-1 items-center gap-[3px]" aria-hidden>
                {[5, 9, 14, 8, 18, 11, 6, 15, 10, 19, 7, 12, 16, 9, 5, 11, 14, 8].map((h, i) => (
                  <span key={i} className="w-[3px] rounded-full bg-brand/70 animate-wave" style={{ height: h, animationDelay: `${i * 70}ms` }} />
                ))}
              </span>
              <span className="text-[11px] tabular-nums text-ink-soft">0:12</span>
            </div>
          </div>

          <div className="flex justify-start">
            <div className="w-[62%] overflow-hidden rounded-3xl rounded-bl-md bg-cream-2">
              <div className="relative aspect-[4/5] bg-gradient-to-br from-gold/70 via-brand-soft to-brand/60">
                <span className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-gradient-to-t from-ink/40 to-transparent px-3 pb-2 pt-6 text-[11px] font-medium text-paper">
                  <Icon name="photo" className="h-3.5 w-3.5" /> Foto
                </span>
              </div>
              <p className="px-3 py-2">Mira lo que encontré ✨</p>
            </div>
          </div>

          <Bubble side="right">Me encanta. Mándame un audio y me lo cuentas 🙂</Bubble>
        </div>
      </div>
    </div>
  );
}

function Bubble({ side, children }: { side: "left" | "right"; children: React.ReactNode }) {
  const mine = side === "right";
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <p className={`max-w-[80%] rounded-3xl px-4 py-2.5 ${mine ? "rounded-br-md bg-ink text-paper" : "rounded-bl-md bg-cream-2 text-ink"}`}>
        {children}
      </p>
    </div>
  );
}
