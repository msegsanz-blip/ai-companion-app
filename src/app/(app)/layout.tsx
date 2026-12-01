/**
 * Zona de la aplicación (crear pareja y chat). Mantiene temporalmente el aspecto
 * oscuro de Alma hasta que sus fases de rediseño (creación y chat) lo sustituyan.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="app-dark min-h-dvh">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col">{children}</div>
    </div>
  );
}
