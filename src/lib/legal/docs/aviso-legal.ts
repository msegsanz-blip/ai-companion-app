import { COMPANY, companyAddress, companyNif, companyRegistry } from "../company.ts";
import type { LegalDoc } from "../types.ts";

/** Aviso legal (art. 10 de la Ley 34/2002, LSSI-CE). */
export function avisoLegal(): LegalDoc {
  return {
    title: "Aviso legal",
    summary: `Quién está detrás de ${COMPANY.brand}, cómo contactar con nosotros y las condiciones generales de uso de este sitio web.`,
    sections: [
      {
        id: "titular",
        title: "1. Titular del sitio web",
        blocks: [
          `En cumplimiento del artículo 10 de la Ley 34/2002, de servicios de la sociedad de la información y de comercio electrónico (LSSI-CE), te informamos de que ${COMPANY.brand} es un servicio titularidad de:`,
          {
            table: {
              head: ["Dato", "Valor"],
              rows: [
                ["Denominación social", COMPANY.legalName],
                ["NIF", companyNif()],
                ["Domicilio social", companyAddress()],
                ["Datos registrales", companyRegistry()],
                ["Correo electrónico", `[${COMPANY.email}](mailto:${COMPANY.email})`],
              ],
            },
          },
          `En estos textos, «${COMPANY.brand}», «nosotros» o «nuestro» se refieren a ${COMPANY.legalName}, y «tú» o «usuario», a la persona que utiliza el servicio.`,
        ],
      },
      {
        id: "objeto",
        title: "2. Objeto",
        blocks: [
          `${COMPANY.brand} es un servicio web de **parejas virtuales con inteligencia artificial** para personas **mayores de 18 años**. Permite crear personajes ficticios, conversar con ellos por escrito y por notas de voz y recibir fotografías, notas de voz y vídeos generados por inteligencia artificial.`,
          "**Las parejas de Kascai no son personas reales.** Son personajes ficticios cuyas respuestas, imágenes y voces genera un sistema de inteligencia artificial.",
        ],
      },
      {
        id: "acceso",
        title: "3. Condiciones de acceso y uso",
        blocks: [
          "El acceso al sitio está reservado a personas mayores de edad. Antes de entrar te pedimos que declares tu fecha de nacimiento y que eres mayor de 18 años.",
          "El uso del servicio se rige por los [Términos de uso](/legal/terminos), las [Normas de contenido](/legal/contenido) y, si contratas un plan o compras créditos, por las [Condiciones de contratación](/legal/contratacion). El tratamiento de tus datos se explica en la [Política de privacidad](/legal/privacidad) y el uso de cookies, en la [Política de cookies](/legal/cookies).",
        ],
      },
      {
        id: "propiedad",
        title: "4. Propiedad intelectual e industrial",
        blocks: [
          `El diseño del sitio, su código, sus textos, el nombre ${COMPANY.brand} y su logotipo pertenecen a ${COMPANY.legalName} o se utilizan con autorización de sus titulares. No está permitido reproducirlos, distribuirlos ni transformarlos con fines comerciales sin nuestra autorización por escrito.`,
          "Sobre el contenido que tú aportas y el que se genera en tus conversaciones, consulta el apartado correspondiente de los [Términos de uso](/legal/terminos#contenido).",
        ],
      },
      {
        id: "responsabilidad",
        title: "5. Responsabilidad sobre el sitio y los enlaces",
        blocks: [
          "Procuramos que la información del sitio sea exacta y esté actualizada, y corregiremos cualquier error en cuanto lo conozcamos. Las respuestas de las parejas las genera una inteligencia artificial y no constituyen información ni consejo de " + COMPANY.brand + ".",
          "El sitio contiene enlaces a servicios de terceros, como la página de pago de Stripe o el inicio de sesión de Google. Esos servicios se rigen por sus propias condiciones y políticas.",
        ],
      },
      {
        id: "ley",
        title: "6. Legislación aplicable",
        blocks: [
          "Este aviso legal se rige por la legislación española. Si eres consumidor, podrás acudir a los juzgados y tribunales de tu domicilio, y nada de lo aquí indicado limita los derechos que te reconoce la normativa de consumidores.",
        ],
      },
    ],
  };
}
