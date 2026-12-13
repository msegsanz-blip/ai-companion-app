import { supportEmail } from "@/lib/kascai/support";

/** Enlace al correo de soporte, solo si está configurado (no se inventa ninguna dirección). */
export function SupportLink({ prefix = "", className = "" }: { prefix?: string; className?: string }) {
  const email = supportEmail();
  if (!email) return null;
  return (
    <span className={className} data-testid="support-email">
      {prefix}
      <a href={`mailto:${email}`} className="underline underline-offset-2 hover:text-ink">
        {email}
      </a>
    </span>
  );
}
