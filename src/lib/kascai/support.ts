import { COMPANY } from "../legal/company.ts";

/**
 * Correo público de contacto y soporte. Por defecto el de los textos legales (info@lofyou.com, buzón real y operativo);
 * NEXT_PUBLIC_SUPPORT_EMAIL, si está definida y no vacía, lo sustituye. Si su valor no parece un correo, no se muestra
 * nada (nunca una dirección inventada o rota).
 */
export function supportEmail(value: string | undefined = process.env.NEXT_PUBLIC_SUPPORT_EMAIL): string | null {
  const v = value?.trim() || COMPANY.email;
  return /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(v) ? v : null;
}
