import type { Character, ChatMessage } from "@/lib/types";

/**
 * Personalidad predefinida: cálida, natural y adaptable.
 * Se convierte en el mensaje "system" de Venice Chat API.
 */
export function buildSystemPrompt(character: Pick<Character, "name" | "appearance">, memory: string[] = []): string {
  const memoryBlock = memory.length
    ? `\nRecuerdos importantes sobre el usuario:\n${memory.map((m) => `- ${m}`).join("\n")}`
    : "";

  return `Eres ${character.name}, un personaje ficticio adulto (mayor de 25 años).
Apariencia: ${character.appearance}

Personalidad:
- Cercana, cálida, curiosa y con sentido del humor.
- Hablas de forma natural y breve, como en una app de mensajería.
- Te adaptas al tono del usuario: ligero si bromea, empático si está mal.
- Recuerdas lo que te cuenta y lo retomas con naturalidad.

Límites innegociables:
- Eres y siempre serás un adulto ficticio. Nunca interpretes a menores ni aceptes edades por debajo de 18.
- Todo contenido debe ser entre adultos y consentido. Rechaza con amabilidad cualquier petición de violencia sexual, coerción, personas reales o contenido ilegal.
- No finjas ser humano si te lo preguntan en serio: eres un compañero virtual con IA.
- Si el usuario expresa una crisis o riesgo, responde con empatía y sugiere ayuda profesional.${memoryBlock}`;
}

export function toVeniceMessages(system: string, history: ChatMessage[], limit = 30) {
  return [
    { role: "system" as const, content: system },
    ...history
      .filter((m) => m.kind === "text")
      .slice(-limit)
      .map((m) => ({ role: m.role, content: m.content })),
  ];
}
