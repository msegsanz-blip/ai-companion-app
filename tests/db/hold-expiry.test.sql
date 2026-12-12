-- Caducidad de reservas de vídeo abandonadas (migración 0016, M-6): solo se liberan reservas 'reserved' ya caducadas,
-- una sola vez, sin tocar generaciones vigentes ni reservas ya cobradas, y con el estado registrado.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;

insert into auth.users (id, email, email_confirmed_at) values
  ('61616161-6161-4616-8616-616161616161', 'expiry-credits@test.local', now()),
  ('62626262-6262-4626-8626-626262626262', 'expiry-premium@test.local', now()),
  ('63636363-6363-4636-8636-636363636363', 'expiry-other@test.local', now());
select public.billing_ensure_user(u) from (values ('61616161-6161-4616-8616-616161616161'::uuid), ('62626262-6262-4626-8626-626262626262'), ('63636363-6363-4636-8636-636363636363')) v(u);
update public.trial_state set visible_photos_used = 1, blurred_photos_used = 3;
select public.billing_log('61616161-6161-4616-8616-616161616161', 'purchase', 20, 0, 'saldo de prueba');
select public.billing_log('63636363-6363-4636-8636-636363636363', 'purchase', 10, 0, 'saldo de prueba');

create temp table k (step text, outcome text, hold uuid, source text, credits int, locked boolean);
create temp table x (step text, hold_id uuid, user_id uuid, outcome text);
create or replace function pg_temp.w(u uuid) returns text language sql as $$ select balance || '/' || reserved from public.wallets where user_id = u $$;
create or replace function pg_temp.h(s text) returns public.generation_holds language sql as $$ select g.* from public.generation_holds g where g.id = (select hold from k where step = s) $$;
create or replace function pg_temp.age(s text) returns void language sql as $$
  update public.generation_holds set created_at = created_at - interval '2 hours', expires_at = expires_at - interval '2 hours' where id = (select hold from k where step = s) $$;

/* ------------------------------------------------------------- Caducidad asignada */
insert into k select 'E1', * from public.billing_reserve('61616161-6161-4616-8616-616161616161', 'video_5s', 'exp-video-0001', true);
select pg_temp.ok((pg_temp.h('E1')).expires_at = (pg_temp.h('E1')).created_at + interval '75 minutes', 'la reserva de vídeo caduca a los 75 min de crearse');
insert into k select 'P1', * from public.billing_reserve('61616161-6161-4616-8616-616161616161', 'photo', 'exp-photo-0001', true);
-- Desde 0022 (bloque C) también caducan las fotos (10 min): si la función se corta, la reserva no queda retenida para siempre.
select pg_temp.ok((pg_temp.h('P1')).expires_at = (pg_temp.h('P1')).created_at + interval '10 minutes', 'las fotos caducan a los 10 min (0022)');
select public.billing_release('61616161-6161-4616-8616-616161616161', (select hold from k where step = 'P1'));
select pg_temp.ok((pg_temp.h('P1')).settle_reason = 'failed', 'liberación por fallo: motivo «failed» registrado');
select pg_temp.ok(pg_temp.w('61616161-6161-4616-8616-616161616161') = '20/5', 'vídeo reservado: 5 créditos retenidos (saldo 20, reservado 5)');

/* ------------------------------------------------------ Generación vigente: intacta */
insert into x select 'X1', * from public.billing_expire_holds('61616161-6161-4616-8616-616161616161');
select pg_temp.ok((select count(*) = 0 from x where step = 'X1') and (pg_temp.h('E1')).status = 'reserved' and pg_temp.w('61616161-6161-4616-8616-616161616161') = '20/5', 'reserva vigente: la limpieza no la toca');
insert into x select 'X1g', * from public.billing_expire_holds(null);
select pg_temp.ok((pg_temp.h('E1')).status = 'reserved', 'limpieza global: tampoco libera reservas vigentes');

/* ----------------------------------------------------- Reserva abandonada: liberada */
select pg_temp.age('E1');
insert into x select 'X2', * from public.billing_expire_holds('61616161-6161-4616-8616-616161616161');
select pg_temp.ok((select count(*) = 1 and bool_and(outcome = 'released') from x where step = 'X2') and pg_temp.w('61616161-6161-4616-8616-616161616161') = '20/0', 'reserva caducada: se devuelven los 5 créditos (saldo 20, reservado 0)');
select pg_temp.ok((pg_temp.h('E1')).status = 'released' and (pg_temp.h('E1')).settle_reason = 'expired' and (pg_temp.h('E1')).settled_at is not null, 'estado registrado: released, motivo «expired», fecha de cierre');
select pg_temp.ok((select count(*) = 1 and bool_and(balance_delta = 0 and reserved_delta = -5 and description = 'Reserva caducada: liberada') from public.wallet_ledger where entry_type = 'release' and hold_id = (select hold from k where step = 'E1')), 'libro de la cartera: un único movimiento «Reserva caducada: liberada» (sin tocar el saldo)');
insert into x select 'X3', * from public.billing_expire_holds('61616161-6161-4616-8616-616161616161');
select pg_temp.ok((select count(*) = 0 from x where step = 'X3') and pg_temp.w('61616161-6161-4616-8616-616161616161') = '20/0', 'segunda limpieza: no devuelve otra vez (idempotente)');
select pg_temp.ok(public.billing_release('61616161-6161-4616-8616-616161616161', (select hold from k where step = 'E1')) = 'released' and pg_temp.w('61616161-6161-4616-8616-616161616161') = '20/0', 'liberar de nuevo a mano tampoco devuelve dos veces');
select pg_temp.ok(public.billing_capture('61616161-6161-4616-8616-616161616161', (select hold from k where step = 'E1')) = 'released' and pg_temp.w('61616161-6161-4616-8616-616161616161') = '20/0', 'cobro tardío de una reserva caducada: no cobra (nunca devolución y cobro a la vez)');
insert into k select 'E1b', * from public.billing_reserve('61616161-6161-4616-8616-616161616161', 'video_5s', 'exp-video-0001', true);
select pg_temp.ok((select outcome = 'released' from k where step = 'E1b') and pg_temp.w('61616161-6161-4616-8616-616161616161') = '20/0', 'misma clave tras caducar: released (no genera gratis; hay que pedirlo de nuevo)');

/* ------------------------------------------------ Reserva cobrada: nunca se devuelve */
insert into k select 'E2', * from public.billing_reserve('61616161-6161-4616-8616-616161616161', 'video_5s', 'exp-video-0002', true);
select public.billing_capture('61616161-6161-4616-8616-616161616161', (select hold from k where step = 'E2'));
select pg_temp.age('E2');
insert into x select 'X4', * from public.billing_expire_holds(null);
select pg_temp.ok((pg_temp.h('E2')).status = 'captured' and (pg_temp.h('E2')).settle_reason = 'delivered' and pg_temp.w('61616161-6161-4616-8616-616161616161') = '15/0', 'vídeo entregado y cobrado: la limpieza no lo devuelve (motivo «delivered»)');

/* ---------------------------------------------- Premium: se devuelve el vídeo del plan */
update public.plans set active = true;
insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end)
values ('62626262-6262-4626-8626-626262626262', 'premium', 'active', now() - interval '1 day', now() + interval '29 days');
insert into k select 'E3', * from public.billing_reserve('62626262-6262-4626-8626-626262626262', 'video_5s', 'exp-video-0003', false);
insert into k select 'E4', * from public.billing_reserve('62626262-6262-4626-8626-626262626262', 'video_5s', 'exp-video-0004', false);
select public.billing_capture('62626262-6262-4626-8626-626262626262', (select hold from k where step = 'E4'));
select pg_temp.ok((select source = 'plan' from k where step = 'E3') and (select used = 2 from public.usage_counters where user_id = '62626262-6262-4626-8626-626262626262' and kind = 'video'), 'Premium: dos vídeos del plan (uno abandonado, uno entregado)');
select pg_temp.age('E3'); select pg_temp.age('E4');
insert into x select 'X5', * from public.billing_expire_holds(null);
insert into x select 'X6', * from public.billing_expire_holds(null);
select pg_temp.ok((select used = 1 from public.usage_counters where user_id = '62626262-6262-4626-8626-626262626262' and kind = 'video') and (pg_temp.h('E3')).settle_reason = 'expired', 'Premium abandonado: se devuelve un vídeo del plan una sola vez (el entregado sigue contado)');

/* ------------------------------------------------------- Aislamiento y límite */
insert into k select 'E5', * from public.billing_reserve('63636363-6363-4636-8636-636363636363', 'video_5s', 'exp-video-0005', true);
insert into k select 'E6', * from public.billing_reserve('63636363-6363-4636-8636-636363636363', 'video_5s', 'exp-video-0006', true);
select pg_temp.age('E5'); select pg_temp.age('E6');
insert into x select 'X7', * from public.billing_expire_holds('61616161-6161-4616-8616-616161616161');
select pg_temp.ok(pg_temp.w('63636363-6363-4636-8636-636363636363') = '10/10', 'la limpieza de un usuario no toca las reservas de otro');
insert into x select 'X8', * from public.billing_expire_holds(null, 1);
select pg_temp.ok((select count(*) = 1 from x where step = 'X8') and pg_temp.w('63636363-6363-4636-8636-636363636363') = '10/5', 'límite por llamada respetado (1 reserva)');
insert into x select 'X9', * from public.billing_expire_holds(null);
select pg_temp.ok(pg_temp.w('63636363-6363-4636-8636-636363636363') = '10/0', 'la siguiente pasada libera el resto');

do $$ begin
  perform public.billing_release('61616161-6161-4616-8616-616161616161', gen_random_uuid(), 'otro');
  raise exception 'FAIL: motivo no válido aceptado';
exception when raise_exception then
  if sqlerrm <> 'invalid_reason' then raise; end if;
  raise warning 'PASS: billing_release rechaza motivos no válidos';
end $$;

/* ------------------------------------------------------------------ Permisos */
set role authenticated; set request.jwt.claim.sub = '61616161-6161-4616-8616-616161616161';
do $$ begin
  perform public.billing_expire_holds(null);
  raise exception 'FAIL: el navegador pudo ejecutar la limpieza';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede ejecutar billing_expire_holds (sin permiso)';
end $$;
do $$ begin
  perform public.billing_release('61616161-6161-4616-8616-616161616161', gen_random_uuid(), 'expired');
  raise exception 'FAIL: el navegador pudo liberar una reserva';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede ejecutar billing_release (sin permiso)';
end $$;
reset role;
