"use client";

import { ErrorScreen } from "@/components/kascai/error-screen";

/**
 * Error inesperado al mostrar una página (UX-020): mensaje en español, «Reintentar» y «Volver al inicio». En
 * producción Next no envía el texto del error del servidor; solo su identificador (digest), que se muestra como
 * código de soporte para localizarlo en los registros.
 */
export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return (
    <ErrorScreen
      title="Algo no ha ido bien"
      message="No hemos podido mostrar esta página. Inténtalo de nuevo en unos segundos."
      code={digest}
      onRetry={retry}
    />
  );
}
