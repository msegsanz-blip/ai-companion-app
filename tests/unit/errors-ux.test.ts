import { test } from "node:test";
import assert from "node:assert/strict";
import { messageFor, publicText, statusMessage, stripRef, supportCodeFrom } from "../../src/lib/kascai/errors.ts";
import { PAYMENT_RETURN_TEXT, paymentReturnState } from "../../src/lib/payments/return-state.ts";
import { isKnownAppPath, isPublicPath } from "../../src/lib/age/public-paths.ts";

const INTERNAL = /venice|supabase|postgres|stripe|error \d{3}|fase:|sistema:|\bref\b/i;

test("UX-020: mensajes por código de estado en español, sin «Error 500»", () => {
  for (const status of [0, 400, 401, 403, 404, 408, 413, 429, 500, 502, 503, 504]) {
    const m = statusMessage(status);
    assert.ok(m.length > 10, `mensaje para ${status}`);
    assert.doesNotMatch(m, INTERNAL, `sin datos internos (${status})`);
    assert.doesNotMatch(m, /\d{3}/, `sin el número de estado (${status})`);
  }
  assert.match(statusMessage(0), /Sin conexión/);
  assert.match(statusMessage(429), /Espera un momento/);
  assert.match(statusMessage(500), /por nuestra parte/);
  assert.match(statusMessage(401), /sesión/);
});

test("UX-020: el servidor sin mensaje o con el genérico interno usa el catálogo; los mensajes preparados se respetan", () => {
  assert.equal(messageFor(500), statusMessage(500));
  assert.equal(messageFor(500, "Error inesperado en el servidor. Inténtalo de nuevo (ref. ab12cd34)."), statusMessage(500));
  assert.equal(messageFor(500, "Ha fallado el servidor. Inténtalo de nuevo (ref. ab12cd34)."), statusMessage(500));
  assert.equal(messageFor(402, "No tienes créditos suficientes."), "No tienes créditos suficientes.");
  assert.equal(messageFor(429, "Has alcanzado el límite de notas de voz de tu plan."), "Has alcanzado el límite de notas de voz de tu plan.");
  assert.equal(messageFor(404, ""), statusMessage(404));
  assert.equal(messageFor(503, { error: "objeto" }), statusMessage(503));
});

test("UX-014: sin proveedores, fases ni referencias incrustadas", () => {
  assert.equal(stripRef("Ha fallado (ref. ab12cd34)."), "Ha fallado.");
  assert.equal(stripRef("Aviso · ref ab12cd34"), "Aviso");
  assert.equal(publicText("No se pudo conectar con Venice AI. Inténtalo de nuevo.", 502), statusMessage(502));
  assert.equal(publicText("Venice rechazó la clave de API o el modelo requiere un plan superior.", 502), statusMessage(502));
  assert.equal(publicText("Error de base de datos (messages): relation does not exist (postgres)", 500), statusMessage(500));
  assert.equal(publicText("Error de Venice (500).", 502), statusMessage(502));
  // Mensajes antiguos guardados en conversaciones: se reescriben en neutro.
  const old = "⚠️ No se ha podido generar la foto. El proveedor de generación ha rechazado esta solicitud. Venice ha difuminado la imagen por su filtro de contenido, así que no se ha enviado.";
  const clean = publicText(old);
  assert.doesNotMatch(clean, INTERNAL);
  assert.match(clean, /No se ha podido generar la foto/);
  assert.match(clean, /filtros de contenido/);
  assert.doesNotMatch(publicText("Venice ha rechazado el vídeo por su política de contenido. No se han descontado créditos."), INTERNAL);
  assert.doesNotMatch(publicText("El proveedor de voz ha rechazado este mensaje."), /proveedor/);
  // Un mensaje normal no cambia.
  assert.equal(publicText("Escribe un mensaje más corto."), "Escribe un mensaje más corto.");
});

test("UX-014: código de soporte solo si es un identificador limpio", () => {
  assert.equal(supportCodeFrom({ ref: "ab12cd34" }), "ab12cd34");
  assert.equal(supportCodeFrom({ ref: "<script>" }), null);
  assert.equal(supportCodeFrom({ ref: 12 }), null);
  assert.equal(supportCodeFrom(null), null);
  assert.equal(supportCodeFrom({}), null);
});

test("UX-022: «confirmado» solo con el pago verificado y el beneficio registrado", () => {
  const ok = (status: "processed" | "ignored", detail: string, found = true) => paymentReturnState({ status, detail, found });
  // Créditos abonados (o ya abonados por el webhook) y suscripción activa sincronizada.
  assert.equal(ok("processed", "granted:pack_s"), "confirmed");
  assert.equal(ok("processed", "duplicate:pack_s"), "confirmed");
  assert.equal(ok("processed", "synced:basic:active"), "confirmed");
  assert.equal(ok("processed", "synced:premium:active:cancel_at_period_end"), "confirmed");
  // Pendiente: Stripe aún procesando o sesión abierta.
  assert.equal(ok("ignored", "payment_unpaid"), "pending");
  assert.equal(ok("ignored", "checkout_open"), "pending");
  assert.equal(ok("ignored", "subscription_incomplete"), "pending");
  // No confirmado: inexistente, de otra cuenta, caducada, impagada o incompleta.
  assert.equal(ok("ignored", "not_found", false), "unconfirmed");
  assert.equal(ok("processed", "granted:pack_s", false), "unconfirmed");
  assert.equal(ok("processed", "synced:basic:past_due"), "unconfirmed");
  assert.equal(ok("processed", "synced:basic:canceled"), "unconfirmed");
  assert.equal(ok("ignored", "checkout_expired"), "unconfirmed");
  assert.equal(ok("ignored", "customer_user_mismatch"), "unconfirmed");
  assert.equal(ok("ignored", "incomplete_session"), "unconfirmed");
  assert.equal(ok("ignored", "unknown_customer"), "unconfirmed");
  assert.equal(ok("ignored", "payment_no_payment_required"), "unconfirmed");
  for (const t of Object.values(PAYMENT_RETURN_TEXT)) assert.doesNotMatch(t, INTERNAL);
  assert.match(PAYMENT_RETURN_TEXT.unconfirmed, /Si se ha cobrado, se reflejará en unos minutos/);
});

test("UX-031: rutas que no existen pasan sin la puerta de edad; las reales y sus variantes, no", () => {
  for (const p of ["/no-existe", "/chat-viejo", "/precios", "/index.html", "/wp-admin", "/chats", "/planes-antiguos", "/crearx"]) {
    assert.equal(isKnownAppPath(p), false, p);
  }
  for (const p of [
    "/", "/chat", "/crear", "/parejas", "/planes", "/cuenta", "/acceder", "/bloqueado", "/verificar-edad", "/legal", "/legal/privacidad",
    "/api/companion", "/api/no-existe", "/api", "/auth/callback", "/_next/data/x.json",
    // Variantes que el enrutador podría resolver a una ruta real: siguen protegidas.
    "/CHAT", "/Chat", "/ch%61t", "/chat/", "//chat", "/%2Fchat", "/chat%2F", "/%E0%A4%A", "/api%2Fcompanion", "/planes/", "/a\\b",
  ]) {
    assert.equal(isKnownAppPath(p), true, p);
  }
  // Las páginas públicas no cambian.
  assert.equal(isPublicPath("/no-existe"), false);
  assert.equal(isPublicPath("/legal/privacidad"), true);
});
