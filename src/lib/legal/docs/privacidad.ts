import { COMPANY, companyAddress, companyNif, pending } from "../company.ts";
import type { LegalDoc } from "../types.ts";

const mail = `[${COMPANY.email}](mailto:${COMPANY.email})`;

/** Política de privacidad (arts. 13 y 14 RGPD; LOPDGDD). */
export function privacidad(): LegalDoc {
  return {
    title: "Política de privacidad",
    summary:
      "Qué datos tratamos cuando usas Kascai, para qué, con qué proveedores, durante cuánto tiempo y cómo puedes ejercer tus derechos. Tus conversaciones son privadas: no las usamos para publicidad ni las vendemos.",
    sections: [
      {
        id: "responsable",
        title: "1. Responsable del tratamiento",
        blocks: [
          {
            table: {
              head: ["Dato", "Valor"],
              rows: [
                ["Responsable", COMPANY.legalName],
                ["NIF", companyNif()],
                ["Domicilio", companyAddress()],
                ["Contacto de privacidad", mail],
                ["Delegado de protección de datos", COMPANY.dpoEmail ? `[${COMPANY.dpoEmail}](mailto:${COMPANY.dpoEmail})` : pending("indicar si se designa y su contacto")],
              ],
            },
          },
        ],
      },
      {
        id: "ia",
        title: "2. Antes de empezar: tu pareja es una inteligencia artificial",
        blocks: [
          "Las parejas de Kascai son personajes ficticios. Sus mensajes, imágenes y voces los genera automáticamente un sistema de inteligencia artificial: **ninguna persona lee tus conversaciones para responderte**.",
          "Para que tu pareja pueda responder, lo que le escribes o le dices se envía al proveedor de inteligencia artificial que lo procesa (ver apartado 6).",
        ],
      },
      {
        id: "datos",
        title: "3. Qué datos tratamos",
        blocks: [
          {
            table: {
              head: ["Categoría", "Qué incluye", "De dónde procede"],
              rows: [
                ["Cuenta", "Correo electrónico e identificador de la cuenta. Si entras con Google: el nombre, la foto de perfil y el identificador que Google nos facilita.", "Tú, o Google si eliges ese acceso."],
                ["Mayoría de edad", "Que has declarado ser mayor de edad, la fecha y el método (autodeclaración). La fecha de nacimiento que escribes se usa solo para calcular tu edad y **no se guarda**.", "Tú."],
                ["Aceptaciones", "Qué documentos legales aceptaste, su versión y la fecha.", "Tú."],
                ["Parejas", "Nombre, descripción física, edad aparente, identidad, voz elegida y retrato.", "Tú y el sistema de IA."],
                ["Conversaciones", "Tus mensajes y los de tu pareja; las fotos y notas de voz que envías, y la transcripción de tus notas de voz.", "Tú y el sistema de IA."],
                ["Memoria", "Resumen automático de lo que le has contado a cada pareja.", "El sistema de IA, a partir de tus conversaciones."],
                ["Contenido generado", "Fotos, notas de voz y vídeos de tu pareja, y una huella técnica (hash) de cada imagen para verificar su origen.", "El sistema de IA."],
                ["Pagos y consumo", "Plan, estado y fechas de la suscripción, compras y saldo de créditos, y registro de uso (tipo de operación, cantidad y coste estimado, sin el contenido). Los datos de la tarjeta los trata Stripe; nosotros no los vemos.", "Tú y Stripe."],
                ["Seguridad", "Cuando una petición se bloquea por las Normas de contenido: la categoría y un extracto de hasta 300 caracteres del texto bloqueado.", "Nuestros sistemas de moderación."],
                ["Correos", "Tipo de aviso enviado, datos necesarios para redactarlo (por ejemplo, el nombre del plan) y su estado de entrega.", "Nuestros sistemas y Resend."],
                ["Técnicos", "Dirección IP, navegador y registros técnicos de acceso y errores que generan nuestros proveedores de alojamiento y autenticación.", "Tu dispositivo."],
              ],
            },
          },
        ],
      },
      {
        id: "sensibles",
        title: "4. Conversaciones íntimas y datos sensibles",
        blocks: [
          "Kascai es un servicio para adultos y es probable que en tus conversaciones compartas información íntima, por ejemplo sobre tu vida sexual, tu orientación sexual o tu salud. Son **categorías especiales de datos** que el RGPD protege especialmente.",
          "Solo tratamos esa información si tú decides compartirla, y únicamente para prestarte el servicio que pides: generar las respuestas y el contenido de tu pareja, mantener su memoria y aplicar las Normas de contenido. **Nunca la usamos para publicidad, para crear perfiles comerciales ni la vendemos.** La base para tratarla es tu consentimiento explícito, que puedes retirar en cualquier momento eliminando la conversación, la pareja o tu cuenta.",
          "No compartas datos de otras personas que puedan identificarlas.",
        ],
      },
      {
        id: "finalidades",
        title: "5. Para qué usamos tus datos y con qué base jurídica",
        blocks: [
          {
            table: {
              head: ["Finalidad", "Base jurídica"],
              rows: [
                ["Crear y gestionar tu cuenta y tus accesos.", "Ejecución del contrato (art. 6.1.b RGPD)."],
                ["Generar las respuestas, la memoria, las fotos, las notas de voz y los vídeos de tus parejas, y guardar tus conversaciones.", "Ejecución del contrato y, para los datos sensibles, tu consentimiento explícito (art. 9.2.a RGPD)."],
                ["Comprobar la mayoría de edad y aplicar las Normas de contenido, incluida la revisión automática de textos e imágenes y el control de la edad aparente en las imágenes.", "Interés legítimo en proteger a los menores, a terceros y al servicio, y cumplimiento de obligaciones legales."],
                ["Cobrar suscripciones y créditos, controlar el consumo y emitir facturas.", "Ejecución del contrato y obligaciones legales fiscales y contables."],
                ["Enviarte avisos sobre tu cuenta, tu plan y tus pagos.", "Ejecución del contrato."],
                ["Registrar tu aceptación de los textos legales.", "Cumplimiento de obligaciones legales e interés legítimo en poder acreditarla."],
                ["Prevenir fraudes y usos abusivos, y mantener la seguridad.", "Interés legítimo."],
              ],
            },
          },
          "**No enviamos comunicaciones comerciales** y no usamos herramientas de analítica ni publicidad.",
          "**Decisiones automatizadas.** Nuestros sistemas bloquean automáticamente las peticiones que infringen las Normas de contenido. Ese bloqueo afecta solo a la petición concreta; si crees que se ha bloqueado algo por error, escríbenos y lo revisará una persona.",
          "**Entrenamiento.** Kascai no entrena modelos de inteligencia artificial con tus conversaciones ni con tu contenido. Lo que hacen nuestros proveedores se explica en el apartado siguiente.",
        ],
      },
      {
        id: "proveedores",
        title: "6. Proveedores que tratan datos por cuenta de Kascai",
        blocks: [
          "No vendemos tus datos. Solo los comunicamos a los proveedores que necesitamos para prestar el servicio, que los tratan siguiendo nuestras instrucciones, o cuando lo exija la ley.",
          {
            table: {
              head: ["Proveedor", "Para qué", "Datos", "Ubicación"],
              rows: [
                ["Supabase", "Base de datos, autenticación (incluido el envío del código de acceso) y almacenamiento de archivos.", "Todos los datos de la cuenta, las parejas, las conversaciones y los archivos.", "Unión Europea (Fráncfort, Alemania)."],
                ["Venice AI", "Inteligencia artificial: respuestas, memoria, moderación, fotos, notas de voz, transcripción de tu voz y vídeos.", "El contenido necesario para cada petición: mensajes recientes, memoria y descripción de la pareja, fotos y notas de voz.", "Estados Unidos."],
                ["Vercel", "Alojamiento y ejecución de la aplicación web.", "Datos técnicos y los datos que circulan por la aplicación.", "Puede tratar datos fuera del Espacio Económico Europeo."],
                ["Stripe", "Pagos, suscripciones y facturas.", "Correo, identificador de cuenta, datos de pago e historial de cobros.", "Unión Europea y Estados Unidos."],
                ["Resend", "Envío de los correos sobre tu cuenta.", "Tu correo y el contenido del aviso.", "Estados Unidos."],
                ["Google", "Solo si eliges entrar con Google.", "Los datos de tu cuenta de Google necesarios para identificarte.", "Según las condiciones de Google."],
              ],
            },
          },
          "**Sobre Venice AI.** Según la documentación pública de Venice (consultada en diciembre de 2026), Venice no almacena el contenido de las peticiones en sus servidores y distingue dos tipos de modelos: los «privados», que procesa sin conservar el contenido, y los «anonimizados», que procesan terceros proveedores que ven el contenido pero no quién lo envía. En Kascai, la transcripción de tu voz y la moderación usan modelos «privados»; la generación de fotos, vídeos y la voz de tu pareja usan modelos «anonimizados». El nivel del modelo de conversación: " + pending("confirmar el nivel de privacidad del modelo de conversación configurado") + ". Venice no recibe tu nombre ni tu correo, aunque el contenido que tú escribas puede incluir datos personales. Estas garantías dependen del proveedor: Kascai no puede verificarlas técnicamente.",
          "Stripe y Google pueden tratar algunos datos como responsables independientes, conforme a sus propias políticas de privacidad.",
          "También podemos comunicar datos a autoridades y tribunales cuando exista una obligación legal; por ejemplo, ante indicios de contenido de abuso sexual infantil.",
        ],
      },
      {
        id: "transferencias",
        title: "7. Transferencias internacionales",
        blocks: [
          "Algunos proveedores (Venice AI, Resend, Vercel y, en parte, Stripe) tratan datos en Estados Unidos. Estas transferencias se basan en las garantías previstas en el RGPD: la adhesión del proveedor al Marco de Privacidad de Datos UE-EE. UU. o las cláusulas contractuales tipo aprobadas por la Comisión Europea. " +
            pending("confirmar la garantía aplicable a cada proveedor"),
          `Puedes pedirnos más información sobre estas garantías en ${mail}.`,
        ],
      },
      {
        id: "conservacion",
        title: "8. Cuánto tiempo conservamos tus datos",
        blocks: [
          {
            list: [
              "**Cuenta, parejas, conversaciones, memoria y contenido:** mientras mantengas tu cuenta. No los borramos automáticamente con el paso del tiempo, para que puedas retomar tus conversaciones.",
              "**Al eliminar una pareja:** se borran en ese momento su conversación, su memoria y sus archivos.",
              "**Al bajar de plan:** las parejas que decides no conservar dejan de estar disponibles cuando se aplica el cambio y quedan pendientes de borrado definitivo, que se realiza tras un margen técnico de seguridad de al menos 7 días.",
              "**Al eliminar tu cuenta:** se cancela tu suscripción, se borra tu cliente en Stripe y se eliminan todos tus archivos y datos de Kascai. El proceso comprueba al final que no queda nada vinculado a tu cuenta.",
              "**Lo que se conserva tras eliminar la cuenta:** el registro de los pagos, sin vínculo con tu cuenta, durante los plazos que exigen las normas fiscales y mercantiles (con carácter general, hasta 6 años); los registros de moderación, sin usuario ni extracto del texto; y un registro seudonimizado de que la eliminación se completó. Stripe conserva sus propios registros de pago según sus obligaciones legales.",
              "**Copias de seguridad:** nuestro proveedor de base de datos mantiene copias de seguridad que se sobrescriben periódicamente. " + pending("plazo de rotación de las copias de seguridad"),
            ],
          },
        ],
      },
      {
        id: "seguridad",
        title: "9. Cómo protegemos tus datos",
        blocks: [
          {
            list: [
              "Todas las comunicaciones con Kascai van cifradas en tránsito (HTTPS/TLS).",
              "Las fotos, notas de voz y vídeos se guardan en almacenamiento privado. Solo se muestran a través de enlaces temporales que caducan en minutos.",
              "Las reglas de acceso de la base de datos impiden que una cuenta lea los datos de otra.",
              "Nuestros registros técnicos no guardan el contenido de tus conversaciones.",
            ],
          },
          "Kascai **no ofrece cifrado de extremo a extremo**: los sistemas de Kascai y de sus proveedores necesitan acceder al contenido para generar las respuestas. Ningún sistema es completamente invulnerable; si se produjera una brecha de seguridad que te afectara, te lo comunicaríamos según exige la ley.",
        ],
      },
      {
        id: "derechos",
        title: "10. Tus derechos",
        blocks: [
          "Puedes ejercer en cualquier momento tus derechos de **acceso, rectificación, supresión, oposición, limitación del tratamiento y portabilidad**, y **retirar tu consentimiento** sin que ello afecte a la licitud del tratamiento anterior.",
          {
            list: [
              "Desde la aplicación: elimina una pareja desde «Mis parejas» o tu cuenta entera desde «Cuenta».",
              `Para el resto, escríbenos a ${mail} desde el correo de tu cuenta. Si tenemos dudas razonables sobre tu identidad, podremos pedirte información adicional. Te responderemos en el plazo máximo de un mes.`,
            ],
          },
          "Si consideras que no hemos atendido correctamente tus derechos, puedes reclamar ante la **Agencia Española de Protección de Datos** ([www.aepd.es](https://www.aepd.es)) o ante la autoridad de control de tu país de residencia.",
        ],
      },
      {
        id: "menores",
        title: "11. Menores de edad",
        blocks: [
          "Kascai es solo para mayores de 18 años. Si detectamos que una cuenta pertenece a un menor, la cerraremos y eliminaremos sus datos.",
        ],
      },
      {
        id: "cambios",
        title: "12. Cambios en esta política",
        blocks: [
          "Si cambiamos esta política de forma relevante, te lo comunicaremos con antelación por correo electrónico o dentro del servicio. La fecha de la versión vigente aparece al principio de esta página.",
        ],
      },
    ],
  };
}
