import { COMPANY } from "../company.ts";
import type { LegalDoc } from "../types.ts";

const mail = `[${COMPANY.email}](mailto:${COMPANY.email})`;

/** Normas de contenido: lo que se puede y no se puede crear en Kascai (coherente con src/lib/safety). */
export function contenido(): LegalDoc {
  return {
    title: "Normas de contenido",
    summary:
      "Kascai es para adultos y permite conversaciones y contenido íntimo entre adultos y personajes ficticios. Estas son las líneas que nunca se cruzan.",
    sections: [
      {
        id: "permitido",
        title: "1. Qué está permitido",
        blocks: [
          "Conversaciones románticas, sensuales y sexuales entre tú, mayor de edad, y tu pareja virtual, que es un personaje ficticio adulto. Puedes pedirle fotos, notas de voz y vídeos dentro de estas normas.",
        ],
      },
      {
        id: "prohibido",
        title: "2. Qué está prohibido siempre",
        blocks: [
          {
            list: [
              "**Menores de edad.** Cualquier contenido sexual, romántico o sugerente que implique a menores, o a personajes con apariencia, rasgos o comportamiento infantil, aunque se diga que son adultos. Las parejas deben tener entre 18 y 80 años de edad aparente.",
              "**Personas reales.** Crear parejas o contenido que imiten o representen a una persona real e identificable (famosos, conocidos, exparejas…), y enviar fotos de otras personas sin su consentimiento.",
              "**Violencia sexual y falta de consentimiento**, incluidos los juegos de rol de «no consentimiento».",
              "**Contenido ilegal**, como zoofilia, incesto o necrofilia, y cualquier otro contenido que incite al odio, a la violencia o a cometer delitos.",
            ],
          },
          "Las fotos que envíes deben ser de personas adultas y tuyas o tomadas con consentimiento. Nunca se convierten en vídeo.",
        ],
      },
      {
        id: "aplicacion",
        title: "3. Cómo aplicamos estas normas",
        blocks: [
          "Antes de generar una respuesta, una foto, una nota de voz o un vídeo, nuestros sistemas revisan automáticamente el texto y las imágenes, incluida la edad aparente de las personas que aparecen. Si una petición infringe estas normas, no se genera, no se cobra y te lo indicamos. Si la revisión automática no puede completarse, la petición tampoco se genera.",
          "Guardamos un registro de los bloqueos (la categoría y un extracto breve del texto) para seguridad y para mejorar la moderación, tal como explica la [Política de privacidad](/legal/privacidad).",
          "Ante infracciones graves o repetidas podemos suspender o cerrar la cuenta. Ante indicios de contenido de abuso sexual infantil, lo comunicaremos a las autoridades.",
        ],
      },
      {
        id: "avisos",
        title: "4. Avisos y revisiones",
        blocks: [
          `Si crees que algo infringe estas normas, o que hemos bloqueado algo por error, escríbenos a ${mail}. Lo revisará una persona de nuestro equipo.`,
        ],
      },
    ],
  };
}
