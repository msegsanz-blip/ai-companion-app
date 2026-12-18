import { COMPANY, companyAddress } from "../company.ts";
import type { LegalDoc } from "../types.ts";

const mail = `[${COMPANY.email}](mailto:${COMPANY.email})`;

/** Términos de uso de Kascai. */
export function terminos(): LegalDoc {
  return {
    title: "Términos de uso",
    summary:
      "Las reglas para usar Kascai: quién puede usarlo, qué es (y qué no es) una pareja virtual, cómo funcionan tu cuenta, tus parejas y tus conversaciones, y qué ocurre si algo falla.",
    sections: [
      {
        id: "aceptacion",
        title: "1. Quiénes somos y aceptación",
        blocks: [
          `${COMPANY.brand} es un servicio de ${COMPANY.legalName}, con domicilio en ${companyAddress()} (más datos en el [Aviso legal](/legal/aviso-legal)). Puedes escribirnos a ${mail}.`,
          "Al crear tu cuenta marcas que aceptas estos Términos de uso, la [Política de privacidad](/legal/privacidad) y las [Normas de contenido](/legal/contenido). Si contratas un plan o compras créditos, se aplican además las [Condiciones de contratación](/legal/contratacion).",
        ],
      },
      {
        id: "servicio",
        title: "2. Qué es Kascai",
        blocks: [
          "Kascai te permite crear una o varias **parejas virtuales**: personajes ficticios a los que das nombre, aspecto, edad aparente, identidad y voz. Puedes conversar con ellas por escrito, enviarles notas de voz y fotos, y recibir respuestas escritas, fotografías, notas de voz y vídeos breves generados por inteligencia artificial.",
          "**Tu pareja es un sistema de inteligencia artificial, no una persona.** No tiene conciencia ni sentimientos reales, y nadie de nuestro equipo escribe sus mensajes. Sus respuestas, imágenes y voces se generan automáticamente.",
          "La inteligencia artificial puede equivocarse, inventar datos, contradecirse u olvidar detalles. No tomes decisiones importantes basándote en lo que diga tu pareja.",
        ],
      },
      {
        id: "bienestar",
        title: "3. No es un servicio de salud ni de emergencias",
        blocks: [
          "Kascai es un servicio de ocio y compañía. No ofrece asistencia médica, psicológica, jurídica ni de ningún otro tipo profesional, y no sustituye la relación con otras personas ni la ayuda de un profesional.",
          "Si estás en peligro o tienes una emergencia, llama al **112**. Si tienes pensamientos de suicidio, en España puedes llamar al **024**, la línea gratuita y confidencial de atención a la conducta suicida, disponible las 24 horas.",
        ],
      },
      {
        id: "edad",
        title: "4. Solo para mayores de 18 años",
        blocks: [
          "Kascai es exclusivamente para personas mayores de 18 años. Antes de acceder te pedimos tu fecha de nacimiento y que declares que eres mayor de edad. Esa comprobación es una declaración tuya: si no tienes 18 años, no puedes usar Kascai.",
          "Si sabemos o tenemos indicios razonables de que una cuenta pertenece a un menor, la cerraremos y eliminaremos sus datos.",
        ],
      },
      {
        id: "cuenta",
        title: "5. Tu cuenta",
        blocks: [
          "Puedes crear tu cuenta con **Google** o con tu **correo electrónico**: en este caso te enviamos un código de verificación de un solo uso cada vez que accedes. No utilizamos contraseñas.",
          "Tu cuenta es personal. Mantén protegido el acceso a tu correo electrónico o a tu cuenta de Google, porque quien acceda a ellos podrá entrar en Kascai. Si sospechas de un uso no autorizado, escríbenos cuanto antes.",
        ],
      },
      {
        id: "parejas",
        title: "6. Tus parejas",
        blocks: [
          "El número de parejas que puedes tener depende de tu plan, tal y como se indica en las [Condiciones de contratación](/legal/contratacion#planes). Todas las parejas representan a personas adultas: su edad aparente debe estar entre 18 y 80 años.",
          "Al crear una pareja se genera su retrato. Puedes regenerarlo un número limitado de veces.",
          "Puedes eliminar una pareja cuando quieras desde «Mis parejas». Al hacerlo se borran definitivamente su conversación, su memoria y sus fotos, notas de voz y vídeos. No se puede deshacer.",
        ],
      },
      {
        id: "conversaciones",
        title: "7. Conversaciones y memoria",
        blocks: [
          "Guardamos tus conversaciones para que puedas retomarlas. Para que tu pareja recuerde lo importante, el sistema genera automáticamente, cada pocos mensajes, un resumen de lo que le has contado (su «memoria»). La memoria es igual en todos los planes, también en la prueba gratuita.",
          "La memoria es un resumen automático: puede omitir o interpretar mal algunos detalles. Por ahora no puedes consultarla ni editarla directamente; se elimina junto con la pareja.",
          "Cómo tratamos estos datos, quién interviene y cuánto tiempo se conservan se explica en la [Política de privacidad](/legal/privacidad).",
        ],
      },
      {
        id: "contenido",
        title: "8. Tu contenido y el contenido generado",
        blocks: [
          "Lo que escribes, las notas de voz que grabas y las fotos que envías siguen siendo tuyos. Solo nos concedes el permiso necesario para guardarlos, procesarlos y mostrártelos mientras prestamos el servicio. **No usamos tu contenido para publicidad ni lo mostramos a otras personas.**",
          "Las fotografías, notas de voz y vídeos que genera tu pareja son para tu uso personal y privado dentro de Kascai. No puedes presentarlos como si mostraran a una persona real ni usarlos con fines comerciales.",
          "Solo puedes enviar fotos de personas adultas que sean tú o que hayan consentido, y nunca de menores. Las fotos que envías no se convierten en vídeo.",
          "Tu contenido debe respetar las [Normas de contenido](/legal/contenido).",
        ],
      },
      {
        id: "uso",
        title: "9. Uso permitido",
        blocks: [
          "Además de las Normas de contenido, no está permitido:",
          {
            list: [
              "crear parejas que imiten o suplanten a una persona real e identificable, viva o fallecida;",
              "intentar eludir los controles de edad, de seguridad o de consumo, o acceder a cuentas o datos ajenos;",
              "usar robots, extraer datos de forma masiva o interferir en el funcionamiento del servicio;",
              "revender o explotar comercialmente el servicio o el contenido generado.",
            ],
          },
        ],
      },
      {
        id: "disponibilidad",
        title: "10. Disponibilidad y cambios en el servicio",
        blocks: [
          "Trabajamos para que Kascai funcione de forma continua, pero puede haber interrupciones por mantenimiento, fallos técnicos o incidencias de nuestros proveedores. Una generación de foto, voz o vídeo que no se entrega no consume tu cuota ni tus créditos.",
          "Podemos mejorar o cambiar funciones. Si un cambio reduce de forma relevante lo que incluye un plan de pago que tienes contratado, te avisaremos con antelación y podrás cancelar antes de que se aplique.",
        ],
      },
      {
        id: "suspension",
        title: "11. Suspensión y cierre de la cuenta",
        blocks: [
          "Puedes eliminar tu cuenta cuando quieras desde «Cuenta». Las consecuencias para tu suscripción y tus créditos se explican en las [Condiciones de contratación](/legal/contratacion#eliminacion).",
          "Si incumples estos Términos o las Normas de contenido, podemos bloquear las peticiones que los vulneren y, en casos graves o repetidos, suspender o cerrar tu cuenta. Salvo que lo impida la ley o la gravedad del caso, te informaremos del motivo y podrás responder escribiendo a " + mail + ".",
        ],
      },
      {
        id: "responsabilidad",
        title: "12. Responsabilidad",
        blocks: [
          "Respondemos de prestar el servicio conforme a estos Términos y a la ley. No respondemos de los daños causados por el uso del servicio contrario a estos Términos ni de las decisiones que tomes basándote en las respuestas de la inteligencia artificial.",
          "Nada de lo dispuesto en estos Términos limita los derechos que te reconoce la normativa de protección de los consumidores ni nuestra responsabilidad por dolo o culpa grave.",
        ],
      },
      {
        id: "cambios",
        title: "13. Cambios en estos Términos",
        blocks: [
          "Si modificamos estos Términos de forma relevante, te lo comunicaremos con antelación razonable por correo electrónico o dentro del servicio. Si no estás de acuerdo, puedes cancelar tu suscripción o eliminar tu cuenta antes de que entren en vigor.",
        ],
      },
      {
        id: "ley",
        title: "14. Legislación y reclamaciones",
        blocks: [
          `Estos Términos se rigen por la legislación española. Antes de acudir a otras vías, escríbenos a ${mail} y trataremos de resolverlo.`,
          "Si eres consumidor, puedes acudir a los juzgados y tribunales de tu domicilio y a los organismos públicos de consumo.",
        ],
      },
    ],
  };
}
