/**
 * Mensajes de error para el usuario (fase 5 UX: UX-014, UX-015, UX-020). Módulo puro: lo usan el navegador, el
 * servidor y las pruebas unitarias.
 *
 * Reglas:
 * - Siempre en español y en lenguaje de persona: nunca «Error 500», nombres de proveedores, fases técnicas ni texto
 *   de la base de datos.
 * - La referencia técnica no va dentro del mensaje: se muestra aparte, discreta, como «Código de soporte».
 * - Los mensajes ya preparados por el servidor para el usuario (límites, saldo, validaciones…) se respetan.
 */

/** Mensaje por código de estado HTTP (0 = sin conexión). */
export function statusMessage(status: number): string {
  if (status === 0) return "Sin conexión. Revisa tu red e inténtalo de nuevo.";
  if (status === 401) return "Tu sesión ha caducado. Vuelve a iniciar sesión para continuar.";
  if (status === 403) return "No tienes acceso a esta acción.";
  if (status === 404) return "No hemos encontrado lo que buscabas.";
  if (status === 408 || status === 504) return "Está tardando más de lo normal. Inténtalo de nuevo en unos segundos.";
  if (status === 413) return "El archivo es demasiado grande.";
  if (status === 429) return "Has hecho muchas peticiones seguidas. Espera un momento y vuelve a intentarlo.";
  if (status === 503) return "El servicio no está disponible en este momento. Inténtalo de nuevo en unos minutos.";
  if (status >= 500) return "Algo ha fallado por nuestra parte. Inténtalo de nuevo en unos segundos.";
  return "No se ha podido completar la acción. Inténtalo de nuevo.";
}

/** Nombres internos que nunca deben llegar al usuario (proveedores, infraestructura, fases y códigos técnicos). */
const INTERNAL = /\b(venice|supabase|postgres(?:ql)?|pgrst\w*|stripe|openai|kokoro|whisper|vercel|sql|rpc|jwt|stack|undefined|null|error \d{3}|status \d{3})\b|\bfase:|\bsistema:/i;

/** Quita la referencia técnica incrustada en un mensaje antiguo: «(ref. abc123)», «(ref abc123)», « · ref abc123». */
export function stripRef(text: string): string {
  return text
    .replace(/\s*\(ref\.?\s*[\w-]+\)/gi, "")
    .replace(/\s*·\s*ref\.?\s*[\w-]+/gi, "")
    .replace(/\s+([.,;])/g, "$1")
    .trim();
}

/**
 * Textos de proveedores conocidos (mensajes antiguos guardados en conversaciones o del servidor anterior): se
 * reescriben en neutro. El resto de mensajes con nombres internos se sustituyen por el mensaje del código de estado.
 */
const LEGACY: [RegExp, string][] = [
  [/El proveedor de generación ha rechazado esta solicitud[.:]?\s*(?=Venice)/gi, ""],
  [/El proveedor de generación ha rechazado esta solicitud\./gi, "Esta petición no ha superado los filtros de contenido."],
  [/El proveedor de generación ha rechazado esta solicitud:?\s*/gi, ""],
  [/Venice ha difuminado (la imagen|el retrato) por su filtro de contenido(, así que no se ha enviado)?\./gi, "El resultado no ha superado nuestros filtros de contenido."],
  [/Venice ha devuelto (la imagen|el retrato) difuminad[oa](, así que no se ha enviado)?\./gi, "El resultado no ha superado nuestros filtros de contenido."],
  [/Venice ha rechazado el vídeo por su política de contenido\./gi, "No se ha podido crear este vídeo con esa petición."],
  [/El vídeo ya no está disponible en Venice\./gi, "El vídeo ya no está disponible."],
  [/El proveedor de voz ha rechazado este mensaje\./gi, "No se ha podido crear la nota de voz de este mensaje."],
];

/** Texto seguro para el usuario: sin referencia incrustada ni nombres internos. */
export function publicText(text: string | null | undefined, status = 500): string {
  if (!text) return statusMessage(status);
  let out = stripRef(text);
  for (const [re, to] of LEGACY) out = out.replace(re, to);
  out = out.replace(/\s{2,}/g, " ").trim();
  return INTERNAL.test(out) ? statusMessage(status) : out;
}

/**
 * Mensaje de una respuesta de error del servidor. Los 5xx usan el mensaje del catálogo salvo que el servidor haya
 * preparado uno propio sin datos internos (p. ej. «No se pudo verificar la seguridad del contenido…»).
 */
export function messageFor(status: number, serverMessage?: unknown): string {
  if (typeof serverMessage !== "string" || !serverMessage.trim()) return statusMessage(status);
  // Mensajes genéricos del servidor para errores internos: se sustituyen por el del catálogo.
  if (/^(error inesperado|ha fallado el servidor)/i.test(serverMessage.trim())) return statusMessage(status);
  return publicText(serverMessage, status);
}

/** Código de soporte (la referencia del registro del servidor), solo si es un identificador corto y limpio. */
export function supportCodeFrom(data: unknown): string | null {
  const ref = data && typeof data === "object" ? (data as { ref?: unknown }).ref : null;
  return typeof ref === "string" && /^[A-Za-z0-9-]{4,40}$/.test(ref) ? ref : null;
}
