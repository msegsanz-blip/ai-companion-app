/**
 * Datos del titular de Kascai, en un único lugar para todos los textos legales y los correos.
 *
 * Fuentes: denominación y domicilio, de los textos legales publicados en rolkyn.com (mismo titular; consultados el
 * 18-12-2026); NIF y código postal, facilitados por el titular el 18-12-2026 (Rolkyn no publica el NIF y su código
 * postal, «608960», era una errata).
 * Solo se incluyen datos confirmados: nada se muestra vacío ni como provisional. Los datos de inscripción registral
 * no se publican por decisión del titular (pendiente de revisión interna, ver docs/LEGAL_CHECKLIST.md).
 */
export const COMPANY = {
  legalName: "GAMINGDO, S.L.",
  nif: "B16937187",
  street: "Calle Rosa Leveroni 10, Planta Baja",
  postalCode: "08960",
  city: "Sant Just Desvern",
  province: "Barcelona",
  country: "España",
  /** Correo de contacto comercial, de soporte y de privacidad que se muestra en los textos legales y en los correos. */
  email: "info@lofyou.com",
  /** Nombre comercial (siempre en minúsculas). El titular sigue siendo legalName. */
  brand: "lofyou",
} as const;

export const companyAddress = () => `${COMPANY.street}, ${COMPANY.postalCode} ${COMPANY.city} (${COMPANY.province}), ${COMPANY.country}`;

/** Línea breve del titular (pie de correos y de páginas legales). */
export const companyLine = () => `${COMPANY.brand} es un servicio de ${COMPANY.legalName} (NIF ${COMPANY.nif}) · ${COMPANY.street}, ${COMPANY.postalCode} ${COMPANY.city} (${COMPANY.province})`;
