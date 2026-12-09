# Pagos (Stripe, modo TEST)

Estado (2026-12-09): integración completa en **modo TEST**. Ningún cobro real. Las claves y eventos LIVE se rechazan en el código.

## Arquitectura (reutiliza 0008-0011; 0014 solo añade lo que faltaba)
- **Catálogo**: `plans`, `credit_packs`, `content_prices` en la base de datos son la única fuente de precios.
  `scripts/stripe-setup.mjs` crea en Stripe un producto y un precio por artículo con `lookup_key` estable
  (`kascai_plan_<id>_monthly`, `kascai_<pack>`), sin duplicados; si cambia el importe, crea uno nuevo y desactiva el anterior.
  Al vender, el servidor comprueba que el precio de Stripe coincide con la base de datos (importe, moneda, periodicidad).
- **Checkout** (`POST /api/billing/checkout`): el navegador solo elige `{type: "pack"|"plan", id}`. Con una suscripción
  vigente, pedir un plan abre el portal (sin doble suscripción). Créditos sin suscripción: permitidos.
- **Portal de cliente** (`POST /api/billing/portal`): cambio Basic ↔ Premium con prorrateo, cancelación al final del
  periodo, método de pago y facturas. Configuración marcada con `metadata.kascai = v1`.
- **Webhook** (`POST /api/stripe/webhook`, exento de las puertas de edad y cuenta): firma verificada, eventos LIVE
  rechazados, idempotencia por evento (`payment_events`, `billing_claim_event`) y por pago (`payments.provider_ref`).
  El usuario sale del cliente creado por el servidor (`payment_customers`), nunca de metadatos ni del navegador.
  El estado de la suscripción se consulta a Stripe en el momento (eventos fuera de orden no lo revierten).
- **Confirmación sin webhook** (Preview protegida por Vercel Authentication, sin bypass): al volver de Checkout,
  `POST /api/billing/confirm {sessionId}` consulta la sesión a Stripe (solo del cliente del propio usuario, solo TEST) y
  aplica el mismo abono idempotente; `/planes` llama a `POST /api/billing/sync`, que consulta a Stripe la suscripción del
  usuario (alta, cambio, cancelación, impago) y registra sus pagos sin duplicarlos. Con webhook, ambos caminos coinciden.
- **Derechos**: `billing_current_plan`, `billing_reserve`, `billing_unlock` (sin cambios). Desbloquear entrega el
  original exacto ya generado (bucket `locked`) y no cobra dos veces.
- **Interfaz**: `/planes` (saldo, plan, uso del mes, suscribirse, cambiar/cancelar, packs, tarifas, movimientos);
  enlace en el menú de la cuenta; «Ver planes» y «Comprar créditos» del chat llevan allí.

## Eventos procesados
`checkout.session.completed` / `async_payment_succeeded` (pack → `billing_grant_purchase`; suscripción → sincronizar),
`customer.subscription.*` (alta, cambio, cancelación, pausa), `invoice.paid` (renovación + pago registrado),
`invoice.payment_failed` (impago → `past_due`), `payment_intent.payment_failed` y `checkout.session.*` fallidos (registro),
`charge.refunded` / `charge.dispute.created` (pago marcado).

## Variables (solo servidor; nunca `NEXT_PUBLIC_`)
| Variable | Valor |
| --- | --- |
| `STRIPE_SECRET_KEY` | Clave TEST (`sk_test_` o restringida `rk_test_`). Una LIVE desactiva los pagos. |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` del endpoint creado por `scripts/stripe-setup.mjs --webhook-url … --secret-out …`. Opcional en la Preview protegida (sin él, el webhook responde 503 y se usa la confirmación consultando a Stripe) |

## Pendiente de decisión (no implementado por no estar definido)
- **Reembolsos y disputas**: hoy solo se marca el pago (`refunded`/`disputed`); no se retiran créditos ya concedidos.
- **Paso a LIVE**: requiere autorización expresa. **Riesgo**: Stripe incluye el contenido para adultos entre sus negocios
  restringidos; antes de activar LIVE hay que confirmar con Stripe que acepta la actividad de Kascai (o elegir una pasarela
  especializada). La capa de pagos está aislada en `src/lib/payments/` para poder sustituirla.
- Impuestos (IVA, Stripe Tax) y facturación: sin configurar (precios marcados como IVA incluido en Stripe).
