/**
 * Modo de funcionamiento según la configuración (sin dependencias: lo usan el proxy y las pruebas).
 * - supabase: cuentas, cuotas y cobros (las tres variables de Supabase presentes).
 * - local: modo de desarrollo sin cuentas (ninguna variable de Supabase y fuera de Vercel).
 * - misconfigured: configuración incompleta, o Vercel sin Supabase. La app NO debe abrirse en modo local (sin cuentas,
 *   cuotas ni cobros, pero con el proveedor de IA real): se rechazan las páginas y APIs privadas con 503.
 */
export type DeploymentMode = "supabase" | "local" | "misconfigured";

type Env = Record<string, string | undefined>;

export function deploymentMode(env: Env = process.env): DeploymentMode {
  const vars = [env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, env.SUPABASE_SERVICE_ROLE_KEY].map(Boolean);
  if (vars.every(Boolean)) return "supabase";
  if (vars.some(Boolean) || env.VERCEL_ENV) return "misconfigured";
  return "local";
}
