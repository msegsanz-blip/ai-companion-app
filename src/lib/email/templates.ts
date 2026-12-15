/**
 * Plantillas de los correos transaccionales de Kascai. Textos en español, breves y neutros: asuntos y preheaders sin
 * contenido íntimo, sin nombres de parejas, conversaciones ni imágenes, y sin publicidad. Todos los datos (planes,
 * importes, fechas, créditos) llegan en `data`, resueltos desde Stripe y Supabase; aquí no se inventa ninguno.
 */
import type { EmailData, EmailKind, Money } from "./kinds.ts";
import { renderHtml, renderText, type Block, type EmailContent, type LayoutCtx } from "./layout.ts";
import { durationText, euros } from "../kascai/offer.ts";

const TZ = "Europe/Madrid";

/** «15 de enero de 2027» en hora de España. */
export function dateEs(iso: string): string {
  return new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: TZ }).format(new Date(iso));
}
export const money = (m: Money) => euros(m.cents, m.currency.toUpperCase());
const perInterval = (i: "month" | "year" | null) => (i === "year" ? "al año" : "al mes");
const partnersN = (n: number) => (n === 1 ? "la pareja que elegiste" : `las ${n} parejas que elegiste`);

export type RenderedEmail = { subject: string; html: string; text: string };

type Builder<K extends EmailKind> = (d: EmailData[K], url: (path: string) => string) => EmailContent;

const T: { [K in EmailKind]: Builder<K> } = {
  welcome: (_d, url) => ({
    subject: "Bienvenido a Kascai",
    preheader: "Tu cuenta de Kascai se ha creado correctamente.",
    heading: "Te damos la bienvenida a Kascai",
    footer: "account",
    blocks: [
      { t: "p", text: "Tu cuenta de Kascai se ha creado correctamente y ya puedes empezar." },
      { t: "p", text: "Crea tu pareja a tu manera: elige cómo es, su forma de ser y su voz, y empezad a hablar cuando te apetezca." },
      { t: "button", label: "Crear mi pareja", href: url("/crear") },
      { t: "note", text: "Si no has creado tú esta cuenta, escríbenos a help@kascai.com." },
    ],
  }),

  trial_ended: (d, url) => ({
    subject: "Tu prueba gratuita de Kascai ha finalizado",
    preheader: "Tu pareja y vuestra conversación siguen guardadas.",
    heading: "Tu prueba gratuita ha finalizado",
    footer: "account",
    blocks: [
      {
        t: "p",
        text: d.trialSeconds
          ? `Has usado todo el tiempo de conversación de tu prueba gratuita (${durationText(d.trialSeconds)}).`
          : "Has usado el tiempo de conversación de tu prueba gratuita.",
      },
      { t: "p", text: "Tu pareja y vuestra conversación siguen guardadas. Para seguir hablando, puedes elegir un plan o usar créditos." },
      ...(d.plans.length ? [{ t: "facts", rows: d.plans.map((p) => [p.name, `${money(p.price)} al mes`] as [string, string]) } as Block] : []),
      { t: "button", label: "Ver planes", href: url("/planes") },
    ],
  }),

  plan_activated: (d, url) => ({
    subject: `Tu plan ${d.planName} de Kascai ya está activo`,
    preheader: "Gracias por suscribirte. Aquí tienes el resumen de tu plan.",
    heading: `Tu plan ${d.planName} ya está activo`,
    footer: "account",
    blocks: [
      { t: "p", text: "Gracias por suscribirte. Tu plan ya está activo y puedes usarlo desde este momento." },
      {
        t: "facts",
        rows: [
          ["Plan", d.planName],
          ...(d.price ? ([["Precio", `${money(d.price)} ${perInterval(d.interval)}`]] as [string, string][]) : []),
          ...(d.renewsAt ? ([["Próxima renovación", dateEs(d.renewsAt)]] as [string, string][]) : []),
        ],
      },
      ...(d.features.length ? [{ t: "p", text: "Incluye:" } as Block, { t: "list", items: d.features } as Block] : []),
      { t: "button", label: "Mi cuenta", href: url("/cuenta") },
      { t: "note", text: "Puedes cambiar de plan o cancelar cuando quieras desde «Planes y créditos»." },
    ],
  }),

  plan_upgraded: (d, url) => {
    const rows: [string, string][] = [
      ["Plan", d.planName],
      ["Activo desde", dateEs(d.effectiveAt)],
    ];
    const blocks: Block[] = [];
    if (d.amount?.kind === "charged") rows.push(["Importe cobrado", money(d.amount.money)]);
    if (d.amount?.kind === "next_invoice")
      rows.push([d.amount.dueAt ? `Próximo cobro (${dateEs(d.amount.dueAt)})` : "Próximo cobro", money(d.amount.money)]);
    if (d.renewsAt && d.amount?.kind !== "next_invoice") rows.push(["Próxima renovación", dateEs(d.renewsAt)]);
    blocks.push({ t: "p", text: `Ya tienes todas las ventajas de ${d.planName}.` }, { t: "facts", rows });
    if (d.amount?.kind === "next_invoice")
      blocks.push({ t: "note", text: "El próximo cobro incluye la parte proporcional del cambio de plan, calculada por Stripe por los días que quedaban del periodo." });
    if (!d.amount)
      blocks.push({ t: "note", text: "La parte proporcional del cambio, calculada por Stripe por los días que quedaban del periodo, se reflejará en tu próxima factura." });
    blocks.push({ t: "button", label: "Mi cuenta", href: url("/cuenta") });
    return {
      subject: `Tu plan ${d.planName} ya está disponible`,
      preheader: "Tu cambio de plan se ha aplicado.",
      heading: `Tu plan ${d.planName} ya está disponible`,
      footer: "account",
      blocks,
    };
  },

  downgrade_scheduled: (d, url) => ({
    subject: "Hemos programado tu cambio de plan",
    preheader: `Seguirás con ${d.fromName} hasta el ${dateEs(d.effectiveAt)}.`,
    heading: "Hemos programado tu cambio de plan",
    footer: "account",
    blocks: [
      { t: "p", text: `Tu plan cambiará de ${d.fromName} a ${d.toName} el ${dateEs(d.effectiveAt)}, al final del periodo que ya has pagado.` },
      { t: "p", text: `Hasta entonces sigues con ${d.fromName} y todas sus ventajas.` },
      ...(d.keep
        ? [
            {
              t: "p",
              text: `Conservarás ${partnersN(d.keep)}. Ese día, las demás se eliminarán definitivamente, con sus conversaciones, recuerdos y archivos.`,
            } as Block,
          ]
        : []),
      { t: "facts", rows: [["Plan actual", d.fromName], ["Nuevo plan", d.toName], ["Fecha del cambio", dateEs(d.effectiveAt)]] },
      { t: "button", label: "Gestionar mi plan", href: url("/planes") },
      { t: "note", text: "Si cambias de opinión, puedes anular el cambio antes de esa fecha desde «Planes y créditos»." },
    ],
  }),

  downgrade_effective: (d, url) => ({
    subject: `Tu cambio al plan ${d.planName} se ha completado`,
    preheader: `Desde el ${dateEs(d.effectiveAt)} tu plan es ${d.planName}.`,
    heading: `Tu cambio al plan ${d.planName} se ha completado`,
    footer: "account",
    blocks: [
      { t: "p", text: `Desde el ${dateEs(d.effectiveAt)} tu plan es ${d.planName}.` },
      ...(d.renewsAt ? [{ t: "facts", rows: [["Plan", d.planName], ["Próxima renovación", dateEs(d.renewsAt)]] } as Block] : []),
      ...(d.features.length ? [{ t: "p", text: "Incluye:" } as Block, { t: "list", items: d.features } as Block] : []),
      { t: "button", label: "Mi cuenta", href: url("/cuenta") },
    ],
  }),

  downgrade_canceled: (d, url) => ({
    subject: "Hemos cancelado tu cambio de plan",
    preheader: `Mantienes tu plan ${d.planName}.`,
    heading: "Hemos cancelado tu cambio de plan",
    footer: "account",
    blocks: [
      { t: "p", text: `Mantienes tu plan ${d.planName} y no cambia nada más.` },
      ...(d.renewsAt ? [{ t: "facts", rows: [["Plan", d.planName], ["Próxima renovación", dateEs(d.renewsAt)]] } as Block] : []),
      { t: "button", label: "Mi cuenta", href: url("/cuenta") },
    ],
  }),

  subscription_canceled: (d, url) => ({
    subject: "Hemos confirmado la cancelación de tu suscripción",
    preheader: `Tu plan ${d.planName} sigue activo hasta el ${dateEs(d.endsAt)}.`,
    heading: "Hemos confirmado tu cancelación",
    footer: "account",
    blocks: [
      { t: "p", text: `Tu suscripción no se renovará. Tu plan ${d.planName} sigue activo hasta el ${dateEs(d.endsAt)} y hasta entonces puedes usar todas sus ventajas.` },
      { t: "p", text: "No se te cobrará nada más por esta suscripción." },
      { t: "p", text: "Después conservarás tus parejas y vuestras conversaciones, y podrás seguir con créditos o volver a suscribirte cuando quieras." },
      { t: "button", label: "Gestionar mi plan", href: url("/planes") },
      { t: "note", text: "Si cambias de opinión antes de esa fecha, puedes reactivar tu suscripción desde «Planes y créditos»." },
    ],
  }),

  subscription_reactivated: (d, url) => ({
    subject: "Tu suscripción de Kascai continúa activa",
    preheader: `Tu plan ${d.planName} seguirá renovándose con normalidad.`,
    heading: "Tu suscripción continúa activa",
    footer: "account",
    blocks: [
      { t: "p", text: `Has anulado la cancelación: tu plan ${d.planName} sigue activo y se renovará con normalidad.` },
      ...(d.renewsAt ? [{ t: "facts", rows: [["Plan", d.planName], ["Próxima renovación", dateEs(d.renewsAt)]] } as Block] : []),
      { t: "button", label: "Mi cuenta", href: url("/cuenta") },
    ],
  }),

  subscription_ended: (d, url) => ({
    subject: "Tu suscripción de Kascai ha finalizado",
    preheader: "Tu cuenta sigue activa y conservas tus parejas.",
    heading: "Tu suscripción ha finalizado",
    footer: "account",
    blocks: [
      { t: "p", text: `Tu plan ${d.planName} terminó el ${dateEs(d.endedAt)}. Tu cuenta sigue activa: conservas tus parejas y vuestras conversaciones.` },
      { t: "p", text: "Sin suscripción puedes seguir con créditos hablando con una pareja a la vez, que eliges tú en «Mis parejas»." },
      {
        t: "p",
        text:
          d.creditBalance !== null
            ? `Tus créditos comprados se mantienen y no caducan. Ahora tienes ${d.creditBalance === 1 ? "1 crédito" : `${d.creditBalance} créditos`}.`
            : "Tus créditos comprados se mantienen y no caducan.",
      },
      { t: "p", text: "Puedes volver a suscribirte cuando quieras." },
      { t: "button", label: "Ver planes", href: url("/planes") },
    ],
  }),

  payment_failed: (d, url) => ({
    subject: "No hemos podido procesar tu pago",
    preheader: "Revisa tu método de pago para mantener tu plan.",
    heading: "No hemos podido procesar tu pago",
    footer: "account",
    blocks: [
      {
        t: "p",
        text: d.amount
          ? `No hemos podido cobrar ${money(d.amount)} de tu plan ${d.planName}.`
          : `No hemos podido cobrar el último pago de tu plan ${d.planName}.`,
      },
      {
        t: "p",
        text: d.nextAttemptAt
          ? `Por ahora tu plan sigue activo. Volveremos a intentar el cobro el ${dateEs(d.nextAttemptAt)}.`
          : "Por ahora tu plan sigue activo mientras se reintenta el cobro.",
      },
      { t: "p", text: "Para no perder tu plan, revisa o actualiza tu método de pago." },
      { t: "button", label: "Actualizar método de pago", href: url("/planes") },
      { t: "note", text: "Si ya lo has actualizado, no tienes que hacer nada más." },
    ],
  }),

  credits_purchased: (d, url) => ({
    subject: "Tu compra de créditos está confirmada",
    preheader: `Ya tienes ${d.credits} créditos más en tu cuenta.`,
    heading: "Tu compra de créditos está confirmada",
    footer: "account",
    blocks: [
      { t: "p", text: "Gracias por tu compra. Los créditos ya están en tu cuenta y no caducan." },
      {
        t: "facts",
        rows: [
          ["Paquete", `${d.credits} créditos`],
          ["Importe", money(d.amount)],
          ...(d.balance !== null ? ([["Saldo disponible", `${d.balance} ${d.balance === 1 ? "crédito" : "créditos"}`]] as [string, string][]) : []),
        ],
      },
      { t: "button", label: "Mi cuenta", href: url("/cuenta") },
    ],
  }),

  account_deleted: () => ({
    subject: "Confirmación de eliminación de tu cuenta de Kascai",
    preheader: "Hemos eliminado tu cuenta como solicitaste.",
    heading: "Hemos eliminado tu cuenta",
    footer: "deleted",
    blocks: [
      { t: "p", text: "Te confirmamos que hemos eliminado tu cuenta de Kascai y los datos asociados a ella, como solicitaste." },
      { t: "p", text: "Si tenías una suscripción, se ha cancelado y no se te cobrará nada más." },
      {
        t: "note",
        text: "Solo se conserva, sin datos que te identifiquen en Kascai, el registro contable de los pagos que exige la normativa. Este es el último correo que te enviaremos.",
      },
    ],
  }),
};

export function emailContent<K extends EmailKind>(kind: K, data: EmailData[K], baseUrl: string): EmailContent {
  return (T[kind] as Builder<K>)(data, (p) => `${baseUrl}${p}`);
}

export function renderEmail<K extends EmailKind>(kind: K, data: EmailData[K], ctx: LayoutCtx): RenderedEmail {
  const c = emailContent(kind, data, ctx.baseUrl);
  return { subject: c.subject, html: renderHtml(c, ctx), text: renderText(c, ctx) };
}
