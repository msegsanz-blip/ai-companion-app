import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { allowedRecipient, emailConfig } from "../../src/lib/email/config.ts";
import { EMAIL_KINDS, type EmailData, type EmailKind } from "../../src/lib/email/kinds.ts";
import { LOGO_HEIGHT, LOGO_PATH, LOGO_WIDTH, esc } from "../../src/lib/email/layout.ts";
import { dateEs, renderEmail } from "../../src/lib/email/templates.ts";
import { subscriptionEmails, type SubRow } from "../../src/lib/email/transitions.ts";
import { backoffSeconds, MAX_ATTEMPTS, processBatch, processRow, type DispatchDeps, type OutboxRow } from "../../src/lib/email/outbox.ts";
import { sendWithResend, type SendInput } from "../../src/lib/email/resend.ts";
import { svixSign, verifySvix } from "../../src/lib/email/svix.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const CTX = { baseUrl: "https://kascai.com", assetBaseUrl: "https://kascai.com", replyTo: "info@lofyou.com" };
const EUR = (cents: number) => ({ cents, currency: "eur" });
const FEATURES = ["Hasta 2 parejas activas", "20 horas de conversación al mes"];

/** Un ejemplo de datos por tipo (lo que resolvería el servidor desde Stripe y Supabase). */
export const SAMPLES: { [K in EmailKind]: EmailData[K] } = {
  welcome: {},
  trial_ended: { trialSeconds: 1800, plans: [{ name: "Basic", price: EUR(999) }, { name: "Premium", price: EUR(1999) }] },
  plan_activated: { planName: "Basic", price: EUR(999), interval: "month", renewsAt: "2027-02-15T10:00:00Z", features: FEATURES },
  plan_upgraded: { planName: "Premium", effectiveAt: "2027-01-20T10:00:00Z", renewsAt: "2027-02-15T10:00:00Z", amount: { kind: "next_invoice", money: EUR(2333), dueAt: "2027-02-15T10:00:00Z" } },
  downgrade_scheduled: { fromName: "Premium", toName: "Basic", effectiveAt: "2027-02-15T10:00:00Z", keep: 2 },
  downgrade_effective: { planName: "Basic", effectiveAt: "2027-02-15T10:00:00Z", renewsAt: "2027-03-15T10:00:00Z", features: FEATURES },
  downgrade_canceled: { planName: "Premium", renewsAt: "2027-02-15T10:00:00Z" },
  subscription_canceled: { planName: "Basic", endsAt: "2027-02-15T10:00:00Z" },
  subscription_reactivated: { planName: "Basic", renewsAt: "2027-02-15T10:00:00Z" },
  subscription_ended: { planName: "Basic", endedAt: "2027-02-15T10:00:00Z", creditBalance: 42 },
  payment_failed: { planName: "Premium", amount: EUR(1999), nextAttemptAt: "2027-02-18T10:00:00Z" },
  credits_purchased: { credits: 110, amount: EUR(2000), balance: 135 },
  account_deleted: {},
};

const SUBJECTS: Record<EmailKind, string> = {
  welcome: "Bienvenido a lofyou",
  trial_ended: "Tu prueba gratuita de lofyou ha finalizado",
  plan_activated: "Tu plan Basic de lofyou ya está activo",
  plan_upgraded: "Tu plan Premium ya está disponible",
  downgrade_scheduled: "Hemos programado tu cambio de plan",
  downgrade_effective: "Tu cambio al plan Basic se ha completado",
  downgrade_canceled: "Hemos cancelado tu cambio de plan",
  subscription_canceled: "Hemos confirmado la cancelación de tu suscripción",
  subscription_reactivated: "Tu suscripción de lofyou continúa activa",
  subscription_ended: "Tu suscripción de lofyou ha finalizado",
  payment_failed: "No hemos podido procesar tu pago",
  credits_purchased: "Tu compra de créditos está confirmada",
  account_deleted: "Confirmación de eliminación de tu cuenta de lofyou",
};

/** Intl separa importe y símbolo con espacio duro (U+00A0); se normaliza para comparar textos. */
const render = <K extends EmailKind>(k: K, d: EmailData[K] = SAMPLES[k]) => {
  const r = renderEmail(k, d, CTX);
  return { ...r, text: r.text.replace(/\u00a0/g, " ") };
};
const links = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));

/* ------------------------------------------------------------------------------------------ Plantillas */

test("plantillas: los 13 tipos con el asunto exacto pedido", () => {
  assert.equal(EMAIL_KINDS.length, 13);
  for (const k of EMAIL_KINDS) assert.equal(render(k).subject, SUBJECTS[k], k);
  assert.equal(render("plan_activated", { ...SAMPLES.plan_activated, planName: "Premium" }).subject, "Tu plan Premium de lofyou ya está activo");
});

test("plantillas: HTML completo (logotipo oficial centrado, colores, modo claro, preheader) y texto plano equivalente", () => {
  for (const k of EMAIL_KINDS) {
    const r = render(k);
    assert.match(r.html, /^<!DOCTYPE html>/);
    assert.ok(r.html.includes(`src="https://kascai.com${LOGO_PATH}" width="${LOGO_WIDTH}" height="${LOGO_HEIGHT}" alt="lofyou"`), `${k}: logotipo`);
    assert.ok(r.html.includes('<td align="center" style="padding:8px 0 24px 0;">'), `${k}: logotipo centrado`);
    assert.ok(r.html.includes('name="color-scheme" content="light"'));
    assert.ok(r.html.includes("max-width:600px") && r.html.includes("<!--[if mso]>"), `${k}: ancho máximo y Outlook`);
    assert.ok(r.html.includes("#ad3a55") && r.html.includes("#fbf6ee"), `${k}: colores de marca`);
    assert.equal((r.html.match(/<img /g) ?? []).length, 1, `${k}: sin imágenes decorativas`);
    assert.ok(r.text.startsWith("lofyou\n") && r.text.includes("Privacidad: https://kascai.com/legal/privacidad") && r.text.includes("Contratación: https://kascai.com/legal/contratacion") && r.text.includes("Aviso legal: https://kascai.com/legal/aviso-legal") && r.text.includes("GAMINGDO, S.L."), `${k}: texto plano`);
    assert.doesNotMatch(r.html + r.text, /undefined|NaN|null|\[object/, `${k}: sin valores vacíos`);
    assert.doesNotMatch(r.text, /<[a-z]/i, `${k}: texto sin HTML`);
  }
});

test("plantillas: enlaces solo al dominio configurado y a las páginas correctas", () => {
  const expect: Partial<Record<EmailKind, string>> = {
    welcome: "/crear", trial_ended: "/planes", plan_activated: "/cuenta", plan_upgraded: "/cuenta", downgrade_scheduled: "/planes",
    downgrade_effective: "/cuenta", downgrade_canceled: "/cuenta", subscription_canceled: "/planes", subscription_reactivated: "/cuenta",
    subscription_ended: "/planes", payment_failed: "/planes", credits_purchased: "/cuenta",
  };
  for (const k of EMAIL_KINDS) {
    const r = render(k);
    for (const l of links(r.html)) assert.ok(l.startsWith("https://kascai.com"), `${k}: ${l}`);
    if (expect[k]) assert.ok(links(r.html).includes(`https://kascai.com${expect[k]}`) && r.text.includes(`https://kascai.com${expect[k]}`), `${k}: botón`);
  }
  assert.ok(render("welcome").html.includes(">Crear mi pareja</a>"));
  assert.ok(render("trial_ended").html.includes(">Ver planes</a>"));
  assert.ok(render("plan_activated").html.includes(">Mi cuenta</a>"));
  assert.ok(render("payment_failed").html.includes(">Actualizar método de pago</a>"));
  assert.equal(links(render("account_deleted").html).filter((l) => !l.includes("/legal/") && l !== "https://kascai.com").length, 0, "eliminación sin botones");
});

test("plantillas: datos reales en el texto (precios, fechas en hora de España, créditos, prorrateo)", () => {
  assert.equal(dateEs("2027-02-15T10:00:00Z"), "15 de febrero de 2027");
  assert.equal(dateEs("2027-01-31T23:30:00Z"), "1 de febrero de 2027", "zona Europe/Madrid");
  const act = render("plan_activated").text;
  assert.ok(act.includes("Precio: 9,99 € al mes") && act.includes("Próxima renovación: 15 de febrero de 2027") && act.includes("- Hasta 2 parejas activas"));
  assert.ok(render("trial_ended").text.includes("(30 minutos)") && render("trial_ended").text.includes("Premium: 19,99 € al mes"));
  const up = render("plan_upgraded").text;
  assert.ok(up.includes("Próximo cobro (15 de febrero de 2027): 23,33 €") && up.includes("parte proporcional"));
  const upNone = render("plan_upgraded", { ...SAMPLES.plan_upgraded, amount: null }).text;
  assert.ok(upNone.includes("Próxima renovación: 15 de febrero de 2027") && !upNone.includes("€"), "sin importe inventado si Stripe no lo da");
  const cr = render("credits_purchased").text;
  assert.ok(cr.includes("Paquete: 110 créditos") && cr.includes("Importe: 20 €") && cr.includes("Saldo disponible: 135 créditos"));
  assert.ok(!render("credits_purchased", { ...SAMPLES.credits_purchased, balance: null }).text.includes("Saldo"), "sin saldo si no es fiable");
  const pf = render("payment_failed").text;
  assert.ok(pf.includes("No hemos podido cobrar 19,99 € de tu plan Premium") && pf.includes("sigue activo") && pf.includes("18 de febrero de 2027"));
});

test("plantillas: cancelación y fin nunca dicen que se pierde lo pagado ni que se borran parejas", () => {
  const c = render("subscription_canceled").text;
  assert.ok(c.includes("sigue activo hasta el 15 de febrero de 2027"));
  assert.doesNotMatch(c, /ha finalizado|ha terminado|se elimin|borra/i);
  const e = render("subscription_ended").text;
  assert.ok(e.includes("conservas tus parejas y vuestras conversaciones") && e.includes("no caducan") && e.includes("42 créditos") && e.includes("volver a suscribirte"));
  assert.doesNotMatch(e, /se elimin|borra|perder/i);
  const d = render("downgrade_scheduled").text;
  assert.ok(d.includes("Conservarás las 2 parejas que elegiste") && d.includes("Hasta entonces sigues con Premium"));
  assert.ok(!render("downgrade_scheduled", { ...SAMPLES.downgrade_scheduled, keep: null }).text.includes("eliminarán"), "si caben todas, no se habla de eliminar");
});

test("privacidad: escapado de HTML y sin datos íntimos; los datos de plantilla no llevan nombres de parejas", () => {
  assert.equal(esc(`<b>"x"&'y'</b>`), "&lt;b&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/b&gt;");
  const r = render("plan_activated", { ...SAMPLES.plan_activated, planName: "<script>alert(1)</script>" });
  assert.ok(!r.html.includes("<script>") && r.html.includes("&lt;script&gt;"));
  // Las claves de los datos por tipo no admiten nombres, mensajes ni imágenes (lista cerrada).
  const keys = new Set(Object.values(SAMPLES).flatMap((d) => Object.keys(d)));
  const allowed = ["trialSeconds", "plans", "planName", "price", "interval", "renewsAt", "features", "effectiveAt", "amount", "fromName", "toName", "keep", "endsAt", "endedAt", "creditBalance", "nextAttemptAt", "credits", "balance"];
  for (const k of keys) assert.ok(allowed.includes(k), `dato no previsto: ${k}`);
  for (const k of EMAIL_KINDS) {
    const r = render(k);
    assert.doesNotMatch(r.subject + r.text, /sex|desnud|íntim|foto de|mensaje de tu pareja/i, k);
  }
});

test("pie: aviso de cuenta (sin publicidad) y variante de cuenta eliminada", () => {
  assert.ok(render("welcome").text.includes("no publicidad") && render("welcome").text.includes("info@lofyou.com"));
  const d = render("account_deleted").text;
  assert.ok(d.includes("último correo") && !d.includes("tienes una cuenta en lofyou"));
});

test("logotipo de correo: PNG 744×247 (3× de 248×82) generado del logotipo oficial, no el isotipo", () => {
  const png = readFileSync(new URL("../../public/email/kascai-logo.png", import.meta.url));
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.equal(png.readUInt32BE(16), 744);
  assert.equal(png.readUInt32BE(20), 247);
  assert.ok(Math.abs(744 / 247 - LOGO_WIDTH / LOGO_HEIGHT) < 0.02, "proporción respetada");
  assert.ok(png.length < 150_000, "tamaño razonable para correo");
  const script = readFileSync(new URL("../../scripts/generate-email-logo.mjs", import.meta.url), "utf8");
  assert.ok(script.includes("lofyou-logo.webp") && !script.includes("isotipo"));
});

/* ------------------------------------------------------------------------------------------- Configuración */

test("configuración: desactivado por defecto, remitente y respuesta, URLs HTTPS y lista de pruebas", () => {
  const off = emailConfig({});
  assert.equal(off.enabled, false);
  assert.equal(off.from, "lofyou <no-reply@lofyou.com>");
  assert.equal(off.replyTo, "info@lofyou.com");
  assert.equal(off.apiKey, null);
  const on = emailConfig({ EMAIL_NOTIFICATIONS: "on", APP_BASE_URL: "https://kascai.com/x", EMAIL_ALLOWLIST: "a@x.com, @test.dev" });
  assert.equal(on.enabled, true);
  assert.equal(on.baseUrl, "https://kascai.com");
  assert.equal(on.assetBaseUrl, "https://kascai.com");
  assert.equal(emailConfig({ APP_BASE_URL: "http://kascai.com" }).baseUrl, null, "sin HTTPS no hay enlaces");
  assert.equal(emailConfig({ APP_BASE_URL: "http://localhost:3100" }).baseUrl, "http://localhost:3100");
  assert.ok(allowedRecipient(on, "A@x.com") && allowedRecipient(on, "q@test.dev") && !allowedRecipient(on, "q@other.dev"));
  assert.ok(allowedRecipient(off, "cualquiera@x.com"));
  // Base del logotipo: admite ruta (bucket público), rechaza HTTP, parámetros y credenciales.
  const B = "https://ref.supabase.co/storage/v1/object/public/email-assets";
  assert.equal(emailConfig({ EMAIL_ASSET_BASE_URL: B + "/" }).assetBaseUrl, B);
  assert.equal(emailConfig({ EMAIL_ASSET_BASE_URL: "https://cdn.kascai.com" }).assetBaseUrl, "https://cdn.kascai.com");
  for (const bad of ["http://cdn.kascai.com/x", B + "?token=1", B + "#a", "https://u:p@cdn.kascai.com", "javascript:alert(1)"])
    assert.equal(emailConfig({ EMAIL_ASSET_BASE_URL: bad }).assetBaseUrl, null, bad);
  // Preview sin lista (o con una lista vacía): no se envía a nadie.
  assert.ok(!allowedRecipient(emailConfig({ VERCEL_ENV: "preview" }), "cualquiera@x.com"));
  assert.ok(!allowedRecipient(emailConfig({ VERCEL_ENV: "preview", EMAIL_ALLOWLIST: " , " }), "cualquiera@x.com"));
  assert.ok(allowedRecipient(emailConfig({ VERCEL_ENV: "preview", EMAIL_ALLOWLIST: "a@x.com" }), "a@x.com"));
  assert.ok(allowedRecipient(emailConfig({ VERCEL_ENV: "production" }), "cualquiera@x.com"));
});

test("configuración: fecha de activación de la bienvenida (ISO con zona) e intervalo de barrido", () => {
  assert.equal(emailConfig({}).welcomeSince, null, "sin fecha: ninguna bienvenida");
  assert.equal(emailConfig({ EMAIL_WELCOME_SINCE: "2027-01-15T10:00:00Z" }).welcomeSince?.toISOString(), "2027-01-15T10:00:00.000Z");
  assert.equal(emailConfig({ EMAIL_WELCOME_SINCE: "2027-01-15T11:00:00+01:00" }).welcomeSince?.toISOString(), "2027-01-15T10:00:00.000Z");
  assert.equal(emailConfig({ EMAIL_WELCOME_SINCE: "2027-01-15" }).welcomeSince, null, "sin hora ni zona: ambigua, se rechaza");
  assert.equal(emailConfig({ EMAIL_WELCOME_SINCE: "mañana" }).welcomeSince, null);
  assert.equal(emailConfig({}).sweepMs, 60_000);
  assert.equal(emailConfig({ EMAIL_SWEEP_MS: "0" }).sweepMs, 0);
  assert.equal(emailConfig({ EMAIL_SWEEP_MS: "-5" }).sweepMs, 60_000);
});

test("bienvenida: confirma el alta, botón «Crear mi pareja» y aviso por si no la creó la persona", () => {
  const r = render("welcome");
  assert.ok(r.text.includes("Tu cuenta de lofyou se ha creado correctamente"));
  assert.ok(r.html.includes(">Crear mi pareja</a>") && r.text.includes("Crear mi pareja: https://kascai.com/crear"));
  assert.ok(r.text.includes("Si no has creado tú esta cuenta, escríbenos a info@lofyou.com."));
});

/* ---------------------------------------------------------------------------------------------- Transiciones */

const row = (o: Partial<SubRow> = {}): SubRow => ({
  plan_id: "basic", status: "active", cancel_at_period_end: false,
  current_period_start: "2027-01-15T10:00:00.000Z", current_period_end: "2027-02-15T10:00:00.000Z", provider_ref: "sub_1", updated_at: "2027-01-15T10:00:01Z", ...o,
});
const price = (p: string) => ({ basic: 999, premium: 1999 })[p] ?? null;
const kinds = (prev: SubRow | null, next: SubRow) => subscriptionEmails(prev, next, "sub_1", price).map((e) => e.kind);

test("transiciones: alta, mejora, bajada efectiva, cancelación, reactivación, fin e impago", () => {
  assert.deepEqual(kinds(null, row()), ["plan_activated"]);
  assert.deepEqual(kinds(row({ status: "canceled" }), row()), ["plan_activated"], "volver a suscribirse");
  assert.deepEqual(kinds(row({ provider_ref: "sub_0", status: "expired" }), row()), ["plan_activated"]);
  assert.deepEqual(kinds(row(), row({ plan_id: "premium" })), ["plan_upgraded"]);
  assert.deepEqual(kinds(row({ plan_id: "premium" }), row({ current_period_start: "2027-02-15T10:00:00.000Z" })), ["downgrade_effective"]);
  assert.deepEqual(kinds(row(), row({ cancel_at_period_end: true })), ["subscription_canceled"]);
  assert.deepEqual(kinds(row({ cancel_at_period_end: true }), row()), ["subscription_reactivated"]);
  assert.deepEqual(kinds(row({ cancel_at_period_end: true }), row({ status: "canceled", cancel_at_period_end: true })), ["subscription_ended"]);
  assert.deepEqual(kinds(row({ status: "past_due" }), row({ status: "expired" })), ["subscription_ended"]);
  assert.deepEqual(kinds(row(), row({ status: "past_due" })), ["payment_failed"]);
});

test("transiciones: sin cambio relevante no hay correo (renovación, reintento, mismo estado, otra suscripción)", () => {
  assert.deepEqual(kinds(row(), row()), [], "webhook repetido");
  assert.deepEqual(kinds(row(), row({ current_period_start: "2027-02-15T10:00:00.000Z", current_period_end: "2027-03-15T10:00:00.000Z" })), [], "renovación: el recibo es de Stripe");
  assert.deepEqual(kinds(row({ status: "past_due" }), row({ status: "past_due" })), [], "impago repetido");
  assert.deepEqual(kinds(row({ status: "past_due" }), row()), [], "pago recuperado");
  assert.deepEqual(kinds(null, row({ status: "past_due" })), []);
  assert.deepEqual(kinds(row({ status: "canceled" }), row({ status: "canceled" })), []);
  assert.deepEqual(kinds(row({ provider_ref: "sub_0" }), row({ status: "canceled" })), [], "otra suscripción terminada");
});

test("transiciones: claves deterministas (webhook y sincronización coinciden) y distintas por episodio", () => {
  const a = subscriptionEmails(row(), row({ cancel_at_period_end: true }), "sub_1", price);
  const b = subscriptionEmails(row(), row({ cancel_at_period_end: true }), "sub_1", price);
  assert.deepEqual(a, b);
  const later = subscriptionEmails(row({ updated_at: "2027-01-20T00:00:00Z" }), row({ cancel_at_period_end: true }), "sub_1", price);
  assert.notEqual(a[0].key, later[0].key, "cancelar, reactivar y volver a cancelar avisa de nuevo");
  assert.equal(subscriptionEmails(null, row(), "sub_1", price)[0].key, "plan_activated:sub_1");
  for (const e of [...a, ...subscriptionEmails(row(), row({ status: "past_due" }), "sub_1", price)]) assert.ok(e.key.length <= 200);
});

/* ------------------------------------------------------------------------------------------- Cola / despacho */

type Rec = { id: string; status: string; args: any };
function harness(over: Partial<DispatchDeps> = {}, rows: OutboxRow[] = []) {
  const done: Rec[] = [];
  const sent: SendInput[] = [];
  const logs: any[] = [];
  const deps: DispatchDeps = {
    cfg: emailConfig({ EMAIL_NOTIFICATIONS: "on", RESEND_API_KEY: "re_test", APP_BASE_URL: "https://kascai.com" }),
    store: {
      claim: async () => rows.splice(0),
      complete: async (id, status, args) => {
        done.push({ id, status, args });
        return "updated";
      },
    },
    resolve: async (r) => ({ data: SAMPLES[r.kind] as any }),
    recipientOf: async () => "persona@example.com",
    send: async (i) => {
      sent.push(i);
      return { outcome: "accepted", id: `msg_${sent.length}` };
    },
    log: (e) => logs.push(e),
    now: () => new Date("2027-01-01T00:00:00Z"),
    ...over,
  };
  return { deps, done, sent, logs };
}
const outRow = (o: Partial<OutboxRow> = {}): OutboxRow => ({ id: "e1", kind: "plan_activated", user_id: "u1", dedupe_key: "plan_activated:sub_1", payload: { seed: { plan: "basic" } }, recipient: null, attempts: 1, ...o });

test("despacho: envía con Idempotency-Key = clave, remitente no-reply@, respuesta info@ y guarda la instantánea", async () => {
  const h = harness();
  assert.equal(await processRow(h.deps, outRow()), "accepted");
  assert.equal(h.sent[0].idempotencyKey, "plan_activated:sub_1");
  assert.equal(h.sent[0].from, "lofyou <no-reply@lofyou.com>");
  assert.equal(h.sent[0].replyTo, "info@lofyou.com");
  assert.equal(h.sent[0].subject, "Tu plan Basic de lofyou ya está activo");
  assert.equal(h.done[0].status, "accepted");
  assert.equal(h.done[0].args.messageId, "msg_1");
  assert.deepEqual(h.done[0].args.payload.data, SAMPLES.plan_activated);
  assert.ok(!JSON.stringify(h.logs).includes("persona@example.com"), "los logs no llevan la dirección");
});

test("despacho: un reintento usa la instantánea guardada, no vuelve a resolver datos", async () => {
  let resolved = 0;
  const h = harness({ resolve: async () => (resolved++, { data: SAMPLES.plan_activated }) });
  await processRow(h.deps, outRow({ attempts: 2, payload: { seed: {}, data: { ...SAMPLES.plan_activated, planName: "Premium" } } }));
  assert.equal(resolved, 0);
  assert.equal(h.sent[0].subject, "Tu plan Premium de lofyou ya está activo");
});

test("despacho: errores transitorios reintentan con espera creciente; al máximo, failed sin bucle", async () => {
  const h = harness({ send: async () => ({ outcome: "transient", error: "503", retryAfterSeconds: null }) });
  await processRow(h.deps, outRow({ attempts: 1 }));
  assert.equal(h.done[0].status, "retry");
  assert.equal(h.done[0].args.retryAt, "2027-01-01T00:00:15.000Z");
  assert.ok(h.done[0].args.payload.data, "la instantánea se guarda también al reintentar");
  await processRow(h.deps, outRow({ attempts: 3 }));
  assert.equal(h.done[1].args.retryAt, "2027-01-01T00:05:00.000Z");
  await processRow(h.deps, outRow({ attempts: MAX_ATTEMPTS }));
  assert.equal(h.done[2].status, "failed");
  assert.match(h.done[2].args.error, /^max_attempts:503/);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 9].map((a) => backoffSeconds(a)), [15, 45, 300, 900, 3600, 21600, 21600]);
  assert.equal(backoffSeconds(1, 120), 120, "respeta Retry-After");
  const loop = harness();
  await processRow(loop.deps, outRow({ attempts: MAX_ATTEMPTS + 3 }));
  assert.equal(loop.done[0].status, "failed");
  assert.equal(loop.sent.length, 0);
});

test("seguimiento en la misma invocación: reintenta un error temporal a su hora sin otra petición; respeta el presupuesto", async () => {
  const { followUp } = await import("../../src/lib/email/outbox.ts");
  let t = 0;
  const waits: number[] = [];
  const clock = { now: () => t, sleep: async (ms: number) => { waits.push(ms); t += ms; } };
  // 1.º intento: 5xx → reintento en 15 s; 2.º: aceptado.
  const results = [{ claimed: 1, accepted: 0, retry: 1, failed: 0, skipped: 0, nextRetryAt: 15_000 }, { claimed: 1, accepted: 1, retry: 0, failed: 0, skipped: 0, nextRetryAt: null }];
  let i = 0;
  const r1 = await followUp(async () => results[i++], { budgetMs: 75_000, ...clock });
  assert.equal(r1.rounds, 2);
  assert.deepEqual(waits, [15_500]);
  // Dos errores seguidos (15 s y 45 s después): tres intentos dentro de 75 s.
  t = 0; waits.length = 0;
  const seq = [15_000, 15_500 + 45_000, null];
  let j = 0;
  const r2 = await followUp(async () => ({ claimed: 1, accepted: seq[j] == null ? 1 : 0, retry: seq[j] == null ? 0 : 1, failed: 0, skipped: 0, nextRetryAt: seq[j++] }), { budgetMs: 75_000, ...clock });
  assert.equal(r2.rounds, 3);
  // Reintento más allá del presupuesto (5 min): no se queda esperando; lo recoge el siguiente despacho.
  t = 0; waits.length = 0;
  const r3 = await followUp(async () => ({ claimed: 1, accepted: 0, retry: 1, failed: 0, skipped: 0, nextRetryAt: 300_000 }), { budgetMs: 75_000, ...clock });
  assert.equal(r3.rounds, 1);
  assert.equal(waits.length, 0);
  // Sin reintentos pendientes o desactivado: una sola pasada.
  assert.equal((await followUp(async () => ({ disabled: true as const }), { budgetMs: 75_000, ...clock })).rounds, 1);
  assert.equal((await followUp(async () => ({ claimed: 0, accepted: 0, retry: 0, failed: 0, skipped: 0, nextRetryAt: null }), { budgetMs: 75_000, ...clock })).rounds, 1);
});

test("lote: informa del reintento más próximo para el seguimiento", async () => {
  const rows = [outRow({ id: "a", attempts: 1 }), outRow({ id: "b", attempts: 3 })];
  const h = harness({ send: async () => ({ outcome: "transient", error: "503", retryAfterSeconds: null }) });
  const r = await processBatch({ ...h.deps, store: { ...h.deps.store, claim: async () => rows } }, 10);
  assert.equal(r.retry, 2);
  assert.equal(r.nextRetryAt, Date.parse("2027-01-01T00:00:15.000Z"));
});

test("despacho: errores permanentes, duplicado de Resend y fallos al resolver", async () => {
  const p = harness({ send: async () => ({ outcome: "permanent", error: "422:validation_error" }) });
  await processRow(p.deps, outRow());
  assert.equal(p.done[0].status, "failed");
  const d = harness({ send: async () => ({ outcome: "duplicate", error: "409:invalid_idempotent_request" }) });
  await processRow(d.deps, outRow());
  assert.equal(d.done[0].status, "accepted", "Resend ya lo tenía: no se repite");
  const r = harness({ resolve: async () => { throw new Error("stripe caído"); } });
  await processRow(r.deps, outRow());
  assert.equal(r.done[0].status, "retry");
  assert.equal(r.sent.length, 0);
});

test("despacho: se descarta sin enviar (skipped) cuando no corresponde", async () => {
  const cases: [Partial<DispatchDeps>, string][] = [
    [{ cfg: emailConfig({ EMAIL_NOTIFICATIONS: "on", APP_BASE_URL: "https://kascai.com" }) }, "no_api_key"],
    [{ cfg: emailConfig({ EMAIL_NOTIFICATIONS: "on", RESEND_API_KEY: "re_x" }) }, "no_base_url"],
    [{ resolve: async () => ({ skip: "has_plan" }) }, "has_plan"],
    [{ recipientOf: async () => null }, "no_recipient"],
    [{ cfg: emailConfig({ EMAIL_NOTIFICATIONS: "on", RESEND_API_KEY: "re_x", APP_BASE_URL: "https://kascai.com", EMAIL_ALLOWLIST: "@kascai.com" }) }, "not_allowlisted"],
  ];
  for (const [over, reason] of cases) {
    const h = harness(over);
    await processRow(h.deps, outRow());
    assert.equal(h.done[0].status, "skipped", reason);
    assert.equal(h.done[0].args.error, reason);
    assert.equal(h.sent.length, 0);
  }
});

test("despacho: un lote sigue aunque un registro falle; un fallo al reservar no lanza", async () => {
  let n = 0;
  const h = harness({ send: async () => (++n === 1 ? Promise.reject(new Error("boom")) : { outcome: "accepted", id: "m" }) }, [outRow({ id: "a" }), outRow({ id: "b" })]);
  const r = await processBatch(h.deps);
  assert.equal(r.claimed, 2);
  assert.equal(r.accepted, 1);
  const bad = harness({ store: { claim: async () => { throw new Error("db"); }, complete: async () => "updated" } });
  assert.deepEqual(await processBatch(bad.deps), { claimed: 0, accepted: 0, retry: 0, failed: 0, skipped: 0, nextRetryAt: null });
});

test("despacho: el destinatario de la eliminación es el guardado (la cuenta ya no existe)", async () => {
  const h = harness({ recipientOf: async (r) => r.recipient });
  await processRow(h.deps, outRow({ kind: "account_deleted", user_id: null, recipient: "ex@example.com", dedupe_key: "account_deleted:d1" }));
  assert.equal(h.sent[0].to, "ex@example.com");
  assert.equal(h.sent[0].subject, "Confirmación de eliminación de tu cuenta de lofyou");
});

/* ------------------------------------------------------------------------------------------------- Resend */

const fakeFetch = (status: number, body: unknown, headers: Record<string, string> = {}) => {
  const calls: any[] = [];
  const f = (async (url: string, init: any) => {
    calls.push({ url, init });
    return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers });
  }) as unknown as typeof fetch;
  return { f, calls };
};
const INPUT: SendInput = { from: "lofyou <no-reply@lofyou.com>", to: "p@example.com", replyTo: "info@lofyou.com", subject: "s", html: "<p>h</p>", text: "t", idempotencyKey: "k1" };

test("Resend: petición correcta (clave, idempotencia, reply_to, html y texto) y clasificación de respuestas", async () => {
  const ok = fakeFetch(200, { id: "re_msg_1" });
  assert.deepEqual(await sendWithResend({ apiKey: "re_secret", apiBase: "http://fake" }, INPUT, ok.f), { outcome: "accepted", id: "re_msg_1" });
  const { url, init } = ok.calls[0];
  assert.equal(url, "http://fake/emails");
  assert.equal(init.headers.Authorization, "Bearer re_secret");
  assert.equal(init.headers["Idempotency-Key"], "k1");
  const body = JSON.parse(init.body);
  assert.deepEqual(body.to, ["p@example.com"]);
  assert.equal(body.reply_to, "info@lofyou.com");
  assert.ok(body.html && body.text);
  const k = { apiKey: "x", apiBase: "http://fake" };
  assert.equal((await sendWithResend(k, INPUT, fakeFetch(429, { name: "rate_limit_exceeded" }, { "retry-after": "30" }).f)).outcome, "transient");
  assert.equal(((await sendWithResend(k, INPUT, fakeFetch(429, {}, { "retry-after": "30" }).f)) as any).retryAfterSeconds, 30);
  assert.equal((await sendWithResend(k, INPUT, fakeFetch(500, {}).f)).outcome, "transient");
  assert.equal((await sendWithResend(k, INPUT, fakeFetch(422, { name: "validation_error" }).f)).outcome, "permanent");
  assert.equal((await sendWithResend(k, INPUT, fakeFetch(403, { name: "invalid_from_address" }).f)).outcome, "permanent");
  assert.equal((await sendWithResend(k, INPUT, fakeFetch(409, { name: "invalid_idempotent_request" }).f)).outcome, "duplicate");
  assert.equal((await sendWithResend(k, INPUT, fakeFetch(409, { name: "concurrent_idempotent_requests" }).f)).outcome, "transient");
  const net = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
  assert.equal((await sendWithResend(k, INPUT, net)).outcome, "transient");
  const err = await sendWithResend({ apiKey: "re_secret_value", apiBase: "http://fake" }, INPUT, fakeFetch(401, { name: "invalid_api_key", message: "re_secret_value" }).f);
  assert.ok(!JSON.stringify(err).includes("re_secret_value"), "el error no incluye la clave");
});

/* --------------------------------------------------------------------------------------------- Firma Svix */

test("webhook de Resend: firma Svix válida, manipulada, caducada o ausente", () => {
  const secret = `whsec_${Buffer.from("clave-de-prueba-local").toString("base64")}`;
  const now = 1_800_000_000;
  const body = JSON.stringify({ type: "email.delivered", data: { email_id: "re_1" } });
  const sig = `v1,${svixSign(secret, "msg_1", String(now), body)}`;
  const h = { id: "msg_1", timestamp: String(now), signature: sig };
  assert.equal(verifySvix(secret, h, body, now), true);
  assert.equal(verifySvix(secret, { ...h, signature: `v1,otra v1,${svixSign(secret, "msg_1", String(now), body)}` }, body, now), true, "varias firmas");
  assert.equal(verifySvix(secret, h, body.replace("delivered", "bounced"), now), false, "cuerpo manipulado");
  assert.equal(verifySvix(secret, h, body, now + 301), false, "caducada");
  assert.equal(verifySvix(secret, { ...h, signature: null }, body, now), false);
  assert.equal(verifySvix(`whsec_${Buffer.from("otra").toString("base64")}`, h, body, now), false, "otro secreto");
  assert.equal(verifySvix(secret, { ...h, timestamp: "abc" }, body, now), false);
});

test("bienvenida: cuentas verificadas desde la activación, sin límite de 24 h; nunca a cuentas anteriores ni sin verificar", async () => {
  const { welcomeEligible } = await import("../../src/lib/email/transitions.ts");
  const since = new Date("2027-01-10T00:00:00Z");
  assert.equal(welcomeEligible({ email_confirmed_at: "2027-01-10T11:59:00Z" }, since), true, "OTP: verificada tras la activación");
  assert.equal(welcomeEligible({ email_confirmed_at: "2027-01-10T00:00:00Z" }, since), true, "en el instante de la activación");
  assert.equal(welcomeEligible({ email_confirmed_at: null, confirmed_at: "2027-01-12T08:00:00Z" }, since), true, "marca alternativa de confirmación");
  // Sin ventana de 24 h: una cuenta verificada hace semanas (después de activar) sigue pudiendo recibirla si aún no la tiene;
  // la unicidad la da la clave welcome:<usuario> de la cola.
  assert.equal(welcomeEligible({ email_confirmed_at: "2027-01-11T00:00:00Z" }, since), true);
  assert.equal(welcomeEligible({ email_confirmed_at: "2027-01-09T23:59:59Z" }, since), false, "cuenta registrada antes de activar los correos");
  assert.equal(welcomeEligible({ email_confirmed_at: "2026-06-01T00:00:00Z" }, since), false);
  assert.equal(welcomeEligible({ email_confirmed_at: null }, since), false, "pedir un código no verifica la cuenta");
  assert.equal(welcomeEligible({}, since), false);
  assert.equal(welcomeEligible({ email_confirmed_at: "no es fecha" }, since), false);
  assert.equal(welcomeEligible({ email_confirmed_at: "2027-02-01T00:00:00Z" }, null), false, "sin fecha de activación no se envía ninguna");
});

test("despacho: la vigencia se comprueba en cada intento, también con instantánea (p. ej. ya se suscribió)", async () => {
  let plan = false;
  const h = harness({ guard: async () => (plan ? "has_plan" : null), send: async () => ({ outcome: "transient", error: "500", retryAfterSeconds: null }) });
  await processRow(h.deps, outRow({ kind: "trial_ended" }));
  assert.equal(h.done[0].status, "retry");
  plan = true;
  await processRow(h.deps, outRow({ kind: "trial_ended", attempts: 2, payload: h.done[0].args.payload }));
  assert.equal(h.done[1].status, "skipped");
  assert.equal(h.done[1].args.error, "has_plan");
  const g = harness({ guard: async () => { throw new Error("db"); } });
  await processRow(g.deps, outRow());
  assert.equal(g.done[0].status, "retry");
  assert.equal(g.sent.length, 0);
});

test("aviso de suscripción obsoleto: se descarta solo si el estado actual de la MISMA suscripción lo contradice", async () => {
  const { staleSubscriptionEmail } = await import("../../src/lib/email/transitions.ts");
  const cur = (o: Partial<{ plan_id: string; status: string; cancel_at_period_end: boolean; provider_ref: string | null }>) =>
    ({ plan_id: "basic", status: "active", cancel_at_period_end: false, provider_ref: "sub_1", ...o });
  // Cancelación: válida mientras siga programada; obsoleta si ya se reanudó.
  assert.equal(staleSubscriptionEmail("subscription_canceled", "subscription_canceled:sub_1:t", { plan: "basic" }, cur({ cancel_at_period_end: true })), null);
  assert.equal(staleSubscriptionEmail("subscription_canceled", "subscription_canceled:sub_1:t", { plan: "basic" }, cur({})), "stale:not_canceling");
  assert.equal(staleSubscriptionEmail("subscription_canceled", "subscription_canceled:sub_1:t", { plan: "basic" }, cur({ status: "canceled" })), null, "ya terminó: la cancelación sigue siendo cierta");
  // Reactivación: obsoleta si vuelve a estar cancelándose o ya no está viva.
  assert.equal(staleSubscriptionEmail("subscription_reactivated", "subscription_reactivated:sub_1:t", {}, cur({})), null);
  assert.equal(staleSubscriptionEmail("subscription_reactivated", "subscription_reactivated:sub_1:t", {}, cur({ cancel_at_period_end: true })), "stale:not_active");
  assert.equal(staleSubscriptionEmail("subscription_reactivated", "subscription_reactivated:sub_1:t", {}, cur({ status: "canceled" })), "stale:not_active");
  // Cambios de plan: obsoletos si el plan actual ya no es el anunciado.
  assert.equal(staleSubscriptionEmail("plan_upgraded", "plan_upgraded:sub_1:premium:t", { plan: "premium", subRef: "sub_1" }, cur({ plan_id: "premium" })), null);
  assert.equal(staleSubscriptionEmail("plan_upgraded", "plan_upgraded:sub_1:premium:t", { plan: "premium", subRef: "sub_1" }, cur({})), "stale:plan_changed");
  assert.equal(staleSubscriptionEmail("downgrade_effective", "downgrade_effective:sub_1:t", { plan: "basic" }, cur({ plan_id: "premium" })), "stale:plan_changed");
  // Fin: obsoleto si la misma suscripción sigue viva; una suscripción NUEVA no lo invalida.
  assert.equal(staleSubscriptionEmail("subscription_ended", "subscription_ended:sub_1", { plan: "basic", subRef: "sub_1" }, cur({ status: "canceled" })), null);
  assert.equal(staleSubscriptionEmail("subscription_ended", "subscription_ended:sub_1", { plan: "basic", subRef: "sub_1" }, cur({ status: "past_due" })), "stale:still_active");
  assert.equal(staleSubscriptionEmail("subscription_ended", "subscription_ended:sub_1", { plan: "basic", subRef: "sub_1" }, cur({ provider_ref: "sub_2" })), null);
  // Sin fila u otros tipos: nunca se descarta.
  assert.equal(staleSubscriptionEmail("subscription_canceled", "subscription_canceled:sub_1:t", {}, null), null);
  assert.equal(staleSubscriptionEmail("plan_activated", "plan_activated:sub_1", { plan: "basic" }, cur({ plan_id: "premium" })), null);
});
