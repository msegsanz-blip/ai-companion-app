/**
 * Datos del titular de Kascai, en un único lugar para todos los textos legales y los correos.
 *
 * Fuente: textos legales publicados en rolkyn.com (privacidad, términos y cookies, consultados el 18-12-2026). El
 * titular de Kascai es el mismo que el de Rolkyn. Solo se copian los datos que aparecen allí literalmente.
 * Un valor `null` significa «no verificado»: se muestra como pendiente y NUNCA se completa por deducción.
 *  - NIF: no aparece en ningún documento publicado de Rolkyn.
 *  - Código postal: Rolkyn publica «608960» (seis cifras, erróneo); no se corrige sin confirmación.
 *  - Inscripción registral: Rolkyn solo indica «Registro mercantil de Barcelona», sin tomo, folio ni hoja.
 */
export const COMPANY = {
  legalName: "GAMINGDO, S.L.",
  nif: null as string | null,
  street: "Calle Rosa Leveroni 10, Planta Baja",
  postalCode: null as string | null,
  city: "Sant Just Desvern",
  province: "Barcelona",
  country: "España",
  registry: "Registro Mercantil de Barcelona",
  registryDetails: null as string | null,
  /** Buzón de soporte y privacidad: el mismo que ya usan los correos de Kascai como dirección de respuesta. */
  email: "help@kascai.com",
  /** Delegado de protección de datos: no consta. */
  dpoEmail: null as string | null,
  brand: "Kascai",
} as const;

/** Marca de dato pendiente para los textos legales (se resalta al mostrarse). */
export const pending = (what: string) => `[[pendiente: ${what}]]`;

export const companyNif = () => COMPANY.nif ?? pending("NIF");
export const companyAddress = () =>
  `${COMPANY.street}, ${COMPANY.postalCode ?? pending("código postal")} ${COMPANY.city} (${COMPANY.province}), ${COMPANY.country}`;
export const companyRegistry = () => `${COMPANY.registry}, ${COMPANY.registryDetails ?? pending("tomo, folio, hoja e inscripción")}`;

/** Línea breve del titular (pie de correos y de páginas legales). Sin marcas de pendiente: solo datos verificados. */
export const companyLine = () => `${COMPANY.brand} es un servicio de ${COMPANY.legalName} · ${COMPANY.street}, ${COMPANY.city} (${COMPANY.province})`;
