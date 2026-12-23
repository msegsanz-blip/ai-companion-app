-- 0030: tarjetas bloqueadas sin generación anticipada; desbloqueo con una pulsación, una sola reserva por intento;
-- prestaciones incluidas antes que créditos; sin gasto automático; fallos que devuelven todo; ámbito y privilegios.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;

-- F: gratuito (prueba) · B: Basic · P: Premium · X: otro usuario
insert into auth.users (id, email, email_confirmed_at) values
  ('f0f0f0f0-0030-4f0f-8f0f-f0f0f0f0f0f0', 'lo-free@test.local', now()),
  ('b0b0b0b0-0030-4b0b-8b0b-b0b0b0b0b0b0', 'lo-basic@test.local', now()),
  ('d0d0d0d0-0030-4d0d-8d0d-d0d0d0d0d0d0', 'lo-premium@test.local', now()),
  ('e0e0e0e0-0030-4e0e-8e0e-e0e0e0e0e0e0', 'lo-other@test.local', now());
select public.billing_ensure_user(u) from (values ('f0f0f0f0-0030-4f0f-8f0f-f0f0f0f0f0f0'::uuid), ('b0b0b0b0-0030-4b0b-8b0b-b0b0b0b0b0b0'),
  ('d0d0d0d0-0030-4d0d-8d0d-d0d0d0d0d0d0'), ('e0e0e0e0-0030-4e0e-8e0e-e0e0e0e0e0e0')) v(u);
insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end) values
  ('b0b0b0b0-0030-4b0b-8b0b-b0b0b0b0b0b0', 'basic', 'active', now() - interval '1 day', now() + interval '29 days'),
  ('d0d0d0d0-0030-4d0d-8d0d-d0d0d0d0d0d0', 'premium', 'active', now() - interval '1 day', now() + interval '29 days');

create temp table ids (k text primary key, v uuid);
do $$
declare u uuid; c uuid; cv uuid; k text;
begin
  foreach k in array array['F', 'B', 'P', 'X'] loop
    u := case k when 'F' then 'f0f0f0f0-0030-4f0f-8f0f-f0f0f0f0f0f0' when 'B' then 'b0b0b0b0-0030-4b0b-8b0b-b0b0b0b0b0b0'
                when 'P' then 'd0d0d0d0-0030-4d0d-8d0d-d0d0d0d0d0d0' else 'e0e0e0e0-0030-4e0e-8e0e-e0e0e0e0e0e0' end;
    insert into public.characters (user_id, name, appearance, age, portrait_path) values (u, 'Lucía', 'Mujer de pelo castaño', 30, u || '/c/p.webp') returning id into c;
    insert into public.conversations (user_id, character_id) values (u, c) returning id into cv;
    insert into ids values ('u' || k, u), ('c' || k, c), ('cv' || k, cv);
  end loop;
end $$;
create or replace function pg_temp.id(k text) returns uuid language sql as $$ select v from ids where ids.k = $1 $$;
create or replace function pg_temp.w(u uuid) returns text language sql as $$ select balance || '/' || reserved from public.wallets where user_id = u $$;
create or replace function pg_temp.holds(u uuid) returns bigint language sql as $$ select count(*) from public.generation_holds where user_id = u $$;
-- Tarjeta bloqueada: mensaje 'locked' de la pareja + oferta.
create or replace function pg_temp.card(k text, kind text, req text) returns uuid language plpgsql as $$
declare m uuid := gen_random_uuid();
begin
  insert into public.messages (id, conversation_id, role, kind, content, status)
  values (m, pg_temp.id('cv' || k), 'assistant', case when kind = 'audio' then 'text' when kind = 'photo' then 'image' else 'video' end, '',
          case when kind = 'audio' then 'ready' else 'locked' end);
  return public.offer_create(pg_temp.id('u' || k), pg_temp.id('c' || k), m, kind, req);
end $$;
create temp table r (step text, outcome text, offer_id uuid, message_id uuid, character_id uuid, kind text, request text, hold_id uuid, source text, credits int, idempotency_key text);

/* ------------------------------------------------------------ Gratuito: nada se genera antes de pagar */
select pg_temp.ok((select outcome = 'reserved' and source = 'trial_visible' from public.billing_reserve_explicit(pg_temp.id('uF'), 'photo', 'lo-f-photo-1')),
  'gratuito: la foto incluida en la prueba se reserva sin créditos');
select pg_temp.ok((select outcome = 'insufficient_credits' and hold_id is null and credits = 1 from public.billing_reserve_explicit(pg_temp.id('uF'), 'photo', 'lo-f-photo-2')),
  'gratuito sin créditos: la segunda foto NO reserva una foto difuminada (insuficiente, sin reserva)');
select pg_temp.ok((select blurred_photos_used = 0 from public.trial_state where user_id = pg_temp.id('uF')), 'gratuito: el contador de fotos difuminadas no se usa');
select public.billing_log(pg_temp.id('uF'), 'purchase', 10, 0, 'saldo de prueba');
select pg_temp.ok((select outcome = 'confirmation_required' and credits = 1 and hold_id is null from public.billing_reserve_explicit(pg_temp.id('uF'), 'photo', 'lo-f-photo-3')),
  'gratuito con créditos: sin pulsación expresa no se reserva nada (coste exacto: 1)');
select pg_temp.ok((select outcome = 'confirmation_required' and credits = 5 from public.billing_reserve_explicit(pg_temp.id('uF'), 'video_5s', 'lo-f-video-1')),
  'gratuito: el vídeo no está incluido (5 créditos con confirmación)');
-- Permisos automáticos antiguos (0022/0029) ACTIVADOS: el código nuevo los ignora.
update public.wallets set voice_auto_credits = true, media_auto_credits = true where user_id = pg_temp.id('uF');
select pg_temp.ok((select outcome = 'confirmation_required' from public.billing_reserve_explicit(pg_temp.id('uF'), 'photo', 'lo-f-photo-4'))
  and (select outcome = 'confirmation_required' and hold_id is null from public.billing_reserve_voice_explicit(pg_temp.id('uF'), 120, 'lo-f-voice-1', null)),
  'con los permisos automáticos antiguos activados, foto y voz siguen pidiendo la pulsación expresa');
select pg_temp.ok(pg_temp.w(pg_temp.id('uF')) = '10/0' and pg_temp.holds(pg_temp.id('uF')) = 1, 'gratuito: saldo intacto y solo la reserva de la foto de prueba');

/* ------------------------------------------------------------ Tarjeta de foto: desbloqueo con una pulsación */
insert into ids values ('oF', pg_temp.card('F', 'photo', 'en la playa al atardecer'));
select pg_temp.ok((select m.status = 'locked' from public.messages m join public.content_offers o on o.message_id = m.id where o.id = pg_temp.id('oF')),
  'la tarjeta se guarda en el historial como mensaje bloqueado, sin contenido');
insert into r select 'F0', * from public.offer_begin(pg_temp.id('uF'), pg_temp.id('oF'), false);
select pg_temp.ok((select outcome = 'confirmation_required' and credits = 1 and hold_id is null from r where step = 'F0')
  and (select status = 'open' from public.content_offers where id = pg_temp.id('oF')), 'sin la pulsación, la tarjeta no reserva créditos');
insert into r select 'F1', * from public.offer_begin(pg_temp.id('uF'), pg_temp.id('oF'), true);
insert into r select 'F2', * from public.offer_begin(pg_temp.id('uF'), pg_temp.id('oF'), true);
select pg_temp.ok((select outcome = 'reserved' and source = 'credits' and credits = 1 and request = 'en la playa al atardecer' and idempotency_key like 'offer-%-1' from r where step = 'F1'),
  'desbloquear: 1 crédito reservado con la escena guardada');
select pg_temp.ok((select outcome = 'in_progress' and hold_id = (select hold_id from r where step = 'F1') from r where step = 'F2') and pg_temp.w(pg_temp.id('uF')) = '10/1',
  'doble pulsación: la segunda ve la misma reserva (un solo cargo)');
-- Falla la generación: se libera y la tarjeta vuelve a estar disponible con otra clave.
select public.billing_release(pg_temp.id('uF'), (select hold_id from r where step = 'F1'));
select public.offer_settle(pg_temp.id('uF'), pg_temp.id('oF'), false);
select pg_temp.ok(pg_temp.w(pg_temp.id('uF')) = '10/0' and (select status = 'open' from public.content_offers where id = pg_temp.id('oF')),
  'fallo de generación: reserva liberada, nada descontado, tarjeta disponible');
insert into r select 'F3', * from public.offer_begin(pg_temp.id('uF'), pg_temp.id('oF'), true);
select pg_temp.ok((select outcome = 'reserved' and idempotency_key like 'offer-%-2' from r where step = 'F3'), 'reintento: nueva clave (la liberada nunca vuelve a servir)');
select public.billing_capture(pg_temp.id('uF'), (select hold_id from r where step = 'F3'), null, (select message_id from r where step = 'F3'));
select public.offer_settle(pg_temp.id('uF'), pg_temp.id('oF'), true);
insert into r select 'F4', * from public.offer_begin(pg_temp.id('uF'), pg_temp.id('oF'), true);
select pg_temp.ok(pg_temp.w(pg_temp.id('uF')) = '9/0' and (select outcome = 'completed' from r where step = 'F4'),
  'entregada: 1 crédito cobrado una sola vez; volver a pulsar no cobra');
-- Reserva caducada mientras «se preparaba»: la tarjeta se puede volver a desbloquear.
insert into ids values ('oF2', pg_temp.card('F', 'photo', 'en el sofá'));
insert into r select 'F5', * from public.offer_begin(pg_temp.id('uF'), pg_temp.id('oF2'), true);
update public.generation_holds set status = 'released', settled_at = now() where id = (select hold_id from r where step = 'F5');
update public.wallets set reserved = reserved - 1 where user_id = pg_temp.id('uF');
insert into r select 'F6', * from public.offer_begin(pg_temp.id('uF'), pg_temp.id('oF2'), true);
select pg_temp.ok((select outcome = 'reserved' and idempotency_key like 'offer-%-2' from r where step = 'F6'), 'reserva caducada: la tarjeta vuelve a estar disponible (sin doble cargo)');
select public.billing_release(pg_temp.id('uF'), (select hold_id from r where step = 'F6'));

/* ------------------------------------------------------------ Otro usuario, privilegios y tipos */
insert into r select 'X1', * from public.offer_begin(pg_temp.id('uX'), pg_temp.id('oF2'), true);
select pg_temp.ok((select outcome = 'not_found' from r where step = 'X1'), 'otro usuario no puede desbloquear una tarjeta ajena');
do $$ begin
  perform public.offer_create(pg_temp.id('uX'), pg_temp.id('cX'), (select message_id from public.content_offers where id = pg_temp.id('oF2')), 'photo', 'x');
  raise exception 'debía fallar';
exception when others then if sqlerrm <> 'not_found' then raise; end if; end $$;
select pg_temp.ok(true, 'no se puede crear una tarjeta sobre un mensaje ajeno');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.offer_begin(uuid,uuid,boolean)', 'execute')
  and not has_function_privilege('anon', 'public.billing_reserve_explicit(uuid,text,text,boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.offer_create(uuid,uuid,uuid,text,text)', 'execute')
  and has_function_privilege('service_role', 'public.offer_begin(uuid,uuid,boolean)', 'execute')
  and not has_table_privilege('authenticated', 'public.content_offers', 'insert')
  and not has_table_privilege('authenticated', 'public.content_offers', 'update'),
  'funciones solo para el servidor; el navegador solo puede leer sus tarjetas');
do $$ begin
  perform public.offer_create(pg_temp.id('uF'), pg_temp.id('cF'), (select message_id from public.content_offers where id = pg_temp.id('oF2')), 'chat_hour', 'x');
  raise exception 'debía fallar';
exception when others then if sqlerrm <> 'invalid_kind' then raise; end if; end $$;
select pg_temp.ok(true, 'las tarjetas solo son de foto, vídeo o nota de voz (no de horas)');

/* ------------------------------------------------------------ Basic y Premium: primero lo incluido */
insert into ids values ('oB', pg_temp.card('B', 'video_5s', 'saludando'));
insert into r select 'B1', * from public.offer_begin(pg_temp.id('uB'), pg_temp.id('oB'), false);
select pg_temp.ok((select outcome = 'reserved' and source = 'plan' and credits = 0 from r where step = 'B1'),
  'Basic con su vídeo incluido: la tarjeta (p. ej. tras cambiar de plan) se recibe con la cuota, sin créditos ni confirmación');
select public.billing_capture(pg_temp.id('uB'), (select hold_id from r where step = 'B1'), null, null);
insert into ids values ('oB2', pg_temp.card('B', 'video_5s', 'bailando'));
insert into r select 'B2', * from public.offer_begin(pg_temp.id('uB'), pg_temp.id('oB2'), true);
select pg_temp.ok((select outcome = 'insufficient_credits' and credits = 5 and hold_id is null from r where step = 'B2') and pg_temp.w(pg_temp.id('uB')) = '0/0',
  'Basic sin vídeos ni créditos: no se permite desbloquear y el saldo no baja de 0');
select public.billing_log(pg_temp.id('uB'), 'purchase', 4, 0, 'saldo');
insert into r select 'B3', * from public.offer_begin(pg_temp.id('uB'), pg_temp.id('oB2'), true);
select pg_temp.ok((select outcome = 'insufficient_credits' from r where step = 'B3') and pg_temp.w(pg_temp.id('uB')) = '4/0', 'créditos inferiores al coste (4 < 5): no se desbloquea');
select public.billing_log(pg_temp.id('uB'), 'purchase', 6, 0, 'compra');
insert into r select 'B4', * from public.offer_begin(pg_temp.id('uB'), pg_temp.id('oB2'), true);
select pg_temp.ok((select outcome = 'reserved' and source = 'credits' and credits = 5 from r where step = 'B4') and pg_temp.w(pg_temp.id('uB')) = '10/5',
  'tras comprar créditos, la misma tarjeta se desbloquea por 5 créditos');
select public.billing_release(pg_temp.id('uB'), (select hold_id from r where step = 'B4'));
select public.offer_settle(pg_temp.id('uB'), pg_temp.id('oB2'), false);
select pg_temp.ok(pg_temp.w(pg_temp.id('uB')) = '10/0', 'vídeo fallido: sin cargo definitivo');

insert into ids values ('oP', pg_temp.card('P', 'audio', ''));
insert into r select 'P1', * from public.offer_begin(pg_temp.id('uP'), pg_temp.id('oP'), false);
select pg_temp.ok((select outcome = 'reserved' and source = 'plan' from r where step = 'P1'), 'Premium: «Escuchar en voz» usa las notas incluidas');
select pg_temp.ok((select outcome = 'reserved' and source = 'plan' from public.billing_reserve_voice_explicit(pg_temp.id('uP'), 80, 'lo-p-voice-1', null)),
  'Premium: la nota de voz pedida usa la cuota sin preguntar');
select pg_temp.ok(not exists (select 1 from public.wallets where balance < 0 or reserved < 0 or reserved > balance), 'ningún saldo negativo ni reservado por encima del saldo');
