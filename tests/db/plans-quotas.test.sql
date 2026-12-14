-- 0025 · Sistema comercial definitivo: cuotas por plan y periodo (compartidas entre parejas), prueba única por tiempo,
-- medidor de conversación (pausas, esperas de la IA, varios dispositivos), horas adicionales con créditos (bolsa sin
-- caducidad), credits_only, eliminación de parejas en bajadas (retención técnica interna), purga segura, registro de consumo con límites
-- de frecuencia y freno de coste, y permisos (RLS).
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;
create or replace function pg_temp.mk(u uuid, n text) returns text language sql as $$
  select public.partner_create(u, gen_random_uuid(), n, 'Descripción física de ' || n, 30, u || '/' || n || '/portrait.webp', 'f-calida')
$$;
create or replace function pg_temp.pid(u uuid, n text) returns uuid language sql as $$ select id from public.characters where user_id = u and name = n $$;
create or replace function pg_temp.w(u uuid) returns text language sql as $$ select balance || '/' || reserved from public.wallets where user_id = u $$;
-- Simula que el último evento fue hace s segundos (el medidor usa la hora real del servidor).
create or replace function pg_temp.ago(u uuid, s int) returns void language sql as $$
  update public.chat_time set last_event_at = clock_timestamp() - make_interval(secs => s) where user_id = u $$;
create or replace function pg_temp.sub(u uuid, p text, st text default 'active') returns void language sql as $$
  insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end)
  values (u, p, st, now() - interval '1 day', now() + interval '29 days')
  on conflict (user_id) do update set plan_id = excluded.plan_id, status = excluded.status
$$;

\set T '''f0f0f0f0-0000-4f0f-8f0f-000000000001'''
\set B '''f0f0f0f0-0000-4f0f-8f0f-000000000002'''
\set P '''f0f0f0f0-0000-4f0f-8f0f-000000000003'''
\set X '''f0f0f0f0-0000-4f0f-8f0f-000000000004'''
\set L '''f0f0f0f0-0000-4f0f-8f0f-000000000005'''
insert into auth.users (id, email) values (:T, 'pq-trial@t.local'), (:B, 'pq-basic@t.local'), (:P, 'pq-premium@t.local'), (:X, 'pq-ex@t.local'), (:L, 'pq-legacy@t.local');
select public.billing_ensure_user(u) from unnest(array[:T, :B, :P, :X, :L]::uuid[]) u;
select pg_temp.sub(:B, 'basic'); select pg_temp.sub(:P, 'premium');
select pg_temp.sub(:X, 'premium', 'canceled');

/* ------------------------------------------------------------------------------ Catálogo */
select pg_temp.ok((select monthly_chat_seconds = 72000 and monthly_photos = 30 and monthly_audio = 10 and monthly_videos = 1 and max_partners = 2 and price_cents = 999 from public.plans where id = 'basic'),
  'Basic: 20 h, 30 imágenes, 10 notas de voz, 1 vídeo, 2 parejas, 9,99 €');
select pg_temp.ok((select monthly_chat_seconds = 180000 and monthly_photos = 60 and monthly_audio = 30 and monthly_videos = 5 and max_partners = 3 and price_cents = 1999 from public.plans where id = 'premium'),
  'Premium: 50 h, 60 imágenes, 30 notas de voz, 5 vídeos, 3 parejas, 19,99 €');
select pg_temp.ok((select string_agg(id || ':' || price_cents || ':' || credits, ',' order by sort) from public.credit_packs) = 'pack_10:1000:50,pack_20:2000:110,pack_50:5000:300',
  'packs de créditos sin cambios (10 € = 50, 20 € = 110, 50 € = 300)');
select pg_temp.ok((select string_agg(kind || ':' || credits, ',' order by kind) from public.content_prices where active) = 'audio:1,chat_hour:2,photo:1,video_5s:5',
  'tarifas: hora adicional 2, imagen 1, nota de voz 1 (formato único), vídeo de 5 s 5');
select pg_temp.ok(public.billing_setting_int('trial.chat_seconds') = 1800 and public.billing_setting_int('trial.visible_photos') = 1 and public.billing_setting_int('trial.blurred_photos') = 3,
  'prueba: 30 min, 1 imagen gratis y 3 difuminadas (sin cambios)');

/* -------------------------------------------------------------------------- Situación de la cuenta */
select pg_temp.ok((select state || '/' || partner_allowance || '/' || partner_create_max from public.account_entitlement(:T)) = 'trial/1/1', 'cuenta nueva: prueba (1 pareja)');
select pg_temp.ok((select state || '/' || plan_id || '/' || partner_allowance from public.account_entitlement(:B)) = 'plan/basic/2', 'Basic: 2 parejas');
select pg_temp.ok((select state || '/' || partner_allowance || '/' || partner_create_max from public.account_entitlement(:X)) = 'credits_only/1/0',
  'suscripción cancelada: credits_only, 1 pareja con interacción, no crea parejas');
update public.trial_state set trial_closed_at = now() where user_id = :L;
select pg_temp.ok((select state from public.account_entitlement(:L)) = 'credits_only' and not public.trial_available(:L), 'prueba anterior agotada: no hay otra');
update public.subscriptions set status = 'past_due' where user_id = :B;
select pg_temp.ok((select state from public.account_entitlement(:B)) = 'plan', 'impago en reintento (past_due) dentro del periodo: conserva el plan');
update public.subscriptions set status = 'active' where user_id = :B;

/* ---------------------------------------------------------------------------- Medidor de tiempo */
select pg_temp.ok((select outcome || '/' || counted from public.chat_time_tick(:T, 'message')) = 'idle/0', 'primer evento: no hay hueco que contar');
select pg_temp.ago(:T, 10);
select pg_temp.ok((select outcome = 'counted' and counted between 10 and 11 from public.chat_time_tick(:T, 'heartbeat')), 'latido 10 s después: cuenta 10 s');
select pg_temp.ok((select outcome || '/' || counted from public.chat_time_tick(:T, 'heartbeat')) = 'idle/0', 'latido repetido al instante (otra pestaña o reintento): no suma nada');
select pg_temp.ago(:T, 30);
select pg_temp.ok((select outcome || '/' || counted from public.chat_time_tick(:T, 'heartbeat')) = 'idle/0', 'latido tras 30 s sin latidos (segundo plano o inactivo): pausa, no cuenta');
select pg_temp.ago(:T, 45);
select pg_temp.ok((select counted between 45 and 46 from public.chat_time_tick(:T, 'message')), 'mensaje 45 s después (escribiendo): cuenta 45 s');
select pg_temp.ago(:T, 90);
select pg_temp.ok((select outcome || '/' || counted from public.chat_time_tick(:T, 'message')) = 'idle/0', 'mensaje tras 90 s inactivo (más de 60 s): pausa, no cuenta');
select pg_temp.ok((select chat_seconds_used between 55 and 57 from public.trial_state where user_id = :T) and (select included_remaining between 1743 and 1745 from public.chat_time_status(:T)),
  'la prueba descuenta solo el tiempo efectivo (≈55 s de 30 min)');
-- Esperas de la IA: solo cuentan hasta 15 s, y solo si la respuesta se entrega.
select public.chat_ai_begin(:T);
update public.chat_time set busy_since = clock_timestamp() - interval '40 seconds', last_event_at = clock_timestamp() - interval '45 seconds' where user_id = :T;
select pg_temp.ok((select counted between 5 and 6 from public.chat_time_tick(:T, 'heartbeat')), 'latido durante una espera de la IA: cuenta hasta el inicio de la espera, no la espera');
select pg_temp.ok((select counted between 15 and 16 from public.chat_time_tick(:T, 'message')), 'respuesta entregada tras 40 s de espera: solo cuentan 15 s');
select public.chat_ai_end(:T);
drop table if exists r; create temp table r as select * from public.chat_time_tick(:T, 'heartbeat');
select pg_temp.ok((select outcome || '/' || counted from r) = 'idle/0' and (select busy_since is null from public.chat_time where user_id = :T),
  'al terminar la IA, el exceso de espera no se cuenta');
update public.chat_time set busy_since = clock_timestamp() - interval '200 seconds', last_event_at = clock_timestamp() - interval '10 seconds' where user_id = :T;
drop table if exists r; create temp table r as select * from public.chat_time_tick(:T, 'heartbeat');
select pg_temp.ok((select counted from r) = 0 and (select busy_since is null from public.chat_time where user_id = :T),
  'espera abandonada (proceso caído): se cierra sin contar tiempo');
-- Petición fallida: su espera no cuenta, ni con latidos durante la espera ni después.
select public.chat_ai_begin(:T);
update public.chat_time set busy_since = clock_timestamp() - interval '12 seconds', last_event_at = clock_timestamp() - interval '12 seconds' where user_id = :T;
select pg_temp.ok((select counted from public.chat_time_tick(:T, 'heartbeat')) = 0, 'latido durante la espera de una petición: 0 s');
select public.chat_ai_abort(:T);
drop table if exists r; create temp table r as select * from public.chat_time_tick(:T, 'heartbeat');
select pg_temp.ok((select counted from r) = 0 and (select busy_since is null from public.chat_time where user_id = :T), 'petición fallida: su espera no consume tiempo');
-- Agotamiento de la prueba.
update public.trial_state set chat_seconds_used = 1795 where user_id = :T;
select pg_temp.ago(:T, 10);
select pg_temp.ok((select outcome || '/' || counted || '/' || included_remaining from public.chat_time_tick(:T, 'heartbeat')) = 'counted/5/0', 'al final de la prueba se descuenta solo lo que queda (5 s)');
select pg_temp.ago(:T, 5);
select pg_temp.ok((select outcome from public.chat_time_tick(:T, 'message')) = 'exhausted', 'prueba agotada: el siguiente mensaje no se envía (exhausted)');
select pg_temp.ok((select chat_seconds_used from public.trial_state where user_id = :T) = 1800, 'nunca se pasa de 30 min');
select pg_temp.ok(public.trial_available(:T) and (select state from public.account_entitlement(:T)) = 'trial', 'agotar el tiempo no cambia la situación (sigue siendo su prueba, sin prueba nueva)');

/* ------------------------------------------------------------- Horas adicionales con créditos */
select pg_temp.ok((select outcome from public.chat_buy_hour(:T, 'hour-t-0001', true)) = 'insufficient_credits', 'sin créditos no se compra una hora');
select public.billing_log(:T, 'purchase', 5, 0, 'pack de prueba');
select pg_temp.ok((select outcome || '/' || credits from public.chat_buy_hour(:T, 'hour-t-0001', false)) = 'confirmation_required/2' and pg_temp.w(:T) = '5/0',
  'sin confirmación expresa no se gasta ningún crédito');
select pg_temp.ok((select outcome || '/' || credits || '/' || extra_remaining from public.chat_buy_hour(:T, 'hour-t-0001', true)) = 'purchased/2/3600' and pg_temp.w(:T) = '3/0',
  'comprar 1 hora: 2 créditos y 3.600 s en la bolsa adicional');
select pg_temp.ok((select outcome from public.chat_buy_hour(:T, 'hour-t-0001', true)) = 'completed' and pg_temp.w(:T) = '3/0', 'reintento con la misma clave: no se cobra otra vez');
select pg_temp.ok((select count(*) from public.wallet_ledger where user_id = :T and entry_type = 'spend' and balance_delta = -2) = 1, 'un único movimiento de 2 créditos en el libro');
select pg_temp.ago(:T, 12);
drop table if exists r; create temp table r as select * from public.chat_time_tick(:T, 'heartbeat');
select pg_temp.ok((select outcome || '/' || counted from r) = 'counted/12' and (select extra_seconds from public.chat_time where user_id = :T) = 3588,
  'agotada la cuota incluida, el tiempo sale de la bolsa adicional');
select pg_temp.ok((select chat_seconds_used from public.trial_state where user_id = :T) = 1800, 'la bolsa adicional no toca la cuota de la prueba (separadas)');
select public.chat_buy_hour(:T, 'hour-t-0002', true);
select pg_temp.ok((select outcome from public.chat_buy_hour(:T, 'hour-t-0003', true)) = 'insufficient_credits' and pg_temp.w(:T) = '1/0' and (select extra_seconds from public.chat_time where user_id = :T) = 7188,
  'dos horas compradas (4 créditos); la tercera no (saldo 1), nunca saldo negativo');
-- Sin suscripción (credits_only) también se usan.
select public.billing_log(:X, 'purchase', 2, 0, 'pack');
drop table if exists r; create temp table r as select * from public.chat_buy_hour(:X, 'hour-x-0001', true);
select pg_temp.ok((select outcome from r) = 'purchased' and (select total_remaining from public.chat_time_status(:X)) = 3600,
  'sin suscripción: solo tiene la bolsa adicional y puede usarla');
select public.chat_time_tick(:X, 'message'); select pg_temp.ago(:X, 20);
drop table if exists r; create temp table r as select * from public.chat_time_tick(:X, 'message');
select pg_temp.ok((select counted from r) = 20 and (select extra_seconds from public.chat_time where user_id = :X) = 3580, 'credits_only consume de su bolsa adicional');

/* ------------------------------------------------ Plan: periodo, renovación, bolsa sin caducidad */
select public.chat_time_tick(:B, 'message'); select pg_temp.ago(:B, 30);
drop table if exists r; create temp table r as select * from public.chat_time_tick(:B, 'message');
select pg_temp.ok((select counted from r) = 30 and (select used from public.usage_counters where user_id = :B and kind = 'chat_seconds') = 30,
  'Basic: el tiempo se descuenta de las 20 h del periodo');
select public.billing_log(:B, 'purchase', 2, 0, 'pack'); select public.chat_buy_hour(:B, 'hour-b-0001', true);
select pg_temp.ok((select included_remaining || '/' || extra_remaining from public.chat_time_status(:B)) = '71970/3600', 'con plan, la hora comprada queda aparte de la cuota mensual');
update public.subscriptions set current_period_start = now(), current_period_end = now() + interval '30 days' where user_id = :B;
select pg_temp.ok((select included_remaining || '/' || extra_remaining from public.chat_time_status(:B)) = '72000/3600',
  'renovación: la cuota mensual vuelve a 20 h (no acumulable) y la hora comprada NO caduca');
update public.usage_counters set used = 72000 where user_id = :B and kind = 'chat_seconds' and period_start = (select current_period_start from public.subscriptions where user_id = :B);
insert into public.usage_counters (user_id, period_start, kind, used) select :B, current_period_start, 'chat_seconds', 72000 from public.subscriptions where user_id = :B on conflict do nothing;
select pg_temp.ago(:B, 10);
drop table if exists r; create temp table r as select * from public.chat_time_tick(:B, 'heartbeat');
select pg_temp.ok((select counted from r) = 10 and (select extra_seconds from public.chat_time where user_id = :B) = 3590,
  'Basic con las 20 h agotadas sigue con sus horas compradas');

/* --------------------------------------------- Imágenes, voz y vídeo: cuotas compartidas y prueba única */
select pg_temp.ok(pg_temp.mk(:P, 'Ana') = 'created' and pg_temp.mk(:P, 'Bea') = 'created' and pg_temp.mk(:P, 'Cris') = 'created', 'Premium con 3 parejas');
do $$ declare u uuid := 'f0f0f0f0-0000-4f0f-8f0f-000000000003'; i int; r record; begin
  for i in 1..60 loop select * into r from public.billing_reserve(u, 'photo', 'pq-photo-key-' || i); perform public.billing_capture(u, r.hold_id); end loop;
  perform pg_temp.ok((select outcome from public.billing_reserve(u, 'photo', 'pq-photo-61')) = 'insufficient_credits',
    'Premium: 60 imágenes al mes para la cuenta, no 60 por pareja (la 61.ª ya no es de la cuota)');
  for i in 1..5 loop select * into r from public.billing_reserve(u, 'video_5s', 'pq-video-key-' || i); perform public.billing_capture(u, r.hold_id); end loop;
  perform pg_temp.ok((select outcome from public.billing_reserve(u, 'video_5s', 'pq-video-6')) = 'insufficient_credits', 'Premium: 5 vídeos al mes para la cuenta');
end $$;
select pg_temp.ok((select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'usage_counters' and column_name = 'character_id') = 0,
  'los contadores de cuota no tienen dimensión de pareja (compartidos por diseño)');
do $$ declare u uuid := 'f0f0f0f0-0000-4f0f-8f0f-000000000002'; r record; begin
  select * into r from public.billing_reserve(u, 'video_5s', 'pq-bvideo-1');
  perform pg_temp.ok(r.outcome = 'reserved' and r.source = 'plan', 'Basic: 1 vídeo incluido');
  perform public.billing_release(u, r.hold_id);
  perform pg_temp.ok((select outcome from public.billing_reserve(u, 'video_5s', 'pq-bvideo-2')) = 'reserved', 'vídeo fallido: no consume la cuota (se puede volver a pedir)');
  perform pg_temp.ok((select outcome from public.billing_reserve(u, 'video_5s', 'pq-bvideo-3')) = 'insufficient_credits', 'Basic sin créditos: no hay 2.º vídeo');
  perform public.billing_log(u, 'purchase', 5, 0, 'pack');
  perform pg_temp.ok((select outcome || '/' || credits from public.billing_reserve(u, 'video_5s', 'pq-bvideo-4')) = 'confirmation_required/5', 'Basic: el 2.º vídeo pide 5 créditos con confirmación');
end $$;
-- Subida a mitad de periodo: se descuenta lo ya consumido, sin duplicar cuotas.
insert into auth.users (id, email) values ('f0f0f0f0-0000-4f0f-8f0f-000000000006', 'pq-up@t.local');
select public.billing_ensure_user('f0f0f0f0-0000-4f0f-8f0f-000000000006');
select pg_temp.sub('f0f0f0f0-0000-4f0f-8f0f-000000000006', 'basic');
do $$ declare u uuid := 'f0f0f0f0-0000-4f0f-8f0f-000000000006'; i int; r record; n int := 0; begin
  for i in 1..25 loop select * into r from public.billing_reserve(u, 'photo', 'pq-upgrade-' || i); perform public.billing_capture(u, r.hold_id); end loop;
  update public.subscriptions set plan_id = 'premium' where user_id = u;
  for i in 26..100 loop select * into r from public.billing_reserve(u, 'photo', 'pq-upgrade-' || i); exit when r.outcome <> 'reserved'; n := n + 1; perform public.billing_capture(u, r.hold_id); end loop;
  perform pg_temp.ok(n = 35, 'subida Basic → Premium en el mismo periodo: quedan 60 − 25 = 35 imágenes (sin duplicar cuotas)');
end $$;
-- Prueba única: la foto gratis solo con la prueba disponible.
select pg_temp.ok((select outcome || '/' || coalesce(source, '-') from public.billing_reserve(:L, 'photo', 'pq-legacy-photo')) = 'insufficient_credits/-',
  'prueba anterior agotada: no hay imagen gratis ni difuminadas nuevas');
select pg_temp.ok((select outcome || '/' || coalesce(source, '-') from public.billing_reserve(:X, 'photo', 'pq-ex-photo')) = 'insufficient_credits/-',
  'quien tuvo plan no recupera la imagen gratis de la prueba');
insert into auth.users (id, email) values ('f0f0f0f0-0000-4f0f-8f0f-000000000007', 'pq-new@t.local');
select public.billing_ensure_user('f0f0f0f0-0000-4f0f-8f0f-000000000007');
do $$ declare u uuid := 'f0f0f0f0-0000-4f0f-8f0f-000000000007'; r record; begin
  select * into r from public.billing_reserve(u, 'photo', 'pq-new-key-1');
  perform pg_temp.ok(r.outcome = 'reserved' and r.source = 'trial_visible', 'prueba nueva: la 1.ª imagen es gratis');
  perform public.billing_release(u, r.hold_id);
  select * into r from public.billing_reserve(u, 'photo', 'pq-new-key-2');
  perform pg_temp.ok(r.source = 'trial_visible', 'si la generación falla, la imagen gratis no se pierde');
  perform public.billing_capture(u, r.hold_id);
  select * into r from public.billing_reserve(u, 'photo', 'pq-new-key-3');
  perform pg_temp.ok(r.source = 'trial_blurred' and r.locked, 'la 2.ª imagen de la prueba llega difuminada');
end $$;
select pg_temp.ok((select outcome from public.billing_chat_message(:X)) = 'trial_limit' and (select outcome from public.billing_chat_message('f0f0f0f0-0000-4f0f-8f0f-000000000007')) = 'allowed',
  'código desplegado (chat por mensajes): sin prueba disponible no hay mensajes gratis; con prueba, sí');

/* ------------------------------------------------------------- credits_only: una pareja elegida */
select pg_temp.ok(public.partner_can_create(:X) = 'plan_limit', 'credits_only: no se crean parejas');
insert into public.characters (id, user_id, name, appearance, age, portrait_path) values
  (gen_random_uuid(), :X, 'Uno', 'Descripción', 30, 'f0f0f0f0-0000-4f0f-8f0f-000000000004/u.webp'),
  (gen_random_uuid(), :X, 'Dos', 'Descripción', 30, 'f0f0f0f0-0000-4f0f-8f0f-000000000004/d.webp');
select pg_temp.ok(public.partner_interactive(:X, pg_temp.pid(:X, 'Uno')) = 'selection_required' and public.partner_interactive(:X, pg_temp.pid(:X, 'Dos')) = 'selection_required',
  'credits_only con 2 parejas: no se elige ninguna automáticamente');
select pg_temp.ok(public.partners_select(:X, array[pg_temp.pid(:X, 'Uno'), pg_temp.pid(:X, 'Dos')]) = 'too_many', 'credits_only: solo puede elegir 1');
select pg_temp.ok(public.partners_select(:X, array[pg_temp.pid(:X, 'Dos')]) = 'ok', 'credits_only elige 1');
select pg_temp.ok(public.partner_interactive(:X, pg_temp.pid(:X, 'Dos')) = 'active'
  and public.partner_interactive(:X, pg_temp.pid(:X, 'Uno')) = 'not_selected', 'elige Dos: interactúa con ella; Uno se conserva sin interacción');
select pg_temp.sub(:X, 'basic');
select pg_temp.ok(public.partner_interactive(:X, pg_temp.pid(:X, 'Uno')) = 'active' and public.partner_interactive(:X, pg_temp.pid(:X, 'Dos')) = 'active',
  'al contratar un plan compatible se recuperan las dos');
select pg_temp.sub(:X, 'basic', 'canceled');

/* --------------------------------------------- Bajada de plan: selección, eliminación con retención técnica y purga */
select pg_temp.ok((select outcome from public.partner_retention_request(:P, 'basic', array[pg_temp.pid(:P, 'Ana')])) = 'wrong_count', 'hay que elegir exactamente las que permite el plan nuevo');
select pg_temp.ok((select outcome from public.partner_retention_request(:P, 'premium', array[pg_temp.pid(:P, 'Ana')])) = 'not_needed', 'sin parejas de más no hace falta elegir');
select pg_temp.ok((select outcome from public.partner_retention_request(:P, 'basic', array[pg_temp.pid(:P, 'Ana'), pg_temp.pid(:B, 'x')])) = 'not_found', 'no se pueden conservar parejas ajenas o inexistentes');
create temp table rq as select * from public.partner_retention_request(:P, 'basic', array[pg_temp.pid(:P, 'Ana'), pg_temp.pid(:P, 'Bea')]);
select pg_temp.ok((select outcome from rq) = 'pending' and (select count(*) from public.characters where user_id = :P and deleted_at is null) = 3, 'selección registrada: nada cambia todavía');
select pg_temp.ok((select outcome from public.partner_retention_apply(:P, (select request_id from rq))) = 'not_confirmed', 'sin confirmar (Stripe aún no aceptó): no se aplica');
select pg_temp.ok(public.partner_retention_confirm(:P, (select request_id from rq), 'sub_sched_test_1') = 'confirmed', 'Stripe acepta programar la bajada');
select pg_temp.ok((select outcome from public.partner_retention_apply(:P, (select request_id from rq))) = 'not_effective' and (select count(*) from public.characters where user_id = :P and deleted_at is null) = 3,
  'webhook antes de que la bajada sea efectiva: no se retira nada (sigue en Premium)');
select pg_temp.sub(:P, 'premium', 'canceled');
select pg_temp.ok((select outcome from public.partner_retention_apply(:P, (select request_id from rq))) = 'not_effective', 'cancelación o impago: nunca se retira ninguna pareja');
select pg_temp.sub(:P, 'basic');
create temp table ap as select * from public.partner_retention_apply(:P, (select request_id from rq));
select pg_temp.ok((select outcome || '/' || retired from ap) = 'applied/1', 'bajada efectiva: se retira solo la no elegida');
select pg_temp.ok((select deleted_at is not null from public.characters where id = pg_temp.pid(:P, 'Cris')) and exists (select 1 from public.conversations where character_id = pg_temp.pid(:P, 'Cris')),
  'retención técnica: la fila oculta conserva sus datos hasta la purga (solo protección operativa)');
select pg_temp.ok((select outcome || '/' || retired from public.partner_retention_apply(:P, (select request_id from rq))) = 'already_applied/1', 'webhook duplicado: idempotente');
select pg_temp.ok(public.partner_interactive(:P, pg_temp.pid(:P, 'Ana')) = 'active' and public.partner_interactive(:P, pg_temp.pid(:P, 'Cris')) = 'not_found'
  and (select held from public.partners_state(:P)) = 2, 'las conservadas quedan activas; la retirada no cuenta ni se puede usar');
select pg_temp.ok(public.partner_retention_cancel(:P, (select request_id from rq), 'tarde') = 'not_found', 'una bajada aplicada no se puede «cancelar» por error');
select pg_temp.ok((select count(*) from public.partner_purge_due(100) where character_id = pg_temp.pid(:P, 'Cris')) = 0 and public.partner_purge(:P, pg_temp.pid(:P, 'Cris')) = 'not_due',
  'antes de 7 días no se purga');
select pg_temp.ok(public.partner_restore(:P, pg_temp.pid(:P, 'Cris')) = 'restored', 'restaurar');
select pg_temp.ok((select held from public.partners_state(:P)) = 3
  and public.partner_interactive(:P, pg_temp.pid(:P, 'Cris')) = 'not_selected'
  and public.partner_interactive(:P, pg_temp.pid(:P, 'Ana')) = 'active' and public.partner_interactive(:P, pg_temp.pid(:P, 'Bea')) = 'active',
  'restauración operativa interna (solo servicio): vuelve con todo; las elegidas siguen activas (sin bloqueo)');
update public.characters set deleted_at = now() - interval '8 days', deleted_by_request = (select request_id from rq) where id = pg_temp.pid(:P, 'Cris');
insert into storage.objects (bucket_id, name) values ('media', 'f0f0f0f0-0000-4f0f-8f0f-000000000003/' || pg_temp.pid(:P, 'Cris') || '/f.webp');
select pg_temp.ok((select count(*) from public.partner_purge_due(100) where character_id = pg_temp.pid(:P, 'Cris')) = 1, 'pasados 7 días aparece para purgar');
select pg_temp.ok(public.partner_purge(:P, pg_temp.pid(:P, 'Cris')) = 'files_remaining', 'purga bloqueada');
select pg_temp.ok(pg_temp.pid(:P, 'Cris') is not null, 'con archivos pendientes no se borra la fila (verificable)');
delete from storage.objects where name like 'f0f0f0f0-0000-4f0f-8f0f-000000000003/%';
select pg_temp.ok(public.partner_storage_residue(:P, pg_temp.pid(:P, 'Cris')) = 0 and public.partner_purge(:P, pg_temp.pid(:P, 'Cris')) = 'purged', 'purga sin residuos');
select pg_temp.ok(pg_temp.pid(:P, 'Cris') is null,
  'sin archivos: purga definitiva');
select pg_temp.ok(public.partner_purge(:P, gen_random_uuid()) = 'not_found' and public.partner_purge(:P, pg_temp.pid(:P, 'Ana')) = 'not_found',
  'purga idempotente y nunca de una pareja no retirada');
-- Cancelar la bajada antes de que sea efectiva: todo se conserva.
select pg_temp.sub(:P, 'premium'); select pg_temp.mk(:P, 'Dani');
create temp table rq2 as select * from public.partner_retention_request(:P, 'basic', array[pg_temp.pid(:P, 'Ana'), pg_temp.pid(:P, 'Bea')]);
create temp table rq3 as select * from public.partner_retention_request(:P, 'basic', array[pg_temp.pid(:P, 'Ana'), pg_temp.pid(:P, 'Dani')]);
select pg_temp.ok((select status from public.partner_retention_requests where id = (select request_id from rq2)) = 'superseded', 'una selección nueva sustituye a la anterior (una sola abierta)');
select pg_temp.ok(public.partner_retention_cancel(:P, (select request_id from rq3), 'stripe_rejected') = 'canceled', 'si Stripe rechaza o el usuario cancela, la petición se cierra');
select pg_temp.sub(:P, 'basic');
select pg_temp.ok((select outcome from public.partner_retention_apply(:P, (select request_id from rq3))) = 'not_confirmed' and (select count(*) from public.characters where user_id = :P and deleted_at is null) = 3,
  'una bajada cancelada nunca retira parejas, aunque llegue un webhook tarde');

/* --------------------------------------------------------------------- Registro de consumo */
select pg_temp.ok(public.usage_begin(:B, 'chat_turn', 'turn-b-000001', pg_temp.pid(:B, 'x')) = 'ok' and public.usage_begin(:B, 'chat_turn', 'turn-b-000001') = 'duplicate',
  'cada operación se registra una sola vez por clave');
select pg_temp.ok(public.usage_finish(:B, 'turn-b-000001', 'ok', 'plan', 1, 0, 2500, 60, 0.000537) = 'updated'
  and public.usage_finish(:B, 'turn-b-000001', 'failed') = 'already_final', 'el resultado (tokens y coste) se cierra una sola vez');
select pg_temp.ok((select tokens_in = 2500 and tokens_out = 60 and est_cost_usd = 0.000537 and plan_id = 'basic' and period_start is not null from public.usage_events where idempotency_key = 'turn-b-000001'),
  'registra usuario, plan, periodo, tipo, tokens, coste y resultado');
update public.app_settings set value = '3' where key = 'rate.chat_turn.per_minute';
select public.usage_begin(:B, 'chat_turn', 'turn-b-00000' || i) from generate_series(2, 3) i;
select pg_temp.ok(public.usage_begin(:B, 'chat_turn', 'turn-b-000004') = 'rate_limited', 'límite de frecuencia por minuto');
update public.app_settings set value = '20' where key = 'rate.chat_turn.per_minute';
insert into public.usage_events (user_id, op, outcome, idempotency_key, est_cost_usd) values (:B, 'video', 'ok', 'abuse-cost-1', 5.0);
select pg_temp.ok(public.usage_begin(:B, 'photo', 'photo-b-000001') = 'cost_blocked' and (select blocked from public.usage_cost_status(:B)), 'freno de abuso: 5 $ en 24 h');
update public.usage_events set created_at = now() - interval '25 hours' where idempotency_key = 'abuse-cost-1';
select pg_temp.ok(public.usage_begin(:B, 'photo', 'photo-b-000002') = 'ok', 'pasadas 24 h el freno se levanta solo');
select pg_temp.ok((select not alert from public.usage_cost_status(:P)), 'sin coste anómalo no hay alerta');
insert into public.usage_events (user_id, op, outcome, idempotency_key, est_cost_usd, created_at) values (:T, 'chat_turn', 'ok', 'alert-cost-1', 0.5, now());
select pg_temp.ok((select alert and not blocked from public.usage_cost_status(:T)), 'coste por hora anómalo: alerta, sin bloquear al usuario');

/* ------------------------------------------------------------------------- Permisos (RLS) */
set role authenticated; set request.jwt.claim.sub = 'f0f0f0f0-0000-4f0f-8f0f-000000000002';
select pg_temp.ok((select count(*) from public.usage_events) > 0 and (select count(*) from public.usage_events where user_id <> 'f0f0f0f0-0000-4f0f-8f0f-000000000002') = 0,
  'el usuario lee solo su propio consumo');
do $$ begin
  perform public.chat_buy_hour('f0f0f0f0-0000-4f0f-8f0f-000000000002', 'hack-0000001', true); raise exception 'FAIL: el navegador compró una hora';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede comprar horas ni gastar créditos'; end $$;
do $$ begin
  perform public.chat_time_tick('f0f0f0f0-0000-4f0f-8f0f-000000000002', 'heartbeat'); raise exception 'FAIL: el navegador ejecutó el medidor';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede ejecutar el medidor directamente'; end $$;
do $$ begin
  update public.chat_time set extra_seconds = 999999; raise exception 'FAIL: el navegador cambió su bolsa';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede modificar su tiempo'; end $$;
do $$ begin
  perform public.partner_retention_apply('f0f0f0f0-0000-4f0f-8f0f-000000000002', gen_random_uuid()); raise exception 'FAIL: el navegador aplicó una retirada';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede retirar ni purgar parejas'; end $$;
do $$ begin
  perform public.partner_restore('f0f0f0f0-0000-4f0f-8f0f-000000000002', gen_random_uuid()); raise exception 'FAIL: el navegador restauró una pareja';
exception when insufficient_privilege then raise warning 'PASS: la restauración es solo operativa (el navegador no puede ejecutarla)'; end $$;
do $$ begin
  perform public.partner_purge('f0f0f0f0-0000-4f0f-8f0f-000000000002', gen_random_uuid()); raise exception 'FAIL: el navegador ejecutó la purga';
exception when insufficient_privilege then raise warning 'PASS: la purga es solo interna (el navegador no puede ejecutarla)'; end $$;
reset role;
-- Una pareja retirada deja de verse desde el navegador con su conversación y multimedia.
select pg_temp.sub(:X, 'premium');
create temp table rx as select * from public.partner_retention_request(:X, 'basic', array[pg_temp.pid(:X, 'Uno'), pg_temp.pid(:X, 'Dos')]);
select pg_temp.mk(:X, 'Tres');
drop table rx; create temp table rx as select * from public.partner_retention_request(:X, 'basic', array[pg_temp.pid(:X, 'Uno'), pg_temp.pid(:X, 'Dos')]);
select public.partner_retention_confirm(:X, (select request_id from rx), 'sched_x');
select pg_temp.sub(:X, 'basic');
select public.partner_retention_apply(:X, (select request_id from rx));
insert into public.media_items (user_id, character_id, kind, original_path, locked) values (:X, pg_temp.pid(:X, 'Tres'), 'photo', 'f0f0f0f0-0000-4f0f-8f0f-000000000004/t.webp', false);
set role authenticated; set request.jwt.claim.sub = 'f0f0f0f0-0000-4f0f-8f0f-000000000004';
select pg_temp.ok((select string_agg(name, ',' order by name) from public.characters) = 'Dos,Uno' and (select count(*) from public.conversations) = 0 and (select count(*) from public.media_items) = 0,
  'la pareja retirada no se ve desde el navegador (ni su conversación ni su multimedia)');
reset role;
select pg_temp.ok((select count(*) from public.conversations where character_id = pg_temp.pid(:X, 'Tres')) = 1 and (select count(*) from public.media_items where character_id = pg_temp.pid(:X, 'Tres')) = 1,
  'sus datos siguen en la base (ocultos, no borrados) hasta la purga');

/* ------------------------------------------------------------------- Borrado de cuenta */
delete from auth.users where id = 'f0f0f0f0-0000-4f0f-8f0f-000000000002';
select pg_temp.ok((select sum(n) from public.account_residue('f0f0f0f0-0000-4f0f-8f0f-000000000002')) = 0, 'borrar la cuenta borra también tiempo, consumo, selección y peticiones');
