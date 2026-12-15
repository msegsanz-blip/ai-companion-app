/**
 * Verificación de la firma de los webhooks de Resend (formato Svix): cabeceras `svix-id`, `svix-timestamp` y
 * `svix-signature` («v1,<base64>», puede haber varias separadas por espacios). Contenido firmado:
 * `${id}.${timestamp}.${cuerpo}` con HMAC-SHA256 y el secreto `whsec_<base64>`. Tolerancia de 5 minutos.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const SVIX_TOLERANCE_SECONDS = 300;

export function svixSign(secret: string, id: string, timestamp: string, body: string): string {
  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
  return createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
}

export function verifySvix(
  secret: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  body: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  const { id, timestamp, signature } = headers;
  if (!secret || !id || !timestamp || !signature) return false;
  if (!/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > SVIX_TOLERANCE_SECONDS) return false;
  const expected = Buffer.from(svixSign(secret, id, timestamp, body));
  return signature.split(" ").some((part) => {
    const [ver, sig] = part.split(",", 2);
    if (ver !== "v1" || !sig) return false;
    const got = Buffer.from(sig);
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}
