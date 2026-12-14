-- Bloque C (migración 0022): notas de voz con cuota Premium y créditos autorizados una vez, caducidad de reservas de
-- foto y audio, y contenido entregado que se cobra aunque el primer cobro falle. Sin cambios de precios ni límites.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;

-- P: Premium · B: Basic con 5 créditos · T: prueba gratuita con 3 créditos · Z: prueba gratuita sin créditos
insert into auth.users (id, email, email_confirmed_at) values
  ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 'voice-premium@test.local', now()),
  ('b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2', 'voice-basic@test.local', now()),
  ('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3', 'voice-trial@test.local', now()),
  ('d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4', 'voice-zero@test.local', now());
select public.billing_ensure_user(u) from (values ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'::uuid), ('b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2'),
  ('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3'), ('d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4')) v(u);
insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end) values
  ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 'premium', 'active', now() - interval '1 day', now() + interval '29 days'),
  ('b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2', 'basic', 'active', now() - interval '1 day', now() + interval '29 days');
select public.billing_log('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 'purchase', 10, 0, 'saldo de prueba');
select public.billing_log('b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2', 'purchase', 5, 0, 'saldo de prueba');
select public.billing_log('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3', 'purchase', 3, 0, 'saldo de prueba');
insert into public.characters (id, user_id, name, appearance, age, portrait_path) values
  ('a1a1a1a1-0000-4000-8000-000000000001', 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 'Lucy', 'Mujer morena', 30, 'p.webp');
insert into public.conversations (id, user_id, character_id) values
  ('a1a1a1a1-0000-4000-8000-000000000002', 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 'a1a1a1a1-0000-4000-8000-000000000001');

create temp table k (step text, outcome text, hold uuid, source text, credits int, kind text, auto boolean);
create or replace function pg_temp.w(u uuid) returns text language sql as $$ select balance || '/' || reserved from public.wallets where user_id = u $$;
create or replace function pg_temp.audio_used(u uuid) returns int language sql as $$
  select coalesce((select used from public.usage_counters where user_id = u and kind = 'audio'), 0) $$;
create or replace function pg_temp.h(s text) returns public.generation_holds language sql as $$ select g.* from public.generation_holds g where g.id = (select hold from k where step = s) $$;

/* ---------------------------------------------------------------- Valores por defecto y permisos */
select pg_temp.ok((select voice_auto_credits from public.wallets where user_id = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1') = false,
  'la autorización de créditos para voz empieza desactivada');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.billing_reserve_voice(uuid,integer,text,uuid)', 'execute')
  and not has_function_privilege('anon', 'public.billing_set_voice_auto(uuid,boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.billing_set_voice_auto(uuid,boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.billing_bind_message(uuid,uuid,uuid)', 'execute')
  and has_function_privilege('service_role', 'public.billing_reserve_voice(uuid,integer,text,uuid)', 'execute'),
  'las funciones nuevas solo las ejecuta el servidor (service_role)');
select pg_temp.ok(not has_column_privilege('authenticated', 'public.wallets', 'voice_auto_credits', 'update'),
  'el navegador no puede cambiar la autorización directamente');

/* ---------------------------------------------------------------- Premium: cuota incluida */
insert into k select 'P1', * from public.billing_reserve_voice('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 180, 'voice-p-0001', 'a1a1a1a1-0000-4000-8000-0000000000a1');
select pg_temp.ok((select outcome = 'reserved' and source = 'plan' and kind = 'audio' and credits = 0 from k where step = 'P1')
  and pg_temp.audio_used('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1') = 1 and pg_temp.w('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1') = '10/0',
  'Premium: nota normal con la cuota incluida (sin créditos)');
select pg_temp.ok((pg_temp.h('P1')).pending_message_id = 'a1a1a1a1-0000-4000-8000-0000000000a1'
  and (pg_temp.h('P1')).expires_at between now() + interval '4 min' and now() + interval '6 min',
  'la reserva anota el mensaje que va a entregar y caduca a los 5 minutos');
insert into k select 'P2', * from public.billing_reserve_voice('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 600, 'voice-p-0002');
select pg_temp.ok((select outcome = 'reserved' and source = 'plan' and kind = 'audio' from k where step = 'P2')
  and pg_temp.audio_used('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1') = 2,
  'Premium: nota de 600 caracteres: formato único, 1 nota de la cuota, sin créditos (0025)');
insert into k select 'P1b', * from public.billing_reserve_voice('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 180, 'voice-p-0001');
select pg_temp.ok((select outcome from k where step = 'P1b') = 'in_progress' and pg_temp.audio_used('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1') = 2,
  'la misma clave mientras se genera: in_progress, sin otra reserva');
select public.billing_release('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', (select hold from k where step = 'P2'));
select pg_temp.ok(pg_temp.audio_used('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1') = 1, 'fallo del audio: la nota vuelve a la cuota');
select public.billing_capture('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', (select hold from k where step = 'P1'));
insert into k select 'P1c', * from public.billing_reserve_voice('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 180, 'voice-p-0001');
select pg_temp.ok((select outcome from k where step = 'P1c') = 'completed' and pg_temp.audio_used('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1') = 1,
  'reintento de una nota ya entregada: completed, sin volver a contarla');

/* ---------------------------------------------------------------- Premium: cuota agotada → créditos */
update public.usage_counters set used = 30 where user_id = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1' and kind = 'audio';
insert into k select 'P3', * from public.billing_reserve_voice('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 180, 'voice-p-0003');
select pg_temp.ok((select outcome = 'confirmation_required' and credits = 1 and hold is null and auto = false from k where step = 'P3')
  and pg_temp.w('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1') = '10/0',
  'cuota agotada y sin autorización: no se usa ningún crédito (confirmation_required)');
select public.billing_set_voice_auto('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', true);
select pg_temp.ok((select voice_auto_credits and voice_auto_updated_at is not null from public.wallets where user_id = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'),
  'autorización guardada en el servidor con su fecha');
insert into k select 'P4', * from public.billing_reserve_voice('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 180, 'voice-p-0004');
insert into k select 'P5', * from public.billing_reserve_voice('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 900, 'voice-p-0005');
select pg_temp.ok((select outcome = 'reserved' and source = 'credits' and credits = 1 and kind = 'audio' and auto from k where step = 'P4')
  and (select outcome = 'reserved' and source = 'credits' and credits = 1 and kind = 'audio' from k where step = 'P5')
  and pg_temp.w('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1') = '10/2' and pg_temp.audio_used('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1') = 30,
  'con autorización: 1 crédito por nota, también con 900 caracteres (formato único), sin confirmar cada nota; la cuota no pasa de 30');
select public.billing_capture('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', (select hold from k where step = 'P4'));
select public.billing_release('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', (select hold from k where step = 'P5'));
select pg_temp.ok(pg_temp.w('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1') = '9/0',
  'saldo exacto: entregada → −1; fallida → se devuelve su crédito');
select pg_temp.ok((select count(*) from public.wallet_ledger where user_id = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1' and entry_type = 'capture' and description = 'Consumo: audio') = 1,
  'el movimiento del consumo queda registrado una vez');
select public.billing_set_voice_auto('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', false);
insert into k select 'P6', * from public.billing_reserve_voice('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 180, 'voice-p-0006');
select pg_temp.ok((select outcome from k where step = 'P6') = 'confirmation_required' and pg_temp.w('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1') = '9/0',
  'desactivada la autorización: ya no se usan créditos');

/* ---------------------------------------------------------------- Basic, prueba gratuita y sin saldo */
insert into k select 'B1', * from public.billing_reserve_voice('b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2', 180, 'voice-b-0001');
select pg_temp.ok((select outcome = 'reserved' and source = 'plan' from k where step = 'B1') and pg_temp.audio_used('b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2') = 1,
  'Basic incluye 10 notas de voz al mes (0025): la nota sale de la cuota');
select public.billing_release('b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2', (select hold from k where step = 'B1'));
update public.usage_counters set used = 10 where user_id = 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2' and kind = 'audio';
insert into k select 'B1b', * from public.billing_reserve_voice('b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2', 180, 'voice-b-0001b');
select pg_temp.ok((select outcome from k where step = 'B1b') = 'confirmation_required' and pg_temp.audio_used('b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2') = 10,
  'Basic con las 10 agotadas: sin autorización no se usa ningún crédito');
select public.billing_set_voice_auto('b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2', true);
insert into k select 'B2', * from public.billing_reserve_voice('b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2', 180, 'voice-b-0002');
select pg_temp.ok((select outcome = 'reserved' and source = 'credits' and credits = 1 from k where step = 'B2'),
  'Basic con autorización: la nota se paga con 1 crédito');
select public.billing_set_voice_auto('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3', true);
insert into k select 'T1', * from public.billing_reserve_voice('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3', 700, 'voice-t-0001');
insert into k select 'T2', * from public.billing_reserve_voice('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3', 700, 'voice-t-0002');
insert into k select 'T3', * from public.billing_reserve_voice('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3', 700, 'voice-t-0003');
insert into k select 'T4', * from public.billing_reserve_voice('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3', 700, 'voice-t-0004');
select pg_temp.ok((select outcome = 'reserved' and credits = 1 from k where step = 'T1') and (select outcome = 'reserved' and credits = 1 from k where step = 'T2')
  and (select outcome = 'reserved' and credits = 1 from k where step = 'T3') and (select outcome from k where step = 'T4') = 'insufficient_credits'
  and pg_temp.w('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3') = '3/3',
  'prueba gratuita con 3 créditos: 3 notas de 1 crédito (formato único); la cuarta no, nunca saldo negativo');
-- La tercera falla: se libera su crédito (deja 1 disponible, como antes de 0025, para las pruebas de foto de abajo).
select public.billing_release('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3', (select hold from k where step = 'T3'));
insert into k select 'Z1', * from public.billing_reserve_voice('d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4', 50, 'voice-z-0001');
select pg_temp.ok((select outcome from k where step = 'Z1') = 'insufficient_credits' and (select count(*) from public.generation_holds where user_id = 'd4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4') = 0,
  'sin cuota ni créditos: insufficient_credits y ninguna reserva');
select pg_temp.ok((select count(*) from public.trial_state where user_id = 'd4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4' and visible_photos_used = 0 and blurred_photos_used = 0) = 1,
  'una nota de voz nunca gasta fotos de la prueba gratuita');

/* ---------------------------------------------------------------- Caducidad y entrega con cobro fallido */
-- Audio caducado sin mensaje guardado: se libera (no se entregó nada).
update public.generation_holds set expires_at = now() - interval '1 min' where id = (select hold from k where step = 'B2');
-- Audio caducado cuyo mensaje SÍ se guardó (el cobro falló): se cobra.
select public.billing_set_voice_auto('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', true);
insert into k select 'P7', * from public.billing_reserve_voice('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 180, 'voice-p-0007', 'a1a1a1a1-0000-4000-8000-0000000000a7');
insert into public.messages (id, conversation_id, role, kind, content) values
  ('a1a1a1a1-0000-4000-8000-0000000000a7', 'a1a1a1a1-0000-4000-8000-000000000002', 'assistant', 'text', 'Hola');
update public.generation_holds set expires_at = now() - interval '1 min' where id = (select hold from k where step = 'P7');
-- Foto: también caduca ahora; con su mensaje anotado y guardado, se cobra.
update public.trial_state set visible_photos_used = 1, blurred_photos_used = 3 where user_id = 'c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3';
create temp table f (outcome text, hold uuid, source text, credits int, locked boolean);
insert into f select * from public.billing_reserve('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3', 'photo', 'photo-t-0001', true);
select pg_temp.ok((select g.expires_at between now() + interval '9 min' and now() + interval '11 min' from public.generation_holds g where g.id = (select hold from f)),
  'las reservas de foto caducan a los 10 minutos (antes no caducaban)');
select pg_temp.ok(public.billing_bind_message('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3', (select hold from f), 'c3c3c3c3-0000-4000-8000-0000000000f1') = 'bound',
  'la foto anota su mensaje antes de guardarlo');
update public.generation_holds set expires_at = now() - interval '1 min' where id = (select hold from f);
create temp table x as select * from public.billing_expire_holds(null, 50);
select pg_temp.ok((select outcome from x where hold_id = (select hold from k where step = 'B2')) = 'released'
  and pg_temp.w('b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2') = '5/0',
  'audio caducado sin entregar: se libera (Basic vuelve a 5/0)');
select pg_temp.ok((select outcome from x where hold_id = (select hold from k where step = 'P7')) = 'captured'
  and (pg_temp.h('P7')).message_id = 'a1a1a1a1-0000-4000-8000-0000000000a7' and (pg_temp.h('P7')).settle_reason = 'delivered'
  and pg_temp.w('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1') = '8/0',
  'audio caducado que SÍ se entregó: se cobra una vez (9 → 8), nunca gratis');
select pg_temp.ok((select outcome from x where hold_id = (select hold from f)) = 'released'
  and pg_temp.w('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3') = '3/2',
  'foto caducada cuyo mensaje no existe: se libera (créditos devueltos)');
create temp table x2 as select * from public.billing_expire_holds(null, 50);
select pg_temp.ok(not exists (select 1 from x2 where outcome in ('released', 'captured') and hold_id in (select hold_id from x)),
  'segunda pasada: nada se cobra ni se libera dos veces');
select pg_temp.ok((select outcome from x where hold_id = (select hold from k where step = 'T1')) is null
  and (pg_temp.h('T1')).status = 'reserved', 'una reserva vigente no se toca');

/* ---------------------------------------------------------------- Errores */
do $$ begin
  perform public.billing_reserve_voice('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 0, 'voice-p-0099');
  raise exception 'FAIL: longitud 0 aceptada';
exception when others then
  if sqlerrm not like '%invalid_length%' then raise; end if;
  raise warning 'PASS: una nota sin texto no se reserva';
end $$;
do $$ declare v record; h uuid; begin
  select * into v from public.billing_reserve('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 'video_5s', 'video-p-0001', true);
  perform public.billing_bind_message('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', v.hold_id, gen_random_uuid());
  raise exception 'FAIL: vídeo aceptado en bind';
exception when others then
  if sqlerrm not like '%not_supported%' then raise; end if;
  raise warning 'PASS: el vídeo sigue su propio cobro (0017): billing_bind_message lo rechaza';
end $$;
do $$ begin
  perform public.billing_bind_message('b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2', (select hold from k where step = 'P4'), gen_random_uuid());
  raise exception 'FAIL: reserva ajena aceptada';
exception when others then
  if sqlerrm not like '%hold_not_found%' then raise; end if;
  raise warning 'PASS: no se puede anotar un mensaje en la reserva de otro usuario';
end $$;
