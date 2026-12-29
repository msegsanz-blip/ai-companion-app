import { supportEmail } from "@/lib/kascai/support";

/** Enlace al correo de soporte (info@lofyou.com salvo que NEXT_PUBLIC_SUPPORT_EMAIL indique otro válido). */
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
