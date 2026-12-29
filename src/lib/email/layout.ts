/**
 * Maqueta común de los correos de Kascai: HTML con tablas y estilos en línea (Gmail, Outlook y Apple Mail), fondo
 * claro, colores de marca, logotipo oficial completo centrado y versión de texto plano equivalente.
 * Sin imágenes decorativas: la única imagen es el logotipo (PNG público, HTTPS), con texto alternativo.
 */
import { COMPANY, companyLine } from "../legal/company.ts";

export const BRAND = {
  cream: "#fbf6ee",
  paper: "#fffdfa",
  ink: "#2a1b16",
  inkSoft: "#65544d",
  line: "#e2d9d0",
  brand: "#ad3a55",
  brandDeep: "#84253f",
  brandSoft: "#ffdfe0",
} as const;

/** Logotipo para correo (scripts/generate-email-logo.mjs): 744×247 px, mostrado a 248×82. */
export const LOGO_PATH = "/email/kascai-logo.png";
export const LOGO_WIDTH = 248;
export const LOGO_HEIGHT = 82;

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Bloques de contenido; todo el texto se escapa (nunca HTML recibido de fuera). */
export type Block =
  | { t: "p"; text: string }
  | { t: "list"; items: string[] }
  | { t: "facts"; rows: [string, string][] }
  | { t: "button"; label: string; href: string }
  | { t: "note"; text: string };

export type EmailContent = {
  subject: string;
  preheader: string;
  heading: string;
  blocks: Block[];
  /** «account»: pie para titulares de cuenta; «deleted»: la cuenta ya no existe. */
  footer: "account" | "deleted";
};

export type LayoutCtx = { baseUrl: string; assetBaseUrl: string; replyTo: string };

function blockHtml(b: Block): string {
  const p = `margin:0 0 16px 0;font-family:${FONT};font-size:16px;line-height:24px;color:${BRAND.ink};`;
  switch (b.t) {
    case "p":
      return `<p style="${p}">${esc(b.text)}</p>`;
    case "note":
      return `<p style="margin:0 0 16px 0;font-family:${FONT};font-size:14px;line-height:21px;color:${BRAND.inkSoft};">${esc(b.text)}</p>`;
    case "list":
      return (
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px 0;">` +
        b.items
          .map(
            (i) =>
              `<tr><td valign="top" style="padding:0 8px 6px 0;font-family:${FONT};font-size:16px;line-height:24px;color:${BRAND.brand};">&#8226;</td>` +
              `<td valign="top" style="padding:0 0 6px 0;font-family:${FONT};font-size:16px;line-height:24px;color:${BRAND.ink};">${esc(i)}</td></tr>`,
          )
          .join("") +
        `</table>`
      );
    case "facts":
      return (
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px 0;border:1px solid ${BRAND.line};border-radius:12px;background:${BRAND.cream};">` +
        b.rows
          .map(
            ([k, v], i) =>
              `<tr><td style="padding:12px 16px;${i ? `border-top:1px solid ${BRAND.line};` : ""}font-family:${FONT};font-size:14px;line-height:20px;color:${BRAND.inkSoft};">${esc(k)}</td>` +
              `<td align="right" style="padding:12px 16px;${i ? `border-top:1px solid ${BRAND.line};` : ""}font-family:${FONT};font-size:15px;line-height:20px;color:${BRAND.ink};font-weight:600;">${esc(v)}</td></tr>`,
          )
          .join("") +
        `</table>`
      );
    case "button":
      return (
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:8px auto 24px auto;">` +
        `<tr><td align="center" bgcolor="${BRAND.brand}" style="border-radius:999px;background:${BRAND.brand};">` +
        `<a href="${esc(b.href)}" target="_blank" style="display:inline-block;padding:14px 32px;font-family:${FONT};font-size:16px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:999px;">${esc(b.label)}</a>` +
        `</td></tr></table>`
      );
  }
}

function blockText(b: Block): string {
  switch (b.t) {
    case "p":
    case "note":
      return b.text;
    case "list":
      return b.items.map((i) => `- ${i}`).join("\n");
    case "facts":
      return b.rows.map(([k, v]) => `${k}: ${v}`).join("\n");
    case "button":
      return `${b.label}: ${b.href}`;
  }
}

/** Enlaces legales del pie de todos los correos (las mismas páginas que el pie de la web). */
const FOOTER_LINKS = [
  ["Privacidad", "/legal/privacidad"],
  ["Términos", "/legal/terminos"],
  ["Contratación", "/legal/contratacion"],
  ["Aviso legal", "/legal/aviso-legal"],
] as const;

function footerLines(c: EmailContent, ctx: LayoutCtx): { text: string; privacy: string; links: { label: string; href: string }[]; company: string } {
  const privacy = `${ctx.baseUrl}/legal/privacidad`;
  const links = FOOTER_LINKS.map(([label, path]) => ({ label, href: `${ctx.baseUrl}${path}` }));
  const text =
    c.footer === "deleted"
      ? `Te enviamos este último correo para confirmar la eliminación que solicitaste. Si tienes alguna duda, escríbenos a ${COMPANY.email}.`
      : `Recibes este correo porque tienes una cuenta en lofyou y es un aviso sobre ella, no publicidad. Si tienes alguna duda, responde a este correo o escríbenos a ${COMPANY.email}.`;
  return { text, privacy, links, company: companyLine() };
}

export function renderHtml(c: EmailContent, ctx: LayoutCtx): string {
  const f = footerLines(c, ctx);
  const logo = `${ctx.assetBaseUrl}${LOGO_PATH}`;
  const body = c.blocks.map(blockHtml).join("\n");
  return `<!DOCTYPE html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<meta name="x-apple-disable-message-reformatting">
<title>${esc(c.subject)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
  :root { color-scheme: light; supported-color-schemes: light; }
  body { margin:0; padding:0; width:100% !important; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  img { border:0; outline:none; text-decoration:none; -ms-interpolation-mode:bicubic; }
  a { color:${BRAND.brandDeep}; }
  @media only screen and (max-width:620px) {
    .k-card { padding:28px 20px !important; }
    .k-outer { padding:16px 8px !important; }
    .k-h1 { font-size:22px !important; line-height:28px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:${BRAND.cream};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${BRAND.cream};opacity:0;">${esc(c.preheader)}${"&#8199;&#65279;&#847; ".repeat(30)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${BRAND.cream}" style="background:${BRAND.cream};">
<tr><td align="center" class="k-outer" style="padding:32px 16px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
<tr><td align="center" style="padding:8px 0 24px 0;">
<a href="${esc(ctx.baseUrl)}" target="_blank" style="text-decoration:none;"><img src="${esc(logo)}" width="${LOGO_WIDTH}" height="${LOGO_HEIGHT}" alt="lofyou" style="display:block;width:${LOGO_WIDTH}px;max-width:100%;height:auto;margin:0 auto;font-family:${FONT};font-size:28px;font-weight:700;color:${BRAND.brand};"></a>
</td></tr>
<tr><td class="k-card" bgcolor="${BRAND.paper}" style="background:${BRAND.paper};border:1px solid ${BRAND.line};border-radius:20px;padding:36px 40px;">
<h1 class="k-h1" style="margin:0 0 20px 0;font-family:${FONT};font-size:24px;line-height:32px;font-weight:700;color:${BRAND.ink};">${esc(c.heading)}</h1>
${body}
<p style="margin:8px 0 0 0;font-family:${FONT};font-size:16px;line-height:24px;color:${BRAND.ink};">El equipo de lofyou</p>
</td></tr>
<tr><td align="center" style="padding:24px 16px 8px 16px;font-family:${FONT};font-size:12px;line-height:18px;color:${BRAND.inkSoft};">
${esc(f.text)}<br>
${f.links.map((l) => `<a href="${esc(l.href)}" target="_blank" style="color:${BRAND.inkSoft};text-decoration:underline;">${esc(l.label)}</a>`).join(" &middot; ")}<br>
${esc(f.company)}
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

export function renderText(c: EmailContent, ctx: LayoutCtx): string {
  const f = footerLines(c, ctx);
  return [
    "lofyou",
    "",
    c.heading,
    "",
    ...c.blocks.flatMap((b) => [blockText(b), ""]),
    "El equipo de lofyou",
    "",
    "--",
    f.text,
    ...f.links.map((l) => `${l.label}: ${l.href}`),
    f.company,
    "",
  ].join("\n");
}
