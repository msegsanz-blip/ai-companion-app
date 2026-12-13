/**
 * Token firmado (HMAC-SHA256) que acredita que el usuario superó la
 * verificación de edad. Se guarda en una cookie httpOnly y lo valida el proxy.
 * Funciona con Web Crypto, por lo que sirve tanto en el proxy como en Route Handlers.
 */
export const AGE_COOKIE = "age_verified";
export const AGE_COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 días
export const MIN_AGE = 18;

export type AgeMethod = "self_declaration" | "provider";

function secret() {
  const s = process.env.AGE_GATE_SECRET;
  if (!s && process.env.NODE_ENV === "production") {
    throw new Error("AGE_GATE_SECRET es obligatorio en producción");
  }
  return s ?? "dev-only-insecure-secret";
}

export async function hmac(data: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return btoa(String.fromCharCode(...new Uint8Array(sig)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Comparación en tiempo constante (firmas HMAC): no revela cuántos caracteres coinciden. */
export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function createAgeToken(method: AgeMethod) {
  const payload = `${method}.${Date.now()}`;
  return `${payload}.${await hmac(payload)}`;
}

export async function verifyAgeToken(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const i = token.lastIndexOf(".");
  if (i < 0) return false;
  const payload = token.slice(0, i);
  const issued = Number(payload.split(".")[1]);
  if (!Number.isFinite(issued) || Date.now() - issued > AGE_COOKIE_MAX_AGE * 1000) return false;
  try {
    return safeEqual(await hmac(payload), token.slice(i + 1));
  } catch {
    return false;
  }
}

export function ageFromBirthdate(iso: string, now = new Date()): number | null {
  // Formato estricto AAAA-MM-DD y fecha existente (Date convertiría el 31 de febrero en el 3 de marzo).
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!parts) return null;
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime()) || d.getFullYear() !== +parts[1] || d.getMonth() + 1 !== +parts[2] || d.getDate() !== +parts[3]) return null;
  if (d > now) return null;
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
  return age;
}
