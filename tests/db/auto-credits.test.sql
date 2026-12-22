-- 0029: «Usar mis créditos automáticamente» (fotos, vídeos y notas de voz). Orden de consumo, permisos existentes,
-- créditos insuficientes, fallos, claves repetidas y ámbito (no aplica a horas ni desbloqueos).
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;

-- N: nuevo, sin plan, 10 créditos · L: tenía la voz autorizada (0022), Basic sin fotos, 10 créditos
-- A: Basic con cuota, 10 créditos · Z: autorización general, 2 créditos
insert into auth.users (id, email, email_confirmed_at) values
  ('e1e1e1e1-0029-4e1e-8e1e-e1e1e1e1e1e1', 'auto-new@test.local', now()),
  ('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', 'auto-legacy@test.local', now()),
  ('e3e3e3e3-0029-4e3e-8e3e-e3e3e3e3e3e3', 'auto-plan@test.local', now()),
  ('e4e4e4e4-0029-4e4e-8e4e-e4e4e4e4e4e4', 'auto-zero@test.local', now());
select public.billing_ensure_user(u) from (values ('e1e1e1e1-0029-4e1e-8e1e-e1e1e1e1e1e1'::uuid), ('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2'),
  ('e3e3e3e3-0029-4e3e-8e3e-e3e3e3e3e3e3'), ('e4e4e4e4-0029-4e4e-8e4e-e4e4e4e4e4e4')) v(u);
insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end) values
  ('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', 'basic', 'active', now() - interval '1 day', now() + interval '29 days'),
  ('e3e3e3e3-0029-4e3e-8e3e-e3e3e3e3e3e3', 'basic', 'active', now() - interval '1 day', now() + interval '29 days');
select public.billing_log(u, 'purchase', n, 0, 'saldo de prueba') from (values ('e1e1e1e1-0029-4e1e-8e1e-e1e1e1e1e1e1'::uuid, 10),
  ('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', 10), ('e3e3e3e3-0029-4e3e-8e3e-e3e3e3e3e3e3', 10), ('e4e4e4e4-0029-4e4e-8e4e-e4e4e4e4e4e4', 2)) v(u, n);
-- L: fotos del plan agotadas y prueba cerrada; voz autorizada con 0022.
insert into public.usage_counters (user_id, period_start, kind, used)
  select 'e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', period_start, 'photo', monthly_photos from public.billing_current_plan('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2');
insert into public.usage_counters (user_id, period_start, kind, used)
  select 'e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', period_start, 'audio', monthly_audio from public.billing_current_plan('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2');
select public.billing_set_voice_auto('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', true);

create temp table k (step text, outcome text, hold uuid, source text, credits int, locked boolean, auto boolean);
create or replace function pg_temp.w(u uuid) returns text language sql as $$ select balance || '/' || reserved from public.wallets where user_id = u $$;
create or replace function pg_temp.flags(u uuid) returns text language sql as $$ select media_auto_credits || '/' || voice_auto_credits from public.wallets where user_id = u $$;
create or replace function pg_temp.holds(u uuid) returns bigint language sql as $$ select count(*) from public.generation_holds where user_id = u $$;

/* ------------------------------------------------------------ Valores por defecto, permisos existentes y privilegios */
select pg_temp.ok(pg_temp.flags('e1e1e1e1-0029-4e1e-8e1e-e1e1e1e1e1e1') = 'false/false', 'usuario nuevo: autorización general y de voz desactivadas');
select pg_temp.ok(pg_temp.flags('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2') = 'false/true', 'usuario con voz autorizada: se conserva SOLO para voz (general desactivada)');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.billing_set_auto_credits(uuid,boolean)', 'execute')
  and not has_function_privilege('anon', 'public.billing_reserve_media(uuid,text,text,boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.billing_reserve_media(uuid,text,text,boolean)', 'execute')
  and has_function_privilege('service_role', 'public.billing_reserve_media(uuid,text,text,boolean)', 'execute'),
  'las funciones nuevas solo las ejecuta el servidor (service_role)');
select pg_temp.ok(not has_column_privilege('authenticated', 'public.wallets', 'media_auto_credits', 'update'),
  'el navegador no puede cambiar la autorización directamente');

/* ------------------------------------------------------------ Permiso solo de voz: fotos y vídeos siguen confirmándose */
insert into k select 'L1', * from public.billing_reserve_media('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', 'photo', 'auto-l-photo-1');
select pg_temp.ok((select outcome = 'confirmation_required' and credits = 1 and hold is null and auto = false from k where step = 'L1')
  and pg_temp.w('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2') = '10/0' and pg_temp.holds('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2') = 0,
  'solo voz: una foto con créditos pide confirmación con su coste exacto (1) y no reserva nada');
select pg_temp.ok((select outcome = 'reserved' and source = 'credits' and credits = 1 from public.billing_reserve_voice('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', 100, 'auto-l-voice-1')),
  'solo voz: la nota de voz se sigue cobrando sin confirmar (permiso de 0022 conservado)');
insert into k select 'L2', * from public.billing_reserve_media('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', 'photo', 'auto-l-photo-2', true);
select pg_temp.ok((select outcome = 'reserved' and source = 'credits' and credits = 1 from k where step = 'L2'),
  'solo voz: con confirmación expresa del coste, la foto se reserva');
select public.billing_release('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', (select hold from k where step = 'L2'));

/* ------------------------------------------------------------ Consentimiento expreso: autorización general */
select pg_temp.ok((select media_enabled and voice_enabled from public.billing_set_auto_credits('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', true)),
  'activarla autoriza fotos, vídeos y voz');
select pg_temp.ok((select media_auto_updated_at is not null from public.wallets where user_id = 'e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2'), 'se guarda cuándo se activó');
insert into k select 'L3', * from public.billing_reserve_media('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', 'photo', 'auto-l-photo-3');
select pg_temp.ok((select outcome = 'reserved' and source = 'credits' and credits = 1 and auto from k where step = 'L3'),
  'con la general: foto con créditos SIN confirmación (cuota del plan agotada)');
select public.billing_capture('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', (select hold from k where step = 'L3'));
select pg_temp.ok(pg_temp.w('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2') = '9/1', 'entregada: se descuenta 1 crédito (10 → 9; 1 retenido por la nota de voz en curso)');
insert into k select 'L3b', * from public.billing_reserve_media('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', 'photo', 'auto-l-photo-3');
select pg_temp.ok((select outcome = 'completed' and hold = (select hold from k where step = 'L3') from k where step = 'L3b')
  and pg_temp.w('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2') = '9/1',
  'la misma clave no cobra dos veces (completed, saldo igual)');

/* ------------------------------------------------------------ Vídeo: fallo de generación libera la reserva */
insert into k select 'V1', * from public.billing_reserve_media('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', 'video_5s', 'auto-l-video-1');
select pg_temp.ok((select outcome = 'reserved' and source = 'plan' and credits = 0 from k where step = 'V1'),
  'primero lo incluido: el vídeo de Basic usa la cuota aunque la autorización esté activada');
select public.billing_release('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', (select hold from k where step = 'V1'));
update public.usage_counters set used = 1 where user_id = 'e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2' and kind = 'video';
insert into k select 'V2', * from public.billing_reserve_media('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', 'video_5s', 'auto-l-video-2');
select pg_temp.ok((select outcome = 'reserved' and source = 'credits' and credits = 5 from k where step = 'V2')
  and pg_temp.w('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2') = '9/6',
  'cuota de vídeo agotada: 5 créditos reservados sin confirmación');
select public.billing_release('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', (select hold from k where step = 'V2'));
select pg_temp.ok(pg_temp.w('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2') = '9/1', 'fallo de generación: reserva liberada, no se descuenta nada');

/* ------------------------------------------------------------ Créditos insuficientes: nunca saldo negativo */
select public.billing_set_auto_credits('e4e4e4e4-0029-4e4e-8e4e-e4e4e4e4e4e4', true);
insert into k select 'Z1', * from public.billing_reserve_media('e4e4e4e4-0029-4e4e-8e4e-e4e4e4e4e4e4', 'video_5s', 'auto-z-video-1');
select pg_temp.ok((select outcome = 'insufficient_credits' and credits = 5 and hold is null from k where step = 'Z1')
  and pg_temp.w('e4e4e4e4-0029-4e4e-8e4e-e4e4e4e4e4e4') = '2/0',
  'autorizada con 2 créditos: vídeo de 5 → insuficiente, sin reserva ni saldo negativo');

/* ------------------------------------------------------------ Plan con cuota: lo incluido antes que los créditos */
select public.billing_set_auto_credits('e3e3e3e3-0029-4e3e-8e3e-e3e3e3e3e3e3', true);
insert into k select 'A1', * from public.billing_reserve_media('e3e3e3e3-0029-4e3e-8e3e-e3e3e3e3e3e3', 'photo', 'auto-a-photo-1');
select pg_temp.ok((select outcome = 'reserved' and source = 'plan' and credits = 0 from k where step = 'A1')
  and pg_temp.w('e3e3e3e3-0029-4e3e-8e3e-e3e3e3e3e3e3') = '10/0',
  'con cuota disponible: la foto usa el plan, ningún crédito');

/* ------------------------------------------------------------ Retirarla en cualquier momento */
select pg_temp.ok((select not media_enabled and not voice_enabled from public.billing_set_auto_credits('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', false)),
  'desactivarla retira fotos, vídeos y voz');
insert into k select 'L4', * from public.billing_reserve_media('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', 'photo', 'auto-l-photo-4');
select pg_temp.ok((select outcome = 'confirmation_required' and credits = 1 from k where step = 'L4'),
  'desactivada: vuelve a pedir confirmación con el coste exacto');
select pg_temp.ok((select outcome = 'confirmation_required' from public.billing_reserve_voice('e2e2e2e2-0029-4e2e-8e2e-e2e2e2e2e2e2', 100, 'auto-l-voice-2')),
  'desactivada: la voz tampoco se cobra sin autorización');

/* ------------------------------------------------------------ Ámbito: ni horas ni desbloqueos ni otros tipos */
select public.billing_set_auto_credits('e1e1e1e1-0029-4e1e-8e1e-e1e1e1e1e1e1', true);
select pg_temp.ok((select outcome = 'confirmation_required' from public.chat_buy_hour('e1e1e1e1-0029-4e1e-8e1e-e1e1e1e1e1e1', 'auto-n-hour-1')),
  'la autorización NO se aplica a las horas de conversación (sigue pidiendo confirmación)');
do $$ begin
  perform public.billing_reserve_media('e1e1e1e1-0029-4e1e-8e1e-e1e1e1e1e1e1', 'chat_hour', 'auto-n-bad-1');
  raise exception 'no debía aceptar chat_hour';
exception when others then
  if sqlerrm <> 'invalid_kind' then raise; end if;
end $$;
select pg_temp.ok(true, 'billing_reserve_media rechaza tipos que no son foto o vídeo');
select pg_temp.ok(not exists (select 1 from public.wallets where balance < 0 or reserved < 0 or reserved > balance), 'ningún saldo negativo ni reserva por encima del saldo');
