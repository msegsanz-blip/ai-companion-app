-- Claves de petición de un solo uso (migración 0015) y vídeos con cobro: una clave usada nunca autoriza otra
-- generación gratis; el cobro sigue siendo único y las reservas fallidas se liberan.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;

insert into auth.users (id, email, email_confirmed_at) values
  ('51515151-5151-4515-8515-515151515151', 'keys@test.local', now()),
  ('52525252-5252-4525-8525-525252525252', 'video-premium@test.local', now()),
  ('53535353-5353-4535-8535-535353535353', 'video-credits@test.local', now());
select public.billing_ensure_user(u) from (values ('51515151-5151-4515-8515-515151515151'::uuid), ('52525252-5252-4525-8525-525252525252'), ('53535353-5353-4535-8535-535353535353')) v(u);
-- Sin prueba gratuita disponible y con 20 créditos: cada foto cuesta 1 crédito (con confirmación).
update public.trial_state set visible_photos_used = 1, blurred_photos_used = 3 where user_id = '51515151-5151-4515-8515-515151515151';
select public.billing_log('51515151-5151-4515-8515-515151515151', 'purchase', 20, 0, 'saldo de prueba');
insert into public.characters (id, user_id, name, appearance, age, portrait_path) values
  ('51515151-0000-4000-8000-000000000001', '51515151-5151-4515-8515-515151515151', 'Lucy', 'Mujer morena de ojos verdes', 30, 'p.webp');
insert into public.conversations (id, user_id, character_id) values
  ('51515151-0000-4000-8000-000000000002', '51515151-5151-4515-8515-515151515151', '51515151-0000-4000-8000-000000000001');
insert into public.messages (id, conversation_id, role, kind, content) values
  ('51515151-0000-4000-8000-000000000003', '51515151-0000-4000-8000-000000000002', 'assistant', 'image', 'En la cocina');

create temp table k (step text, outcome text, hold uuid, source text, credits int, locked boolean);
create or replace function pg_temp.w(u uuid) returns text language sql as $$ select balance || '/' || reserved from public.wallets where user_id = u $$;

/* --------------------------------------------------------------- Foto con créditos */
insert into k select 'K1', * from public.billing_reserve('51515151-5151-4515-8515-515151515151', 'photo', 'key-photo-0001', true);
select pg_temp.ok((select outcome = 'reserved' and source = 'credits' and credits = 1 from k where step = 'K1') and pg_temp.w('51515151-5151-4515-8515-515151515151') = '20/1', 'clave nueva: reserva 1 crédito (saldo 20, reservado 1)');
insert into k select 'K1b', * from public.billing_reserve('51515151-5151-4515-8515-515151515151', 'photo', 'key-photo-0001', true);
select pg_temp.ok((select outcome = 'in_progress' and hold = (select hold from k where step = 'K1') from k where step = 'K1b') and pg_temp.w('51515151-5151-4515-8515-515151515151') = '20/1', 'misma clave mientras se genera: in_progress (no autoriza otra generación ni reserva más)');
select public.billing_capture('51515151-5151-4515-8515-515151515151', (select hold from k where step = 'K1'), null, '51515151-0000-4000-8000-000000000003');
select pg_temp.ok(pg_temp.w('51515151-5151-4515-8515-515151515151') = '19/0', 'entregada: se cobra exactamente 1 crédito');
select pg_temp.ok((select message_id = '51515151-0000-4000-8000-000000000003' from public.generation_holds where id = (select hold from k where step = 'K1')), 'la reserva cobrada guarda el mensaje entregado');
insert into k select 'K1c', * from public.billing_reserve('51515151-5151-4515-8515-515151515151', 'photo', 'key-photo-0001', true);
select pg_temp.ok((select outcome = 'completed' from k where step = 'K1c') and pg_temp.w('51515151-5151-4515-8515-515151515151') = '19/0', 'misma clave ya cobrada: completed (se recupera, no se genera ni se cobra otra vez)');
select pg_temp.ok(public.billing_capture('51515151-5151-4515-8515-515151515151', (select hold from k where step = 'K1')) = 'captured' and pg_temp.w('51515151-5151-4515-8515-515151515151') = '19/0', 'confirmar otra vez la misma reserva no cobra de nuevo');

/* ------------------------------------------------------------- Reserva liberada */
insert into k select 'K2', * from public.billing_reserve('51515151-5151-4515-8515-515151515151', 'photo', 'key-photo-0002', true);
select public.billing_release('51515151-5151-4515-8515-515151515151', (select hold from k where step = 'K2'));
select pg_temp.ok(pg_temp.w('51515151-5151-4515-8515-515151515151') = '19/0', 'generación fallida: reserva liberada, sin cobro');
insert into k select 'K2b', * from public.billing_reserve('51515151-5151-4515-8515-515151515151', 'photo', 'key-photo-0002', true);
select pg_temp.ok((select outcome = 'released' from k where step = 'K2b') and pg_temp.w('51515151-5151-4515-8515-515151515151') = '19/0', 'misma clave tras un fallo: released (no autoriza una generación gratis)');
insert into k select 'K2c', * from public.billing_reserve('51515151-5151-4515-8515-515151515151', 'photo', 'key-photo-0003', true);
select pg_temp.ok((select outcome = 'reserved' from k where step = 'K2c'), 'una clave nueva sí reserva (el usuario puede volver a pedirla)');
select public.billing_release('51515151-5151-4515-8515-515151515151', (select hold from k where step = 'K2c'));

/* --------------------------------------------------------- Clave de otro tipo */
insert into k select 'K3', * from public.billing_reserve('51515151-5151-4515-8515-515151515151', 'video_5s', 'key-photo-0001', true);
select pg_temp.ok((select outcome = 'key_conflict' from k where step = 'K3') and pg_temp.w('51515151-5151-4515-8515-515151515151') = '19/0', 'clave de foto usada para un vídeo: key_conflict, sin reserva');

/* ---------------------------------------------------- Vídeo: Premium y créditos */
update public.plans set active = true;
insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end)
values ('52525252-5252-4525-8525-525252525252', 'premium', 'active', now() - interval '1 day', now() + interval '29 days');
select public.billing_log('52525252-5252-4525-8525-525252525252', 'purchase', 50, 0, 'saldo de prueba');
insert into k select 'V1', * from public.billing_reserve('52525252-5252-4525-8525-525252525252', 'video_5s', 'key-video-0001', false);
select pg_temp.ok((select outcome = 'reserved' and source = 'plan' and credits = 0 from k where step = 'V1') and pg_temp.w('52525252-5252-4525-8525-525252525252') = '50/0', 'Premium: el vídeo usa primero la prestación mensual, sin tocar los créditos');
select public.billing_release('52525252-5252-4525-8525-525252525252', (select hold from k where step = 'V1'));
select pg_temp.ok((select used = 0 from public.usage_counters where user_id = '52525252-5252-4525-8525-525252525252' and kind = 'video'), 'vídeo fallido con plan: se devuelve la prestación');
do $$ declare i int; begin
  for i in 1..5 loop perform public.billing_capture('52525252-5252-4525-8525-525252525252', (select hold_id from public.billing_reserve('52525252-5252-4525-8525-525252525252', 'video_5s', 'key-video-p' || i, false))); end loop;
end $$;
insert into k select 'V2', * from public.billing_reserve('52525252-5252-4525-8525-525252525252', 'video_5s', 'key-video-0002', false);
select pg_temp.ok((select outcome = 'confirmation_required' and credits = 5 from k where step = 'V2'), 'Premium sin vídeos incluidos: se piden 5 créditos con confirmación');
insert into k select 'V3', * from public.billing_reserve('52525252-5252-4525-8525-525252525252', 'video_5s', 'key-video-0002', true);
select pg_temp.ok((select outcome = 'reserved' and source = 'credits' and credits = 5 from k where step = 'V3') and pg_temp.w('52525252-5252-4525-8525-525252525252') = '50/5', 'confirmado: se reservan 5 créditos con la misma clave');
select public.billing_capture('52525252-5252-4525-8525-525252525252', (select hold from k where step = 'V3'));
select pg_temp.ok(pg_temp.w('52525252-5252-4525-8525-525252525252') = '45/0', 'vídeo entregado: 5 créditos cobrados una sola vez');

insert into k select 'V4', * from public.billing_reserve('53535353-5353-4535-8535-535353535353', 'video_5s', 'key-video-0003', true);
select pg_temp.ok((select outcome = 'insufficient_credits' and credits = 5 from k where step = 'V4'), 'sin plan ni créditos: vídeo no disponible (5 créditos)');
select public.billing_log('53535353-5353-4535-8535-535353535353', 'purchase', 5, 0, 'saldo de prueba');
insert into k select 'V5', * from public.billing_reserve('53535353-5353-4535-8535-535353535353', 'video_5s', 'key-video-0004', true);
select public.billing_release('53535353-5353-4535-8535-535353535353', (select hold from k where step = 'V5'));
select pg_temp.ok(pg_temp.w('53535353-5353-4535-8535-535353535353') = '5/0', 'vídeo fallido con créditos: se devuelven los 5 créditos');
select pg_temp.ok((select not active from public.content_prices where kind = 'video_10s') and (select not active from public.content_prices where kind = 'video_15s'), 'vídeos de 10 y 15 s siguen desactivados');
insert into k select 'V6', * from public.billing_reserve('53535353-5353-4535-8535-535353535353', 'video_10s', 'key-video-0005', true);
select pg_temp.ok((select outcome = 'unavailable' from k where step = 'V6'), 'vídeo de 10 s: no disponible');

/* ------------------------------------------------------------------ Permisos */
set role authenticated; set request.jwt.claim.sub = '51515151-5151-4515-8515-515151515151';
do $$ begin
  perform public.billing_capture('51515151-5151-4515-8515-515151515151', gen_random_uuid(), null, null);
  raise exception 'FAIL: el navegador pudo confirmar un cobro';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede ejecutar billing_capture (sin permiso)';
end $$;
reset role;
