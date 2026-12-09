-- Pruebas reales (PostgreSQL) de la pasarela de pagos (migración 0014): eventos idempotentes, suscripciones,
-- pagos de suscripción, compras de créditos repetidas y permisos. Usa usuarios propios para no depender de otros tests.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('e1e1e1e1-0000-4000-8000-000000000001', 'pay1@test.local', now(), '{"providers":["email"]}'),
  ('e2e2e2e2-0000-4000-8000-000000000002', 'pay2@test.local', now(), '{"providers":["email"]}');

/* ------------------------------------------------------------ Eventos del webhook */
select pg_temp.ok(public.billing_claim_event('stripe', 'evt_1', 'checkout.session.completed', false) = 'new', 'evento nuevo: se procesa');
select pg_temp.ok(public.billing_claim_event('stripe', 'evt_1', 'checkout.session.completed', false) = 'in_progress', 'misma entrega simultánea: no se procesa dos veces');
select public.billing_finish_event('stripe', 'evt_1', 'processed', 'ok', 'e1e1e1e1-0000-4000-8000-000000000001');
select pg_temp.ok(public.billing_claim_event('stripe', 'evt_1', 'checkout.session.completed', false) = 'duplicate', 'evento repetido tras procesarlo: duplicado');
select public.billing_claim_event('stripe', 'evt_2', 'invoice.paid', false);
select public.billing_finish_event('stripe', 'evt_2', 'failed', 'error temporal');
select pg_temp.ok(public.billing_claim_event('stripe', 'evt_2', 'invoice.paid', false) = 'new', 'evento que falló: el reintento del proveedor se procesa');
select pg_temp.ok((select attempts = 2 from public.payment_events where event_ref = 'evt_2'), 'se cuentan los intentos');

/* ------------------------------------------------------- Compras de créditos */
select pg_temp.ok(public.billing_grant_purchase('e1e1e1e1-0000-4000-8000-000000000001', 'stripe', 'pi_1', 'pack_10', 1000, 'eur') = 'granted', 'recarga mínima: 10 € → 50 créditos');
select pg_temp.ok(public.billing_grant_purchase('e1e1e1e1-0000-4000-8000-000000000001', 'stripe', 'pi_1', 'pack_10', 1000, 'eur') = 'duplicate', 'el mismo pago otra vez no abona créditos');
select pg_temp.ok((select balance = 50 from public.wallets where user_id = 'e1e1e1e1-0000-4000-8000-000000000001'), 'saldo 50 sin suscripción');
select pg_temp.ok((select count(*) = 1 from public.wallet_ledger where user_id = 'e1e1e1e1-0000-4000-8000-000000000001' and entry_type = 'purchase'), 'un único movimiento de compra');

/* ------------------------------------------------------------- Suscripciones */
select pg_temp.ok(public.billing_sync_subscription('e1e1e1e1-0000-4000-8000-000000000001', 'stripe', 'sub_A', 'basic', 'active',
  now() - interval '1 day', now() + interval '29 days', false) = 'synced', 'alta de Basic');
select pg_temp.ok((select plan_id = 'basic' from public.billing_current_plan('e1e1e1e1-0000-4000-8000-000000000001')), 'Basic activo con su periodo');
select pg_temp.ok((select outcome = 'reserved' and source = 'plan' from public.billing_reserve('e1e1e1e1-0000-4000-8000-000000000001', 'photo', 'pay-photo-1')), 'con Basic, la foto usa la prestación del plan (no créditos)');
select public.billing_sync_subscription('e1e1e1e1-0000-4000-8000-000000000001', 'stripe', 'sub_A', 'premium', 'active',
  now() - interval '1 day', now() + interval '29 days', false);
select pg_temp.ok((select plan_id = 'premium' from public.billing_current_plan('e1e1e1e1-0000-4000-8000-000000000001')), 'cambio a Premium');
select pg_temp.ok((select used = 1 from public.usage_counters where user_id = 'e1e1e1e1-0000-4000-8000-000000000001' and kind = 'photo'), 'el cambio de plan conserva lo consumido en el periodo');
select public.billing_sync_subscription('e1e1e1e1-0000-4000-8000-000000000001', 'stripe', 'sub_A', 'premium', 'active',
  now() - interval '1 day', now() + interval '29 days', true);
select pg_temp.ok((select plan_id = 'premium' from public.billing_current_plan('e1e1e1e1-0000-4000-8000-000000000001')), 'cancelada al final del periodo: sigue activa hasta entonces');
select pg_temp.ok(public.billing_sync_subscription('e1e1e1e1-0000-4000-8000-000000000001', 'stripe', 'sub_OLD', 'basic', 'canceled',
  now() - interval '40 days', now() - interval '10 days', false) = 'ignored_other_subscription', 'el fin de otra suscripción antigua no anula la vigente');
select public.billing_sync_subscription('e1e1e1e1-0000-4000-8000-000000000001', 'stripe', 'sub_A', 'premium', 'canceled',
  now() - interval '1 day', now() + interval '29 days', false);
select pg_temp.ok((select count(*) = 0 from public.billing_current_plan('e1e1e1e1-0000-4000-8000-000000000001')), 'cancelación efectiva: sin plan');
select pg_temp.ok((select canceled_at is not null from public.subscriptions where user_id = 'e1e1e1e1-0000-4000-8000-000000000001'), 'fecha de cancelación registrada');
select pg_temp.ok((select balance = 50 from public.wallets where user_id = 'e1e1e1e1-0000-4000-8000-000000000001'), 'cancelar no toca los créditos comprados');
do $$ begin
  perform public.billing_sync_subscription('e1e1e1e1-0000-4000-8000-000000000001', 'stripe', 'sub_A', 'gold', 'active', now(), now() + interval '1 day', false);
  raise exception 'FAIL: plan inexistente aceptado';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise warning 'PASS: solo planes existentes (Basic/Premium)';
end $$;
do $$ begin
  perform public.billing_sync_subscription('e1e1e1e1-0000-4000-8000-000000000001', 'stripe', 'sub_A', 'basic', 'incomplete', now(), now() + interval '1 day', false);
  raise exception 'FAIL: estado no válido aceptado';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise warning 'PASS: un pago incompleto o rechazado no activa el plan';
end $$;

/* --------------------------------------------------- Pagos de suscripción y reembolsos */
select pg_temp.ok(public.billing_record_subscription_payment('e2e2e2e2-0000-4000-8000-000000000002', 'stripe', 'in_1', 'basic', 999, 'eur') = 'recorded', 'pago de suscripción registrado');
select pg_temp.ok(public.billing_record_subscription_payment('e2e2e2e2-0000-4000-8000-000000000002', 'stripe', 'in_1', 'basic', 999, 'eur') = 'duplicate', 'pago de suscripción repetido: una sola vez');
select pg_temp.ok((select credits = 0 and plan_id = 'basic' and currency = 'EUR' from public.payments where provider_ref = 'in_1'), 'el pago de suscripción no abona créditos');
select pg_temp.ok(public.billing_mark_payment('stripe', 'pi_1', 'refunded') = 'marked', 'reembolso registrado en el pago');
select pg_temp.ok(public.billing_mark_payment('stripe', 'pi_desconocido', 'refunded') = 'not_found', 'reembolso de un pago desconocido: sin efecto');

/* ------------------------------------------------------------------- Permisos */
set role authenticated; set request.jwt.claim.sub = 'e1e1e1e1-0000-4000-8000-000000000001';
do $$ begin
  perform public.billing_sync_subscription('e1e1e1e1-0000-4000-8000-000000000001', 'stripe', 'sub_X', 'premium', 'active', now(), now() + interval '30 days', false);
  raise exception 'FAIL: el navegador pudo activarse un plan';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede activarse un plan';
end $$;
do $$ begin
  perform public.billing_claim_event('stripe', 'evt_x', 'x', false);
  raise exception 'FAIL: el navegador pudo registrar eventos';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede registrar eventos del proveedor';
end $$;
do $$ declare n integer; begin
  select count(*) into n from public.payment_customers;
  raise exception 'FAIL: el navegador leyó clientes del proveedor (% filas)', n;
exception when insufficient_privilege then raise warning 'PASS: el navegador no ve clientes ni eventos del proveedor';
end $$;
select pg_temp.ok((select count(*) = 1 from public.subscriptions), 'el usuario ve su propia suscripción');
select pg_temp.ok((select count(*) = 1 from public.payments), 'el usuario solo ve sus pagos (no los de otros)');
reset role;
