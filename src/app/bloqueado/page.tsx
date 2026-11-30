export default function BlockedPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center px-8 text-center">
      <h1 className="font-display text-2xl font-semibold">Acceso no disponible</h1>
      <p className="mt-3 text-[15px] leading-relaxed text-white/60">
        Este servicio es exclusivamente para personas mayores de edad. No es posible acceder.
      </p>
    </main>
  );
}
