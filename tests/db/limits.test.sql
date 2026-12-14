-- Pruebas reales (PostgreSQL): retratos por cuenta, mensajes de la prueba, uso razonable y notas de voz largas.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;
insert into auth.users (id, email) values ('55555555-5555-4555-8555-555555555555', 'limits@test.local');
do $$ declare i int; r text; begin
  for i in 1..5 loop select outcome into r from public.billing_portrait_attempt('55555555-5555-4555-8555-555555555555');
    if r <> 'allowed' then raise exception 'FAIL: retrato % no permitido', i; end if; end loop;
end $$;
select pg_temp.ok((select outcome = 'limit_reached' and used = 5 and max_allowed = 5 from public.billing_portrait_attempt('55555555-5555-4555-8555-555555555555')), 'retratos: 5 permitidos, el sexto se rechaza');
select public.billing_portrait_refund('55555555-5555-4555-8555-555555555555');
select pg_temp.ok((select outcome = 'allowed' from public.billing_portrait_attempt('55555555-5555-4555-8555-555555555555')), 'retrato fallido: se devuelve el intento');
delete from public.characters where user_id = '55555555-5555-4555-8555-555555555555';
select pg_temp.ok((select outcome = 'limit_reached' from public.billing_portrait_attempt('55555555-5555-4555-8555-555555555555')), 'el límite de retratos es por cuenta: borrar la pareja no lo reinicia');
do $$ declare i int; r text; begin
  for i in 1..50 loop select outcome into r from public.billing_chat_message('55555555-5555-4555-8555-555555555555');
    if r <> 'allowed' then raise exception 'FAIL: mensaje % no permitido', i; end if; end loop;
end $$;
select pg_temp.ok((select outcome = 'trial_limit' and used_count = 50 from public.billing_chat_message('55555555-5555-4555-8555-555555555555')), 'prueba gratuita: 50 mensajes y el 51 se bloquea');
select public.billing_chat_refund('55555555-5555-4555-8555-555555555555');
select pg_temp.ok((select outcome = 'allowed' from public.billing_chat_message('55555555-5555-4555-8555-555555555555')), 'respuesta fallida: se devuelve el mensaje');
update public.plans set active = true, chat_daily_fair_use = 2 where id = 'basic';
insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end)
values ('55555555-5555-4555-8555-555555555555', 'basic', 'active', now() - interval '1 day', now() + interval '29 days');
select public.billing_chat_message('55555555-5555-4555-8555-555555555555');
select public.billing_chat_message('55555555-5555-4555-8555-555555555555');
select pg_temp.ok((select outcome = 'fair_use_limit' from public.billing_chat_message('55555555-5555-4555-8555-555555555555')), 'con plan: límite diario de uso razonable configurable');
update public.plans set chat_daily_fair_use = null where id = 'basic';
select pg_temp.ok((select outcome = 'allowed' from public.billing_chat_message('55555555-5555-4555-8555-555555555555')), 'con plan y sin límite configurado: permitido');
-- Nota de voz de formato único (0025): siempre 1 crédito; la tarifa «larga» ya no se ofrece.
update public.subscriptions set status = 'canceled', current_period_end = now() - interval '1 second' where user_id = '55555555-5555-4555-8555-555555555555';
select public.billing_log('55555555-5555-4555-8555-555555555555', 'purchase', 5, 0, 'saldo de prueba');
select pg_temp.ok((select outcome = 'unavailable' from public.billing_reserve('55555555-5555-4555-8555-555555555555', 'audio_long', 'long-audio-0001')), 'la tarifa de nota larga ya no se ofrece (0025)');
select pg_temp.ok((select outcome = 'confirmation_required' and credits = 1 and kind = 'audio' from public.billing_reserve_voice('55555555-5555-4555-8555-555555555555', 1200, 'long-voice-0001')), 'nota de 1.200 caracteres: formato único, 1 crédito (0025)');
select pg_temp.ok((select outcome = 'confirmation_required' and credits = 1 from public.billing_reserve('55555555-5555-4555-8555-555555555555', 'audio', 'short-audio-0001')), 'nota de voz normal: 1 crédito');
set role authenticated; set request.jwt.claim.sub = '55555555-5555-4555-8555-555555555555';
do $$ begin perform public.billing_chat_message('55555555-5555-4555-8555-555555555555'); raise exception 'FAIL: el navegador ejecutó un contador';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede ejecutar los contadores de uso'; end $$;
reset role;
