export default function BlockedPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-8 text-center">
      <h1 className="font-display text-2xl font-bold tracking-tight">Acceso no disponible</h1>
      <p className="mt-3 text-[15px] leading-relaxed text-ink-soft">
        Este servicio es exclusivamente para personas mayores de edad. No es posible acceder.
      </p>
    </main>
  );
}
