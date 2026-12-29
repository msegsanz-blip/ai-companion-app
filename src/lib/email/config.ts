/**
 * Configuración de los correos transaccionales (solo servidor; sin dependencias para poder probarla sin Next).
 *
 * Variables:
 *   EMAIL_NOTIFICATIONS   "on" para activar el sistema. Sin ella no se encola ni se envía nada (la cola de 0026 puede
 *                         no existir todavía): ninguna operación de Kascai depende de los correos.
 *   RESEND_API_KEY        clave de Resend (secreta). Sin ella los correos se encolan y quedan «skipped: no_api_key».
 *   EMAIL_FROM            remitente. Por defecto «lofyou <no-reply@lofyou.com>» (dominio lofyou.com verificado en Resend;
 *                         la clave RESEND_API_KEY debe poder enviar desde él).
 *   EMAIL_REPLY_TO        respuesta. Por defecto info@lofyou.com (buzón real).
 *   APP_BASE_URL          origen público de los enlaces (p. ej. https://kascai.com). Obligatorio para enviar.
 *   EMAIL_ASSET_BASE_URL  base HTTPS pública del logotipo (por defecto APP_BASE_URL); puede llevar ruta, p. ej. un
 *                         bucket público: <base>/email/kascai-logo.png. Sin parámetros ni fragmento. Debe ser accesible
 *                         sin sesión: la Preview de Vercel está protegida y sus imágenes no cargan en un correo.
 *   EMAIL_ALLOWLIST       direcciones o dominios (@dominio) separados por comas. Si existe, solo se envía a ellos; el
 *                         resto queda «skipped: not_allowlisted». En Preview (VERCEL_ENV=preview) es obligatoria: sin
 *                         ella no se envía a nadie, para que un olvido nunca escriba a usuarios ajenos a las pruebas.
 *   RESEND_WEBHOOK_SECRET opcional: secreto de firma (whsec_…) del webhook de Resend para registrar entregas.
 *   EMAIL_WELCOME_SINCE   fecha y hora ISO de activación de la bienvenida (p. ej. 2027-01-15T10:00:00Z). Solo reciben
 *                         bienvenida las cuentas verificadas desde entonces; sin ella no se envía ninguna (así nunca
 *                         llega a quien ya estaba registrado).
 *   EMAIL_SWEEP_MS        intervalo mínimo entre barridos de la cola con la actividad de los usuarios (por defecto
 *                         60000 ms por instancia); reintenta los pendientes sin esperar a la tarea programada.
 *   EMAIL_FOLLOWUP_MS     tiempo máximo que la invocación que envía sigue viva para repetir un error temporal de
 *                         Resend (por defecto 20000 ms: un reintento a los 15 s, solo si hubo error). Los siguientes los
 *                         hace el planificador de Supabase (0027, cada minuto). 0 lo desactiva.
 *   RESEND_API_BASE       solo pruebas locales (simulador). Nunca en Vercel.
 * El código de acceso (SMTP de Supabase Auth, configurado en su panel) no usa nada de esto.
 */
export type EmailConfig = {
  enabled: boolean;
  apiKey: string | null;
  from: string;
  replyTo: string;
  baseUrl: string | null;
  assetBaseUrl: string | null;
  allowlist: string[] | null;
  /** Preview sin lista: no se envía a nadie. */
  requireAllowlist: boolean;
  apiBase: string;
  welcomeSince: Date | null;
  sweepMs: number;
  followUpMs: number;
};

const DEFAULT_FROM = "lofyou <no-reply@lofyou.com>";
const DEFAULT_REPLY_TO = "info@lofyou.com";

const origin = (v: string | undefined) => {
  if (!v) return null;
  try {
    const u = new URL(v.trim());
    if (u.protocol !== "https:" && !(u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname))) return null;
    return u.origin;
  } catch {
    return null;
  }
};

/** Base de recursos: como `origin`, pero conserva la ruta (sin «/» final). Rechaza parámetros y fragmentos. */
const assetBase = (v: string | undefined) => {
  const o = origin(v);
  if (!o) return null;
  const u = new URL(v!.trim());
  if (u.search || u.hash || u.username || u.password) return null;
  return o + u.pathname.replace(/\/+$/, "");
};

/** Solo fechas ISO completas con zona (evita que «2027-01-15» se interprete según la zona del servidor). */
const isoDate = (v: string | undefined) => {
  const t = v?.trim();
  if (!t || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(t)) return null;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d;
};
const sweep = (v: string | undefined, fallback = 60_000) => {
  const n = Number(v);
  return v !== undefined && v.trim() !== "" && Number.isFinite(n) && n >= 0 ? n : fallback;
};

export function emailConfig(env: Record<string, string | undefined> = process.env): EmailConfig {
  const baseUrl = origin(env.APP_BASE_URL);
  const list = (env.EMAIL_ALLOWLIST ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return {
    enabled: env.EMAIL_NOTIFICATIONS === "on",
    apiKey: env.RESEND_API_KEY?.trim() || null,
    from: env.EMAIL_FROM?.trim() || DEFAULT_FROM,
    replyTo: env.EMAIL_REPLY_TO?.trim() || DEFAULT_REPLY_TO,
    baseUrl,
    assetBaseUrl: assetBase(env.EMAIL_ASSET_BASE_URL) ?? baseUrl,
    allowlist: list.length ? list : null,
    requireAllowlist: env.VERCEL_ENV === "preview",
    apiBase: (env.RESEND_API_BASE?.trim() || "https://api.resend.com").replace(/\/$/, ""),
    welcomeSince: isoDate(env.EMAIL_WELCOME_SINCE),
    sweepMs: sweep(env.EMAIL_SWEEP_MS),
    followUpMs: sweep(env.EMAIL_FOLLOWUP_MS, 20_000),
  };
}

/** ¿Se puede enviar a esta dirección con la lista de pruebas actual? */
export function allowedRecipient(cfg: Pick<EmailConfig, "allowlist"> & { requireAllowlist?: boolean }, email: string) {
  if (!cfg.allowlist) return !cfg.requireAllowlist;
  const e = email.trim().toLowerCase();
  return cfg.allowlist.some((x) => (x.startsWith("@") ? e.endsWith(x) : e === x));
}
