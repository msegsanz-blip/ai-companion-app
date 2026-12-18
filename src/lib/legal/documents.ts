import type { Offer } from "../kascai/offer.ts";
import { avisoLegal } from "./docs/aviso-legal.ts";
import { contenido } from "./docs/contenido.ts";
import { contratacion } from "./docs/contratacion.ts";
import { cookies } from "./docs/cookies.ts";
import { privacidad } from "./docs/privacidad.ts";
import { terminos } from "./docs/terminos.ts";
import type { LegalBlock, LegalDoc, LegalDocKey } from "./types.ts";

/** Documento legal por clave. Solo las condiciones de contratación dependen del catálogo vigente. */
export function legalDocument(key: LegalDocKey, offer: Offer | null): LegalDoc {
  switch (key) {
    case "aviso-legal":
      return avisoLegal();
    case "terminos":
      return terminos();
    case "contratacion":
      return contratacion(offer);
    case "privacidad":
      return privacidad();
    case "cookies":
      return cookies();
    case "contenido":
      return contenido();
  }
}

const blockText = (b: LegalBlock): string[] =>
  typeof b === "string" ? [b] : "list" in b ? b.list : "note" in b ? [b.note] : [...b.table.head, ...b.table.rows.flat()];

/** Todo el texto de un documento (para pruebas: datos pendientes, referencias prohibidas, coherencia). */
export function documentText(doc: LegalDoc): string {
  return [doc.title, doc.summary, ...doc.sections.flatMap((s) => [s.title, ...s.blocks.flatMap(blockText)])].join("\n");
}

/** Datos marcados como pendientes de verificar en un documento. */
export function pendingItems(doc: LegalDoc): string[] {
  return [...new Set([...documentText(doc).matchAll(/\[\[pendiente: ([^\]]+)\]\]/g)].map((m) => m[1]))];
}
