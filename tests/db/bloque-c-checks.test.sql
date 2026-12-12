-- Bloque C (0022), comprobaciones previas a la activación:
--   1. El cobro al caducar una reserva de foto/audio solo ocurre con evidencia fiable de entrega y nunca dos veces.
--   4. Las notas incluidas de Premium se cuentan por CUENTA y CICLO de facturación (no por pareja) y los créditos solo
--      se usan con autorización previa.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;

-- U: cuenta con créditos (sin plan) · O: otra cuenta · M: Premium con dos parejas
insert into auth.users (id, email, email_confirmed_at) values
  ('c22c1001-0c22-4c22-8c22-c22c0c22c101', 'chk-u@test.local', now()),
  ('c22c1002-0c22-4c22-8c22-c22c0c22c102', 'chk-o@test.local', now()),
  ('c22c1003-0c22-4c22-8c22-c22c0c22c103', 'chk-m@test.local', now());
select public.billing_ensure_user(u) from (values ('c22c1001-0c22-4c22-8c22-c22c0c22c101'::uuid), ('c22c1002-0c22-4c22-8c22-c22c0c22c102'), ('c22c1003-0c22-4c22-8c22-c22c0c22c103')) v(u);
update public.trial_state set visible_photos_used = 1, blurred_photos_used = 3;
select public.billing_log('c22c1001-0c22-4c22-8c22-c22c0c22c101', 'purchase', 20, 0, 'saldo de prueba');
select public.billing_log('c22c1003-0c22-4c22-8c22-c22c0c22c103', 'purchase', 10, 0, 'saldo de prueba');
insert into public.characters (id, user_id, name, appearance, age, portrait_path) values
  ('c22c1101-0000-4000-8000-000000000001', 'c22c1001-0c22-4c22-8c22-c22c0c22c101', 'Ana', 'Mujer morena', 30, 'p.webp'),
  ('c22c1102-0000-4000-8000-000000000002', 'c22c1002-0c22-4c22-8c22-c22c0c22c102', 'Eva', 'Mujer rubia', 31, 'p.webp');
insert into public.conversations (id, user_id, character_id) values
  ('c22c1201-0000-4000-8000-000000000001', 'c22c1001-0c22-4c22-8c22-c22c0c22c101', 'c22c1101-0000-4000-8000-000000000001'),
  ('c22c1202-0000-4000-8000-000000000002', 'c22c1002-0c22-4c22-8c22-c22c0c22c102', 'c22c1102-0000-4000-8000-000000000002');

create temp table k (step text, outcome text, hold uuid, source text, credits int, locked boolean);
create or replace function pg_temp.w(u uuid) returns text language sql as $$ select balance || '/' || reserved from public.wallets where user_id = u $$;
create or replace function pg_temp.st(s text) returns text language sql as $$ select status from public.generation_holds where id = (select hold from k where step = s) $$;
create or replace function pg_temp.expire(s text) returns void language sql as $$
  update public.generation_holds set expires_at = now() - interval '1 min' where id = (select hold from k where step = s) $$;
create or replace function pg_temp.captures(u uuid) returns bigint language sql as $$
  select count(*) from public.wallet_ledger where user_id = u and entry_type = 'capture' $$;

/* ------------------------------------------------ 1. Evidencia de entrega al caducar */
-- E1: mensaje anotado que NO existe → se libera (no se entregó nada).
insert into k select 'E1', * from public.billing_reserve('c22c1001-0c22-4c22-8c22-c22c0c22c101', 'photo', 'chk-photo-0001', true);
select public.billing_bind_message('c22c1001-0c22-4c22-8c22-c22c0c22c101', (select hold from k where step = 'E1'), 'c22c1301-0000-4000-8000-000000000001');
-- E2: mensaje que existe pero es de OTRA cuenta → se libera.
insert into k select 'E2', * from public.billing_reserve('c22c1001-0c22-4c22-8c22-c22c0c22c101', 'photo', 'chk-photo-0002', true);
insert into public.messages (id, conversation_id, role, kind, content) values
  ('c22c1302-0000-4000-8000-000000000002', 'c22c1202-0000-4000-8000-000000000002', 'assistant', 'image', 'ajena');
select public.billing_bind_message('c22c1001-0c22-4c22-8c22-c22c0c22c101', (select hold from k where step = 'E2'), 'c22c1302-0000-4000-8000-000000000002');
-- E3: mensaje del propio USUARIO (no de la pareja) → se libera.
insert into k select 'E3', * from public.billing_reserve('c22c1001-0c22-4c22-8c22-c22c0c22c101', 'photo', 'chk-photo-0003', true);
insert into public.messages (id, conversation_id, role, kind, content) values
  ('c22c1303-0000-4000-8000-000000000003', 'c22c1201-0000-4000-8000-000000000001', 'user', 'text', 'hola');
select public.billing_bind_message('c22c1001-0c22-4c22-8c22-c22c0c22c101', (select hold from k where step = 'E3'), 'c22c1303-0000-4000-8000-000000000003');
-- E4: foto entregada (mensaje de la pareja en su conversación) y después borrada por el usuario → se libera.
insert into k select 'E4', * from public.billing_reserve('c22c1001-0c22-4c22-8c22-c22c0c22c101', 'photo', 'chk-photo-0004', true);
insert into public.messages (id, conversation_id, role, kind, content) values
  ('c22c1304-0000-4000-8000-000000000004', 'c22c1201-0000-4000-8000-000000000001', 'assistant', 'image', 'en la cocina');
select public.billing_bind_message('c22c1001-0c22-4c22-8c22-c22c0c22c101', (select hold from k where step = 'E4'), 'c22c1304-0000-4000-8000-000000000004');
delete from public.messages where id = 'c22c1304-0000-4000-8000-000000000004';
-- E5: foto entregada y conservada → se cobra (una vez).
insert into k select 'E5', * from public.billing_reserve('c22c1001-0c22-4c22-8c22-c22c0c22c101', 'photo', 'chk-photo-0005', true);
insert into public.messages (id, conversation_id, role, kind, content) values
  ('c22c1305-0000-4000-8000-000000000005', 'c22c1201-0000-4000-8000-000000000001', 'assistant', 'image', 'en el sofá');
select public.billing_bind_message('c22c1001-0c22-4c22-8c22-c22c0c22c101', (select hold from k where step = 'E5'), 'c22c1305-0000-4000-8000-000000000005');
-- E6: reserva sin mensaje anotado (p. ej. abierta antes de 0022) → se libera.
insert into k select 'E6', * from public.billing_reserve('c22c1001-0c22-4c22-8c22-c22c0c22c101', 'photo', 'chk-photo-0006', true);
select pg_temp.ok(pg_temp.w('c22c1001-0c22-4c22-8c22-c22c0c22c101') = '20/6', 'seis fotos reservadas con créditos (20/6)');
select pg_temp.expire(s) from (values ('E1'), ('E2'), ('E3'), ('E4'), ('E5'), ('E6')) v(s);
select count(*) from public.billing_expire_holds('c22c1001-0c22-4c22-8c22-c22c0c22c101', 50);
select pg_temp.ok(pg_temp.st('E1') = 'released', 'mensaje anotado inexistente: se libera (sin cobro)');
select pg_temp.ok(pg_temp.st('E2') = 'released', 'mensaje de OTRA cuenta: se libera (no sirve como evidencia)');
select pg_temp.ok(pg_temp.st('E3') = 'released', 'mensaje del usuario (no de la pareja): se libera');
select pg_temp.ok(pg_temp.st('E4') = 'released', 'mensaje entregado y ya borrado: se libera (a favor del usuario)');
select pg_temp.ok(pg_temp.st('E5') = 'captured' and (select message_id from public.generation_holds where id = (select hold from k where step = 'E5')) = 'c22c1305-0000-4000-8000-000000000005',
  'foto entregada y conservada: se cobra al caducar, con su mensaje');
select pg_temp.ok(pg_temp.st('E6') = 'released', 'reserva sin mensaje anotado: se libera');
select pg_temp.ok(pg_temp.w('c22c1001-0c22-4c22-8c22-c22c0c22c101') = '19/0' and pg_temp.captures('c22c1001-0c22-4c22-8c22-c22c0c22c101') = 1,
  'saldo exacto: solo la foto entregada cuesta 1 crédito (20 → 19), un único movimiento de cobro');
-- Repeticiones: ni caducidad, ni cobro, ni liberación vuelven a mover saldo.
select count(*) from public.billing_expire_holds('c22c1001-0c22-4c22-8c22-c22c0c22c101', 50);
select pg_temp.ok(public.billing_capture('c22c1001-0c22-4c22-8c22-c22c0c22c101', (select hold from k where step = 'E5')) = 'captured'
  and public.billing_capture('c22c1001-0c22-4c22-8c22-c22c0c22c101', (select hold from k where step = 'E1')) = 'released'
  and public.billing_release('c22c1001-0c22-4c22-8c22-c22c0c22c101', (select hold from k where step = 'E5')) = 'captured',
  'cobrar o liberar otra vez una reserva cerrada no cambia nada (devuelve su estado)');
select pg_temp.ok(pg_temp.w('c22c1001-0c22-4c22-8c22-c22c0c22c101') = '19/0' and pg_temp.captures('c22c1001-0c22-4c22-8c22-c22c0c22c101') = 1,
  'tras repetir caducidad, cobro y liberación: saldo 19/0 y un solo cobro');
-- Cobro aplazado: el servidor cobra más tarde (antes de caducar) → la caducidad ya no hace nada.
insert into k select 'E7', * from public.billing_reserve('c22c1001-0c22-4c22-8c22-c22c0c22c101', 'photo', 'chk-photo-0007', true);
insert into public.messages (id, conversation_id, role, kind, content) values
  ('c22c1307-0000-4000-8000-000000000007', 'c22c1201-0000-4000-8000-000000000001', 'assistant', 'image', 'playa');
select public.billing_bind_message('c22c1001-0c22-4c22-8c22-c22c0c22c101', (select hold from k where step = 'E7'), 'c22c1307-0000-4000-8000-000000000007');
select public.billing_capture('c22c1001-0c22-4c22-8c22-c22c0c22c101', (select hold from k where step = 'E7'), null, 'c22c1307-0000-4000-8000-000000000007');
select pg_temp.expire('E7');
select count(*) from public.billing_expire_holds('c22c1001-0c22-4c22-8c22-c22c0c22c101', 50);
select pg_temp.ok(pg_temp.w('c22c1001-0c22-4c22-8c22-c22c0c22c101') = '18/0' and pg_temp.captures('c22c1001-0c22-4c22-8c22-c22c0c22c101') = 2,
  'cobro normal y luego caducidad: un solo cobro (19 → 18)');
-- Foto de prueba gratuita difuminada entregada: el cobro al caducar no descuenta créditos (fuente trial).
update public.trial_state set blurred_photos_used = 2 where user_id = 'c22c1002-0c22-4c22-8c22-c22c0c22c102';
insert into k select 'E8', * from public.billing_reserve('c22c1002-0c22-4c22-8c22-c22c0c22c102', 'photo', 'chk-photo-0008', false);
insert into public.messages (id, conversation_id, role, kind, content) values
  ('c22c1308-0000-4000-8000-000000000008', 'c22c1202-0000-4000-8000-000000000002', 'assistant', 'image', 'difuminada');
select public.billing_bind_message('c22c1002-0c22-4c22-8c22-c22c0c22c102', (select hold from k where step = 'E8'), 'c22c1308-0000-4000-8000-000000000008');
select pg_temp.expire('E8');
select count(*) from public.billing_expire_holds('c22c1002-0c22-4c22-8c22-c22c0c22c102', 50);
select pg_temp.ok(pg_temp.st('E8') = 'captured' and pg_temp.w('c22c1002-0c22-4c22-8c22-c22c0c22c102') = '0/0'
  and (select blurred_photos_used from public.trial_state where user_id = 'c22c1002-0c22-4c22-8c22-c22c0c22c102') = 3,
  'foto difuminada de la prueba entregada: se confirma sin créditos y cuenta en la prueba');

/* ------------------------------------------------ 4. Cuota por cuenta y ciclo; créditos solo con autorización */
insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end)
values ('c22c1003-0c22-4c22-8c22-c22c0c22c103', 'premium', 'active', now() - interval '1 day', now() + interval '29 days');
select pg_temp.ok(not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'usage_counters' and column_name in ('character_id', 'partner_id')),
  'las cuotas (usage_counters) no tienen pareja: son por cuenta y periodo');
do $$ declare i int; begin
  for i in 1..30 loop perform public.billing_reserve_voice('c22c1003-0c22-4c22-8c22-c22c0c22c103', 150, 'chk-m-voice-' || i); end loop;
end $$;
select pg_temp.ok((select used from public.usage_counters where user_id = 'c22c1003-0c22-4c22-8c22-c22c0c22c103' and kind = 'audio') = 30
  and pg_temp.w('c22c1003-0c22-4c22-8c22-c22c0c22c103') = '10/0',
  '30 notas de Premium en el ciclo (con cualquier pareja): cuota 30/30, sin tocar los créditos');
select pg_temp.ok((select outcome from public.billing_reserve_voice('c22c1003-0c22-4c22-8c22-c22c0c22c103', 150, 'chk-m-voice-31')) = 'confirmation_required'
  and pg_temp.w('c22c1003-0c22-4c22-8c22-c22c0c22c103') = '10/0',
  'nota 31 sin autorización: no se usa ningún crédito');
-- Renovación: nuevo ciclo de facturación → cuota nueva (30), sin tocar créditos.
update public.subscriptions set current_period_start = now(), current_period_end = now() + interval '30 days' where user_id = 'c22c1003-0c22-4c22-8c22-c22c0c22c103';
create temp table r32 as select * from public.billing_reserve_voice('c22c1003-0c22-4c22-8c22-c22c0c22c103', 150, 'chk-m-voice-32');
select pg_temp.ok((select outcome || '/' || source from r32) = 'reserved/plan'
  and (select used from public.usage_counters uc join public.subscriptions s on s.user_id = uc.user_id and s.current_period_start = uc.period_start
        where uc.user_id = 'c22c1003-0c22-4c22-8c22-c22c0c22c103' and uc.kind = 'audio') = 1
  and pg_temp.w('c22c1003-0c22-4c22-8c22-c22c0c22c103') = '10/0',
  'renovación: el nuevo ciclo empieza con su cuota (1/30) y los créditos comprados no cambian');
-- Cancelado (fin de periodo pasado): sin cuota; sin autorización no se usan créditos; con ella, sí.
update public.subscriptions set status = 'canceled', current_period_end = now() - interval '1 second' where user_id = 'c22c1003-0c22-4c22-8c22-c22c0c22c103';
select pg_temp.ok((select outcome from public.billing_reserve_voice('c22c1003-0c22-4c22-8c22-c22c0c22c103', 150, 'chk-m-voice-33')) = 'confirmation_required',
  'plan cancelado: ya no hay cuota y sin autorización no se usan créditos');
select public.billing_set_voice_auto('c22c1003-0c22-4c22-8c22-c22c0c22c103', true);
select pg_temp.ok((select outcome || '/' || source || '/' || credits from public.billing_reserve_voice('c22c1003-0c22-4c22-8c22-c22c0c22c103', 150, 'chk-m-voice-34')) = 'reserved/credits/1',
  'con autorización: 1 crédito por nota');
-- Fotos y vídeos NO se ven afectados por la autorización de voz: siguen pidiendo confirmación.
select pg_temp.ok((select outcome from public.billing_reserve('c22c1003-0c22-4c22-8c22-c22c0c22c103', 'photo', 'chk-m-photo-1', false)) = 'confirmation_required'
  and (select outcome from public.billing_reserve('c22c1003-0c22-4c22-8c22-c22c0c22c103', 'video_5s', 'chk-m-video-1', false)) = 'confirmation_required',
  'la autorización de voz no sirve para fotos ni vídeos (siguen pidiendo confirmación)');
