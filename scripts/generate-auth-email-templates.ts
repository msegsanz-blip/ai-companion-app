/**
 * Genera las plantillas de correo de Supabase Auth con la identidad de lofyou (mismo diseño que los correos de la app,
 * src/lib/email/layout.ts). Las variables de Supabase ({{ .Token }}, {{ .ConfirmationURL }}, {{ .SiteURL }}) se escriben
 * tal cual. Salida: docs/supabase-auth-lofyou/*.html y auth-templates.json (cuerpo para la API de gestión; sin secretos).
 * Uso: node --experimental-strip-types scripts/generate-auth-email-templates.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { BRAND, renderHtml, type Block, type EmailContent } from "../src/lib/email/layout.ts";

const OUT = new URL("../docs/supabase-auth-lofyou/", import.meta.url);
const ctx = {
  baseUrl: "{{ .SiteURL }}",
  assetBaseUrl: "https://qqgsakmfmgzttwwoweog.supabase.co/storage/v1/object/public/email-assets",
  replyTo: "info@lofyou.com",
};
const CODE = "__CODIGO__";
const codeHtml = `<p style="margin:0 0 16px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:32px;line-height:40px;font-weight:700;letter-spacing:6px;color:${BRAND.brandDeep};">{{ .Token }}</p>`;
const help = "Si no lo has pedido tú, ignora este correo. Si tienes alguna duda, escríbenos a info@lofyou.com.";

type T = { key: string; subject: string; preheader: string; heading: string; blocks: Block[] };
const code = (intro: string, heading: string, subject: string, key: string): T => ({
  key, subject, heading, preheader: "Tu código para entrar en lofyou.",
  blocks: [{ t: "p", text: intro }, { t: "p", text: CODE }, { t: "note", text: "El código caduca en unos minutos y solo se puede usar una vez." }, { t: "note", text: help }],
});
const link = (key: string, subject: string, heading: string, intro: string, label: string): T => ({
  key, subject, heading, preheader: intro,
  blocks: [{ t: "p", text: intro }, { t: "button", label, href: "{{ .ConfirmationURL }}" }, { t: "note", text: help }],
});

const templates: T[] = [
  // Usadas por la app (signInWithOtp + verifyOtp, código de 6 dígitos): cuenta nueva y cuenta existente.
  code("Introduce este código en lofyou para crear tu cuenta:", "Tu código de acceso", "Tu código de acceso a lofyou", "confirmation"),
  code("Introduce este código en lofyou para entrar en tu cuenta:", "Tu código de acceso", "Tu código de acceso a lofyou", "magic_link"),
  code("Introduce este código en lofyou para confirmar que eres tú:", "Confirma que eres tú", "Tu código de verificación de lofyou", "reauthentication"),
  // No las usa la app hoy; se dejan con la marca y las variables estándar de Supabase.
  link("invite", "Te han invitado a lofyou", "Te han invitado a lofyou", "Te han invitado a crear una cuenta en lofyou.", "Aceptar la invitación"),
  link("recovery", "Restablece tu acceso a lofyou", "Restablece tu acceso", "Hemos recibido una solicitud para restablecer el acceso a tu cuenta de lofyou.", "Restablecer acceso"),
  link("email_change", "Confirma tu nuevo correo en lofyou", "Confirma tu nuevo correo", "Confirma que quieres usar {{ .NewEmail }} en tu cuenta de lofyou.", "Confirmar el cambio"),
];

/**
 * Ajustes para Auth: (1) sin enlaces que dependan de la «Site URL» de Supabase (las plantillas actuales no tienen
 * ninguno; solo quedan {{ .ConfirmationURL }} donde Supabase lo exige); (2) pie sin «responde a este correo», porque el
 * SMTP de Supabase no permite Reply-To y la respuesta iría a no-reply@lofyou.com.
 */
function authOnly(html: string): string {
  const out = html
    .replace(/<a href="\{\{ \.SiteURL \}\}" [^>]*>(<img [^>]*>)<\/a>/, "$1")
    .replace(/<a href="\{\{ \.SiteURL \}\}\/legal\/privacidad".*?<br>\n/, "")
    .replace(
      /Recibes este correo porque[^<]*<br>/,
      "Has recibido este correo porque se ha solicitado acceso a lofyou con esta dirección. Si tienes alguna duda, escríbenos a info@lofyou.com.<br>",
    );
  if (out.includes("{{ .SiteURL }}") || out.includes("responde a este correo")) throw new Error("ajuste de Auth incompleto");
  return out;
}

mkdirSync(OUT, { recursive: true });
const api: Record<string, string> = {};
for (const t of templates) {
  const c: EmailContent = { subject: t.subject, preheader: t.preheader, heading: t.heading, blocks: t.blocks, footer: "account" };
  const html = authOnly(renderHtml(c, ctx).replace(new RegExp(`<p[^>]*>${CODE}</p>`), codeHtml));
  if (t.blocks.some((b) => b.t === "p" && b.text === CODE) && !html.includes("{{ .Token }}")) throw new Error(`sin código: ${t.key}`);
  writeFileSync(new URL(`${t.key}.html`, OUT), html);
  api[`mailer_subjects_${t.key}`] = t.subject;
  api[`mailer_templates_${t.key}_content`] = html;
}
writeFileSync(new URL("auth-templates.json", OUT), JSON.stringify(api, null, 1) + "\n");
console.log(Object.keys(api).length / 2, "plantillas");
