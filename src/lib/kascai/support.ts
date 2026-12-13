/**
 * Correo de soporte (decisión (k)): configurable con NEXT_PUBLIC_SUPPORT_EMAIL. No hay dirección por defecto: si no
 * está definida o no parece un correo, no se muestra nada. Antes del lanzamiento debe existir una dirección real y
 * operativa (ver docs/PLAN_CORRECCION_UX_KASCAI.md, bloque E).
 */
export function supportEmail(value: string | undefined = process.env.NEXT_PUBLIC_SUPPORT_EMAIL): string | null {
  const v = value?.trim();
  return v && /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(v) ? v : null;
}
