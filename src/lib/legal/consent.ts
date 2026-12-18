/**
 * Consentimiento previo a la compra (TRLGDCU arts. 98, 103.m y 108; LSSI-CE art. 27). Es obligatorio porque forma
 * parte de la contratación: sin aceptar las condiciones no hay contrato. No incluye nada opcional (ni publicidad ni
 * cookies). La misma casilla se exige en la interfaz y en el servidor, y se registra con la versión de los textos.
 */
export const PURCHASE_CONSENT = {
  plan: "Acepto las condiciones de contratación y pido que el servicio empiece de inmediato. Si desisto en los 14 días siguientes, pagaré la parte del servicio ya prestada.",
  pack: "Acepto las condiciones de contratación y que los créditos se entreguen al momento. Entiendo que, una vez abonados en mi cuenta, pierdo el derecho de desistimiento.",
} as const;

/** Documento de legal_acceptances que corresponde a cada compra (valores admitidos por la migración 0007). */
export const PURCHASE_DOCUMENT = { plan: "contract", pack: "credits" } as const;
