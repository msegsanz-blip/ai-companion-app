import "server-only";
import { VeniceError, veniceModels } from "@/lib/venice/config";

/**
 * Cliente de ElevenLabs (solo servidor) para la voz de la pareja con `NEXT_PUBLIC_VOICE_TTS_PROVIDER=elevenlabs`.
 *
 * - Modelo: Eleven v4 (`ELEVENLABS_TTS_MODEL`, por defecto `eleven_v4`). ElevenLabs lo ofrece a través de la API de
 *   diálogo (`POST /v1/text-to-dialogue`): una sola entrada con el texto y la voz. Es lo mismo que se probó el
 *   2026-12-24 (18 audios en español, ninguno rechazado).
 * - Clave: `ELEVENLABS_API_KEY`, solo en el servidor (cabecera `xi-api-key`); nunca llega al navegador ni a los
 *   registros. Sin clave, la nota no se genera y la respuesta va escrita, como con cualquier fallo de voz.
 * - `ELEVENLABS_API_BASE`: solo para los simuladores de pruebas (por defecto, la API pública de ElevenLabs).
 *
 * Los errores usan los mismos códigos que el resto de proveedores de voz (`VeniceError`), para que el chat, las cuotas,
 * los créditos y las devoluciones se comporten exactamente igual con cualquier proveedor.
 */
const apiBase = () => (process.env.ELEVENLABS_API_BASE?.trim() || "https://api.elevenlabs.io").replace(/\/+$/, "");

/** Rechazo por el contenido del texto (y no un fallo técnico): solo con un motivo de moderación explícito. */
const POLICY = /moderat|content[_ ]?polic|prohibited|safety|violat|not allowed|blocked/i;

/**
 * Error de ElevenLabs: `detail.status` es el código concreto (p. ej. `quota_exceeded`, `api_key_id_used_as_api_key`) y
 * `detail.type` la categoría (`authentication_error`, `validation_error`…). El mensaje nunca contiene la clave.
 */
function detailOf(body: string): { code: string; type: string; message: string } {
  try {
    const d = JSON.parse(body) as { detail?: string | { code?: string; status?: string; type?: string; message?: string } };
    if (typeof d.detail === "string") return { code: "", type: "", message: d.detail.slice(0, 160) };
    return { code: String(d.detail?.status ?? d.detail?.code ?? ""), type: String(d.detail?.type ?? ""), message: String(d.detail?.message ?? "").replace(/\s+/g, " ").slice(0, 160) };
  } catch {
    return { code: "", type: "", message: body.replace(/\s+/g, " ").slice(0, 160) };
  }
}

export async function synthesizeElevenLabs(opts: { text: string; voice: string; timeoutMs?: number }): Promise<{ bytes: Uint8Array; mime: string }> {
  const key = process.env.ELEVENLABS_API_KEY?.trim();
  if (!key) throw new VeniceError("La voz de ElevenLabs no está configurada.", 503, "not_configured");
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/v1/text-to-dialogue?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({ model_id: veniceModels.tts, inputs: [{ text: opts.text, voice_id: opts.voice }] }),
      cache: "no-store",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 25_000),
    });
  } catch (e) {
    if (e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError")) {
      throw new VeniceError("El servicio de voz no respondió a tiempo.", 504, "timeout");
    }
    throw new VeniceError("No se pudo conectar con ElevenLabs.", 502, "upstream");
  }
  if (!res.ok) {
    const { code, type, message } = detailOf(await res.text().catch(() => ""));
    const what = `TTS ${res.status}: ${[code, message].filter(Boolean).join(" ") || "error de ElevenLabs"}`;
    if (POLICY.test(`${code} ${message}`)) throw new VeniceError(what, 422, "content_policy");
    // Como Venice: un 401/402 del PROVEEDOR nunca llega como 401/402 (en Kascai significan «inicia sesión» o «paga»).
    if (/quota|credit|limit_reached|payment/i.test(code)) {
      console.error(JSON.stringify({ event: "elevenlabs_insufficient_balance", status: res.status }));
      throw new VeniceError(what, 503, "insufficient_balance");
    }
    // Clave inválida, revocada, sin permiso o con restricción de IP. ElevenLabs puede responderlo con 400 (p. ej. el
    // identificador de la clave en lugar de la clave, `api_key_id_used_as_api_key`): es un fallo de configuración, no
    // una petición mal formada. Aviso operativo explícito para detectarlo sin el código de soporte.
    if (res.status === 401 || res.status === 403 || type === "authentication_error" || type === "authorization_error") {
      console.error(JSON.stringify({ event: "elevenlabs_unauthorized", status: res.status, code: code || null }));
      throw new VeniceError(what, 502, "unauthorized");
    }
    if (res.status === 429) throw new VeniceError(what, 429, "rate_limited");
    if (res.status === 404) throw new VeniceError(what, 404, "model_unavailable");
    if (res.status === 400 || res.status === 422) throw new VeniceError(what, 400, "bad_request");
    // Igual que Venice: 500/503 = servicio de voz no disponible por ahora (mismo aviso y registro en el chat).
    if (res.status === 500 || res.status === 503) throw new VeniceError(what, 503, "model_unavailable");
    throw new VeniceError(what, 502, "upstream");
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch {
    throw new VeniceError("El servicio de voz no respondió a tiempo.", 504, "timeout");
  }
  if (!bytes.length) throw new VeniceError("ElevenLabs devolvió un audio vacío.", 502, "upstream");
  return { bytes, mime: "audio/mpeg" };
}
