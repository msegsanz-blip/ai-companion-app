-- Vídeos que terminan después de caducar su reserva (migración 0017): nunca se entregan gratis; solo con un nuevo
-- cobro autorizado (mismos créditos confirmados o vídeo incluido del plan) y sin dobles cargos ni devoluciones.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;

insert into auth.users (id, email, email_confirmed_at) values
  ('71717171-7171-4717-8717-717171717171', 'late-credits@test.local', now()),
  ('72727272-7272-4727-8727-727272727272', 'late-premium@test.local', now());
select public.billing_ensure_user(u) from (values ('71717171-7171-4717-8717-717171717171'::uuid), ('72727272-7272-4727-8727-727272727272')) v(u);
select public.billing_log('71717171-7171-4717-8717-717171717171', 'purchase', 12, 0, 'saldo de prueba');

create temp table k (step text, outcome text, hold uuid, source text, credits int, locked boolean);
create or replace function pg_temp.w(u uuid) returns text language sql as $$ select balance || '/' || reserved from public.wallets where user_id = u $$;
create or replace function pg_temp.h(s text) returns public.generation_holds language sql as $$ select g.* from public.generation_holds g where g.id = (select hold from k where step = s) $$;
create or replace function pg_temp.expire(s text) returns void language sql as $$
  update public.generation_holds set expires_at = now() - interval '1 minute' where id = (select hold from k where step = s);
  select count(*) from public.billing_expire_holds(null);
$$;
create or replace function pg_temp.settle(u uuid, s text) returns text language sql as $$ select public.billing_settle_video(u, (select hold from k where step = s)) $$;
\set U1 '''71717171-7171-4717-8717-717171717171'''
\set U2 '''72727272-7272-4727-8727-727272727272'''

/* --------------------------------------------------------------- Reserva vigente */
insert into k select 'L1', * from public.billing_reserve(:U1, 'video_5s', 'late-video-0001', true);
select pg_temp.ok(pg_temp.settle(:U1, 'L1') = 'captured' and pg_temp.w(:U1) = '7/0' and (pg_temp.h('L1')).settle_reason = 'delivered', 'reserva vigente: se cobra una vez al entregar (12 → 7)');
select pg_temp.ok(pg_temp.settle(:U1, 'L1') = 'captured' and pg_temp.w(:U1) = '7/0', 'entregar otra vez el mismo vídeo: no cobra de nuevo');

/* ------------------------------------------- Prolongar una generación activa */
insert into k select 'L2', * from public.billing_reserve(:U1, 'video_5s', 'late-video-0002', true);
update public.generation_holds set created_at = now() - interval '70 minutes', expires_at = now() + interval '5 minutes' where id = (select hold from k where step = 'L2');
select pg_temp.ok(public.billing_extend_hold(:U1, (select hold from k where step = 'L2')) = 'reserved' and (pg_temp.h('L2')).expires_at > now() + interval '29 minutes', 'vídeo en proceso y consultado: la reserva se prolonga 30 min (no caduca)');
select count(*) from public.billing_expire_holds(null);
select pg_temp.ok((pg_temp.h('L2')).status = 'reserved' and pg_temp.w(:U1) = '7/5', 'la limpieza no libera la generación activa');
update public.generation_holds set created_at = now() - interval '179 minutes', expires_at = now() + interval '10 seconds' where id = (select hold from k where step = 'L2');
select public.billing_extend_hold(:U1, (select hold from k where step = 'L2'));
select pg_temp.ok((pg_temp.h('L2')).expires_at <= (pg_temp.h('L2')).created_at + interval '180 minutes' + interval '1 second', 'tope duro: al prolongar nunca pasa de 3 h desde que se creó');
select pg_temp.ok(public.billing_extend_hold(:U1, (select hold from k where step = 'L1')) = 'captured' and (pg_temp.h('L1')).status = 'captured', 'prolongar una reserva ya cobrada no cambia nada');

/* ---------------------------------- Caducada con créditos: nuevo cobro o no se entrega */
select pg_temp.expire('L2');
select pg_temp.ok((pg_temp.h('L2')).status = 'released' and (pg_temp.h('L2')).settle_reason = 'expired' and pg_temp.w(:U1) = '7/0', 'abandonada: la reserva caduca y se devuelve (7/0)');
select pg_temp.ok(pg_temp.settle(:U1, 'L2') = 'captured' and pg_temp.w(:U1) = '2/0', 'el vídeo llega después con 7 créditos disponibles: se cobran los 5 confirmados (7 → 2) y se puede entregar');
select pg_temp.ok((pg_temp.h('L2')).status = 'captured' and (pg_temp.h('L2')).settle_reason = 'delivered_late', 'estado registrado: captured, motivo «delivered_late»');
select pg_temp.ok((select count(*) = 1 from public.wallet_ledger where hold_id = (select hold from k where step = 'L2') and entry_type = 'capture' and balance_delta = -5 and reserved_delta = 0), 'libro: un único cobro de 5 (sin tocar lo reservado)');
select pg_temp.ok(pg_temp.settle(:U1, 'L2') = 'captured' and pg_temp.w(:U1) = '2/0', 'repetir la entrega tardía: no cobra otra vez');
select pg_temp.ok(public.billing_release(:U1, (select hold from k where step = 'L2'), 'failed') = 'captured' and pg_temp.w(:U1) = '2/0', 'liberar después de cobrar: no devuelve (sin estados mixtos)');
select count(*) from public.billing_expire_holds(null);
select pg_temp.ok(pg_temp.w(:U1) = '2/0', 'la limpieza no devuelve un cobro tardío');

select public.billing_log(:U1, 'purchase', 5, 0, 'saldo de prueba');
insert into k select 'L3', * from public.billing_reserve(:U1, 'video_5s', 'late-video-0003', true);
select pg_temp.expire('L3');
select public.billing_log(:U1, 'adjustment', -5, 0, 'gasto de prueba');
select pg_temp.ok(pg_temp.settle(:U1, 'L3') = 'insufficient_credits' and pg_temp.w(:U1) = '2/0' and (pg_temp.h('L3')).status = 'released', 'caducada y sin créditos suficientes: NO se cobra y NO se entrega');

insert into k select 'L4', * from public.billing_reserve(:U1, 'video_5s', 'late-video-0004', true);
select pg_temp.ok((select outcome = 'insufficient_credits' from k where step = 'L4'), '(con 2 créditos no se puede reservar otro vídeo)');
select public.billing_log(:U1, 'purchase', 10, 0, 'saldo de prueba');
insert into k select 'L5', * from public.billing_reserve(:U1, 'video_5s', 'late-video-0005', true);
select public.billing_release(:U1, (select hold from k where step = 'L5'), 'failed');
select pg_temp.ok(pg_temp.settle(:U1, 'L5') = 'released' and pg_temp.w(:U1) = '12/0', 'liberada por un fallo (rechazo, plazo): nunca se cobra ni se entrega');

/* --------------------------------------------- Premium: vídeos incluidos del plan */
update public.plans set active = true;
insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end)
values (:U2, 'premium', 'active', now() - interval '1 day', now() + interval '29 days');
create or replace function pg_temp.used() returns int language sql as $$ select coalesce(sum(used), 0)::int from public.usage_counters where user_id = '72727272-7272-4727-8727-727272727272' and kind = 'video' $$;
insert into k select 'P1', * from public.billing_reserve(:U2, 'video_5s', 'late-prem-0001', false);
select pg_temp.expire('P1');
select pg_temp.ok((pg_temp.h('P1')).source = 'plan' and pg_temp.used() = 0, 'Premium abandonado: la reserva caduca y el vídeo incluido se devuelve (0 usados)');
select pg_temp.ok(pg_temp.settle(:U2, 'P1') = 'captured' and pg_temp.used() = 1 and pg_temp.w(:U2) = '0/0', 'Premium: el vídeo llega después y queda cupo → se gasta un vídeo incluido (sin créditos)');
select pg_temp.ok(pg_temp.settle(:U2, 'P1') = 'captured' and pg_temp.used() = 1, 'Premium: repetir la entrega no gasta otro vídeo');
do $$ declare i int; begin
  for i in 1..4 loop perform public.billing_capture('72727272-7272-4727-8727-727272727272', (select hold_id from public.billing_reserve('72727272-7272-4727-8727-727272727272', 'video_5s', 'late-prem-fill' || i, false))); end loop;
end $$;
select pg_temp.ok(pg_temp.used() = 5, '(Premium: 5 de 5 vídeos incluidos usados)');
select public.billing_log(:U2, 'purchase', 20, 0, 'saldo de prueba');
insert into k select 'P2', * from public.billing_reserve(:U2, 'video_5s', 'late-prem-0002', true);
select pg_temp.ok((select source = 'credits' from k where step = 'P2'), '(Premium sin cupo: el siguiente vídeo usa créditos confirmados)');
select public.billing_release(:U2, (select hold from k where step = 'P2'), 'failed');
-- Reserva del plan caducada cuando ya no queda cupo: no se pasa a créditos sin confirmación.
update public.generation_holds set status = 'released', settle_reason = 'expired', settled_at = now() where id = (select hold from k where step = 'P1');
update public.usage_counters set used = 5 where user_id = :U2 and kind = 'video';
select pg_temp.ok(pg_temp.settle(:U2, 'P1') = 'limit_reached' and pg_temp.w(:U2) = '20/0' and pg_temp.used() = 5, 'Premium sin cupo: el vídeo tardío NO se entrega ni se cobra en créditos');

/* ------------------------------------------------------------------ Permisos */
set role authenticated; set request.jwt.claim.sub = '71717171-7171-4717-8717-717171717171';
do $$ begin
  perform public.billing_settle_video('71717171-7171-4717-8717-717171717171', gen_random_uuid(), null);
  raise exception 'FAIL: el navegador pudo cobrar un vídeo';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede ejecutar billing_settle_video (sin permiso)';
end $$;
do $$ begin
  perform public.billing_extend_hold('71717171-7171-4717-8717-717171717171', gen_random_uuid());
  raise exception 'FAIL: el navegador pudo prolongar una reserva';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede ejecutar billing_extend_hold (sin permiso)';
end $$;
reset role;
