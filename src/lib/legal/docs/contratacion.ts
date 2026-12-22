import { COMPANY, companyAddress } from "../company.ts";
import type { LegalBlock, LegalDoc } from "../types.ts";
import { creditsText, durationText, euros, planFeatures, trialFeatures, type Offer } from "../../kascai/offer.ts";

const mail = `[${COMPANY.email}](mailto:${COMPANY.email})`;

const PRICE_NAMES: Record<string, string> = {
  chat_hour: "1 hora más de conversación",
  photo: "Una foto (o desbloquear una foto difuminada)",
  audio: "Una nota de voz de tu pareja (hasta 20 s)",
  video_5s: "Un vídeo de 5 s",
};

const NO_OFFER = "El catálogo vigente se muestra en [Planes](/planes) antes de contratar.";

/** Bloques con el catálogo real (planes, prueba, packs y tarifas), leído de la misma fuente que la página de planes. */
function catalogBlocks(offer: Offer | null) {
  if (!offer) return { trial: [NO_OFFER], plans: [NO_OFFER], packs: [NO_OFFER] as LegalBlock[] };
  const trial: LegalBlock[] = [
    "Cada cuenta puede usar una sola vez la prueba gratuita, sin tarjeta. Incluye:",
    { list: trialFeatures(offer.trial).filter((f) => !f.startsWith("Más tiempo")) },
    offer.trial.chatSeconds
      ? `La prueba no tiene plazo en días: termina cuando consumes los ${durationText(offer.trial.chatSeconds)} de conversación. Solo cuenta el tiempo en que conversáis activamente; las pausas no. No vuelve a estar disponible si ya has tenido una suscripción.`
      : "La prueba no vuelve a estar disponible si ya has tenido una suscripción.",
  ];
  const plans: LegalBlock[] = [
    {
      table: {
        head: ["Plan", "Precio (IVA incluido)", "Incluye cada periodo mensual"],
        rows: offer.plans.map((p) => [p.name, `${euros(p.price_cents, p.currency)} al mes`, planFeatures(p).join(" · ")]),
      },
    },
  ];
  const packs: LegalBlock[] = [
    "Los créditos se compran en paquetes de pago único, sin suscripción:",
    { table: { head: ["Paquete", "Precio (IVA incluido)"], rows: offer.packs.map((p) => [creditsText(p.credits), euros(p.price_cents, p.currency)]) } },
    "Y se usan así:",
    {
      table: {
        head: ["Uso", "Coste"],
        rows: offer.prices.filter((p) => PRICE_NAMES[p.kind]).map((p) => [PRICE_NAMES[p.kind], creditsText(p.credits)]),
      },
    },
  ];
  return { trial, plans, packs };
}

/** Condiciones de contratación: suscripciones, créditos, pagos, cancelación y desistimiento. */
export function contratacion(offer: Offer | null): LegalDoc {
  const c = catalogBlocks(offer);
  return {
    title: "Condiciones de contratación",
    summary:
      "Qué incluye cada plan, cómo se renueva y se cancela, cómo funcionan los créditos, cómo se paga y qué derechos tienes, incluido el de desistimiento.",
    sections: [
      {
        id: "ambito",
        title: "1. Vendedor y ámbito",
        blocks: [
          `Estas condiciones regulan la contratación de las suscripciones y la compra de créditos de ${COMPANY.brand}, que vende ${COMPANY.legalName} (NIF ${COMPANY.nif}), con domicilio en ${companyAddress()}. Contacto: ${mail}.`,
          "Completan los [Términos de uso](/legal/terminos). El contrato se celebra en español. Solo pueden contratar personas mayores de 18 años y el servicio es para uso personal, como consumidor.",
        ],
      },
      {
        id: "proceso",
        title: "2. Cómo se contrata",
        blocks: [
          {
            list: [
              "Eliges un plan o un paquete de créditos en [Planes](/planes), donde ves su precio final y lo que incluye.",
              "Marcas la casilla de aceptación de estas condiciones y del inicio inmediato del servicio (ver apartado 9).",
              "Te llevamos a la página de pago de **Stripe**, nuestro proveedor de pagos, donde revisas el importe y puedes corregir tus datos antes de pagar.",
              "Al confirmarse el pago, el plan o los créditos se activan en tu cuenta y te enviamos un correo de confirmación.",
            ],
          },
          "Guardamos la versión de estas condiciones que aceptas y la fecha. Puedes volver a consultarlas en esta página.",
        ],
      },
      { id: "prueba", title: "3. Prueba gratuita", blocks: c.trial },
      {
        id: "planes",
        title: "4. Planes de suscripción",
        blocks: [
          ...c.plans,
          "Además, todos los planes incluyen la memoria de vuestras conversaciones, el retrato de cada pareja y las notas de voz que tú le envías.",
          "Las prestaciones son por cuenta y se reparten entre todas tus parejas. Se renuevan al comenzar cada periodo de facturación mensual (que empieza el día en que contrataste, no el día 1 de cada mes) y **lo no usado en un periodo no se acumula** al siguiente.",
          "Del tiempo de conversación solo cuenta el tiempo activo: las pausas no se descuentan. Cuando agotas una prestación puedes esperar al siguiente periodo, cambiar de plan o usar créditos.",
          "Para proteger el servicio aplicamos límites técnicos al uso muy intensivo (por ejemplo, un número máximo de mensajes, fotos o vídeos por minuto o por hora, y un límite de consumo diario). Si los alcanzas, podrás continuar pasado ese intervalo; no afectan a un uso normal.",
        ],
      },
      {
        id: "renovacion",
        title: "5. Pago y renovación automática",
        blocks: [
          "El pago se hace con tarjeta a través de Stripe. Kascai no ve ni guarda los datos completos de tu tarjeta.",
          "**La suscripción se renueva automáticamente cada mes** y se cobra al comenzar cada periodo, hasta que la canceles. Los precios incluyen el IVA.",
          "Si cambiamos el precio de un plan, te avisaremos con antelación suficiente antes de la renovación en la que se aplique, y podrás cancelar sin coste antes de esa fecha.",
          "Puedes descargar tus facturas y cambiar el método de pago desde «Planes» → «Cambiar de plan o cancelar», que abre el portal de cliente de Stripe.",
        ],
      },
      {
        id: "cambios",
        title: "6. Cambios de plan",
        blocks: [
          "**Subir de plan** se aplica al momento: se cobra la parte proporcional de la diferencia hasta el final del periodo en curso.",
          "**Bajar de plan** se aplica al final del periodo ya pagado, sin reembolso de la diferencia. Si tu plan nuevo admite menos parejas de las que tienes, antes de confirmar eliges tú cuáles conservas; nunca las elegimos por ti. Las que no conserves dejarán de estar disponibles cuando la bajada se aplique y se eliminarán definitivamente, con su conversación, memoria y contenido. Hasta esa fecha puedes anular el cambio.",
        ],
      },
      {
        id: "cancelacion",
        title: "7. Cancelación, impago y reactivación",
        blocks: [
          "Puedes cancelar cuando quieras desde «Planes». La cancelación surte efecto al final del periodo pagado: hasta entonces conservas todas las prestaciones, y no se reembolsa el periodo en curso (sin perjuicio del derecho de desistimiento del apartado 9). Antes de esa fecha puedes reactivar la suscripción.",
          "**Cancelar no elimina ninguna pareja ni conversación.** Cuando termina la suscripción conservas tus parejas y tus créditos, pero no puedes crear parejas nuevas y solo puedes conversar con una de ellas, que eliges tú, usando créditos.",
          "Si un cobro falla, Stripe lo reintentará y te avisaremos por correo para que actualices el método de pago. Mantienes las prestaciones hasta el final del periodo pagado; si el pago no se completa, la suscripción termina.",
        ],
      },
      {
        id: "creditos",
        title: "8. Kascai Credits",
        blocks: [
          ...c.packs,
          "Primero se usa lo incluido en tu plan y, después, los créditos. **Siempre te pedimos confirmación antes de gastar créditos**, salvo en fotos, vídeos y notas de voz si activas expresamente «Usar mis créditos automáticamente» en «Planes y créditos» (puedes desactivarlo cuando quieras). Esta opción no se aplica a las horas de conversación adicionales ni a otros consumos.",
          "Los créditos se reservan al pedir una foto, una nota de voz o un vídeo, y solo se cobran si se entregan: si la generación falla, se devuelven.",
          "Los créditos **no caducan** mientras tu cuenta exista y se conservan si cancelas tu suscripción. Son personales, no se pueden transferir ni canjear por dinero y **se pierden si eliminas tu cuenta**.",
        ],
      },
      {
        id: "desistimiento",
        title: "9. Derecho de desistimiento",
        blocks: [
          "Como consumidor, tienes derecho a desistir del contrato en un plazo de **14 días naturales** desde su celebración, sin necesidad de justificación.",
          "**Suscripciones.** Al contratar nos pides expresamente que el servicio empiece de inmediato. Si desistes dentro de los 14 días, te devolveremos lo pagado descontando el importe proporcional al servicio ya prestado hasta que nos comuniques el desistimiento.",
          "**Créditos.** Los créditos son contenido digital que se te entrega al momento. Al comprarlos aceptas expresamente que la entrega empiece de inmediato y reconoces que, por ello, **pierdes el derecho de desistimiento** una vez abonados en tu cuenta.",
          `Para desistir, envíanos una declaración inequívoca a ${mail} desde el correo de tu cuenta. Puedes usar este modelo, aunque no es obligatorio:`,
          {
            note: `A la atención de ${COMPANY.legalName}, ${companyAddress()}, ${COMPANY.email}: Por la presente le comunico que desisto de mi contrato de [suscripción al plan … / compra de …], contratado el [fecha]. Nombre y correo de la cuenta: [ … ]. Fecha: [ … ].`,
          },
          "Te devolveremos el importe que corresponda en un plazo máximo de 14 días desde que recibamos tu comunicación, por el mismo medio de pago, sin ningún gasto para ti.",
        ],
      },
      {
        id: "conformidad",
        title: "10. Garantía y reclamaciones",
        blocks: [
          `Si el servicio no funciona conforme a lo contratado, tienes los derechos que te reconoce la normativa de consumidores: que lo pongamos en conformidad y, si no es posible, una reducción del precio o la resolución del contrato. Escríbenos a ${mail}: te responderemos lo antes posible.`,
        ],
      },
      {
        id: "eliminacion",
        title: "11. Eliminación de la cuenta",
        blocks: [
          "Si eliminas tu cuenta, tu suscripción se cancela **en ese mismo momento**, sin esperar al final del periodo y sin reembolso de la parte no disfrutada, y se pierden los créditos que te queden. Por eso te lo advertimos y te pedimos una confirmación expresa antes de eliminarla.",
          "Si prefieres no perder el periodo pagado, cancela primero la suscripción y elimina la cuenta cuando termine.",
        ],
      },
      {
        id: "ley",
        title: "12. Legislación aplicable",
        blocks: [
          "Estas condiciones se rigen por la legislación española, en particular por la normativa de defensa de los consumidores y usuarios y de comercio electrónico. Si eres consumidor, puedes acudir a los juzgados y tribunales de tu domicilio.",
        ],
      },
    ],
  };
}
