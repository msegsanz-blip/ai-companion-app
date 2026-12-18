/**
 * Estructura de los documentos legales. El texto admite un marcado mínimo en línea:
 *   **negrita** · [texto](/ruta o mailto:) · [[pendiente: dato]] (dato no verificado; se resalta).
 */
export type LegalBlock =
  | string
  | { list: string[] }
  | { table: { head: string[]; rows: string[][] } }
  | { note: string };

export type LegalSection = { id: string; title: string; blocks: LegalBlock[] };

export type LegalDoc = {
  title: string;
  /** Resumen de una o dos frases que se muestra arriba, antes del índice. */
  summary: string;
  sections: LegalSection[];
};

export const LEGAL_DOC_KEYS = ["aviso-legal", "terminos", "contratacion", "privacidad", "cookies", "contenido"] as const;
export type LegalDocKey = (typeof LEGAL_DOC_KEYS)[number];

export const LEGAL_TITLES: Record<LegalDocKey, string> = {
  "aviso-legal": "Aviso legal",
  terminos: "Términos de uso",
  contratacion: "Condiciones de contratación",
  privacidad: "Política de privacidad",
  cookies: "Política de cookies",
  contenido: "Normas de contenido",
};

/** Fecha de la versión vigente de los textos (la misma que se registra al aceptarlos). */
export const LEGAL_UPDATED = "18 de diciembre de 2026";
