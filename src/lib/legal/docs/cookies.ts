import { COMPANY } from "../company.ts";
import type { LegalDoc } from "../types.ts";

/** Política de cookies (art. 22.2 LSSI-CE). Inventario real del código: solo cookies y almacenamiento técnicos. */
export function cookies(): LegalDoc {
  return {
    title: "Política de cookies",
    summary:
      "Kascai solo usa cookies y almacenamiento local técnicos, imprescindibles para que el servicio funcione. No usamos cookies de analítica, publicidad ni seguimiento, por eso no te pedimos que las aceptes.",
    sections: [
      {
        id: "que-son",
        title: "1. Qué son las cookies",
        blocks: [
          "Las cookies son pequeños archivos que un sitio web guarda en tu navegador. El almacenamiento local del navegador (localStorage y sessionStorage) cumple una función parecida. En esta política llamamos «cookies» a ambas cosas.",
        ],
      },
      {
        id: "cuales",
        title: "2. Cookies que usa Kascai",
        blocks: [
          `Todas las cookies de esta tabla son propias, de ${COMPANY.brand}, y técnicas: sirven para comprobar la mayoría de edad, mantener tu sesión y recordar ajustes que tú eliges. La normativa (artículo 22.2 de la LSSI-CE) no exige consentimiento para este tipo de cookies.`,
          {
            table: {
              head: ["Nombre", "Para qué sirve", "Duración"],
              rows: [
                ["age_verified", "Recuerda que has declarado ser mayor de edad, para no volver a preguntártelo.", "30 días"],
                ["age_blocked", "Impide el acceso si has indicado una edad inferior a 18 años.", "1 año"],
                ["kascai_terms", "Recuerda durante el acceso con Google que has aceptado los textos legales.", "10 minutos"],
                ["sb-…-auth-token", "Mantiene tu sesión iniciada de forma segura (Supabase).", "Hasta 400 días, o hasta que cierres sesión"],
                ["sb-…-auth-token-code-verifier", "Protege el acceso con Google mientras se completa.", "Durante el acceso"],
              ],
            },
          },
          "Y en el almacenamiento local de tu navegador:",
          {
            table: {
              head: ["Nombre", "Para qué sirve", "Duración"],
              rows: [
                ["kascai.partner (localStorage)", "Recuerda cuál fue la última pareja que abriste.", "Hasta que la borres o cierres sesión"],
                ["kascai.voiceHint (localStorage)", "Recuerda que has cerrado el aviso sobre las notas de voz, para no repetirlo.", "24 horas"],
                ["kascai.mediaDraft (sessionStorage)", "Conserva la foto o el vídeo que estabas pidiendo mientras compras créditos o ves los planes.", "Hasta 2 horas, o hasta que cierres la pestaña"],
              ],
            },
          },
        ],
      },
      {
        id: "terceros",
        title: "3. Servicios de terceros",
        blocks: [
          "Kascai no carga en sus páginas scripts de analítica, publicidad ni redes sociales.",
          "Cuando pagas, lo haces en la página de **Stripe**, y cuando entras con Google, en la de **Google**. Esas páginas pertenecen a esas empresas y usan sus propias cookies, conforme a sus políticas.",
          "Nuestro proveedor de alojamiento puede usar cookies técnicas propias para proteger el servicio y los entornos de prueba.",
        ],
      },
      {
        id: "gestion",
        title: "4. Cómo gestionarlas",
        blocks: [
          "Puedes ver y borrar las cookies desde la configuración de tu navegador. Si bloqueas las cookies técnicas, no podrás iniciar sesión ni usar Kascai, y te volveremos a preguntar tu edad.",
          "Si en el futuro usamos cookies que necesiten tu consentimiento, te lo pediremos antes de activarlas y podrás rechazarlas con la misma facilidad con que las aceptes.",
        ],
      },
    ],
  };
}
