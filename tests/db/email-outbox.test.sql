-- Pruebas reales (PostgreSQL) de la cola de correos (migración 0026): idempotencia por clave, reserva, reintentos,
-- resultados tardíos, eventos del proveedor, borrado de la dirección guardada, permisos y borrado en cascada.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('ea000000-0000-4000-8000-000000000001', 'mail1@test.local', now(), '{"providers":["email"]}'),
  ('ea000000-0000-4000-8000-000000000002', 'mail2@test.local', now(), '{"providers":["google"]}');

/* ------------------------------------------------------------------ Idempotencia */
select pg_temp.ok(public.email_enqueue('welcome', 'ea000000-0000-4000-8000-000000000001', 'welcome:ea000000-0000-4000-8000-000000000001') = 'queued', 'bienvenida encolada');
select pg_temp.ok(public.email_enqueue('welcome', 'ea000000-0000-4000-8000-000000000001', 'welcome:ea000000-0000-4000-8000-000000000001') = 'duplicate', 'misma clave: duplicado, sin segundo registro');
select pg_temp.ok((select count(*) = 1 from public.email_outbox where dedupe_key = 'welcome:ea000000-0000-4000-8000-000000000001'), 'un único registro por clave');
select pg_temp.ok((select status = 'pending' and attempts = 0 and recipient is null from public.email_outbox where kind = 'welcome'), 'pendiente, sin intentos y sin dirección guardada');

do $$ begin
  perform public.email_enqueue('spam', 'ea000000-0000-4000-8000-000000000001', 'x:1');
  raise exception 'FAIL: tipo no permitido aceptado';
exception when check_violation then raise warning 'PASS: tipo de correo desconocido rechazado';
end $$;
do $$ begin
  perform public.email_enqueue('welcome', null, 'x:2', '{}'::jsonb, null);
  raise exception 'FAIL: correo sin destinatario aceptado';
exception when raise_exception then raise warning 'PASS: correo sin usuario ni dirección rechazado';
end $$;

/* ---------------------------------------------------------------- Reserva y plazo */
select public.email_enqueue('trial_ended', 'ea000000-0000-4000-8000-000000000002', 'trial_ended:ea000000-0000-4000-8000-000000000002');
create temp table c1 as select * from public.email_claim(10, 60);
select pg_temp.ok((select count(*) = 2 from c1), 'se reservan los dos pendientes');
select pg_temp.ok((select bool_and(status = 'processing' and attempts = 1 and locked_until > now()) from c1), 'reservados: en proceso, intento 1 y con plazo');
select pg_temp.ok((select count(*) = 0 from public.email_claim(10, 60)), 'una segunda reserva no recibe los mismos registros');

-- Plazo vencido (proceso caído): vuelve a estar disponible.
update public.email_outbox set locked_until = now() - interval '1 second' where kind = 'trial_ended';
create temp table c2 as select * from public.email_claim(10, 60);
select pg_temp.ok((select count(*) = 1 and min(kind) = 'trial_ended' and min(attempts) = 2 from c2), 'plazo vencido: se vuelve a reservar (intento 2)');

/* ------------------------------------------------------------------- Resultados */
select pg_temp.ok(public.email_complete((select id from c1 where kind = 'welcome'), 'accepted', 'msg_1', null, null, '{"data":{"plan":"basic"}}') = 'updated', 'aceptado por Resend');
select pg_temp.ok((select status = 'accepted' and provider_message_id = 'msg_1' and sent_at is not null and locked_until is null and payload ? 'data' from public.email_outbox where kind = 'welcome'), 'guarda el identificador de Resend, la fecha y la instantánea de datos');
select pg_temp.ok(public.email_complete((select id from c1 where kind = 'welcome'), 'failed', null, 'tarde') = 'not_processing', 'un resultado tardío no pisa un registro ya terminado');

select pg_temp.ok(public.email_complete((select id from c2), 'retry', null, 'resend 503', now() + interval '10 minutes') = 'updated', 'error temporal: reintento programado');
select pg_temp.ok((select status = 'pending' and next_attempt_at > now() + interval '9 minutes' and last_error = 'resend 503' from public.email_outbox where kind = 'trial_ended'), 'pendiente hasta la hora del reintento, con el error técnico');
select pg_temp.ok((select count(*) = 0 from public.email_claim(10, 60)), 'antes de su hora no se reserva');
update public.email_outbox set next_attempt_at = now() - interval '1 second' where kind = 'trial_ended';
select pg_temp.ok((select count(*) = 1 from public.email_claim(10, 60)), 'cumplida la hora, se reserva de nuevo');
select pg_temp.ok(public.email_complete((select id from public.email_outbox where kind = 'trial_ended'), 'failed', null, 'invalid_from') = 'updated', 'error definitivo');
select pg_temp.ok((select status = 'failed' and attempts = 3 from public.email_outbox where kind = 'trial_ended'), 'fallido definitivo: no vuelve a la cola');
select pg_temp.ok((select count(*) = 0 from public.email_claim(10, 60)), 'los fallidos definitivos no se reservan nunca más');

/* ------------------------------------------------------- Eventos del proveedor */
select pg_temp.ok(public.email_provider_event('msg_1', 'delivered') = 'updated', 'Resend confirma la entrega');
select pg_temp.ok((select status = 'delivered' and delivered_at is not null from public.email_outbox where kind = 'welcome'), 'estado entregado con fecha');
select pg_temp.ok(public.email_provider_event('msg_1', 'delivered') = 'updated', 'entrega repetida: idempotente');
select pg_temp.ok(public.email_provider_event('msg_1', 'bounced') = 'updated', 'rebote posterior');
select pg_temp.ok(public.email_provider_event('msg_1', 'delivered') = 'not_found', 'una entrega tardía no deshace el rebote');
select pg_temp.ok(public.email_provider_event('msg_desconocido', 'delivered') = 'not_found', 'identificador desconocido: sin efecto');

/* ------------------------------------------- Correo de eliminación (sin cuenta) */
select pg_temp.ok(public.email_enqueue('account_deleted', null, 'account_deleted:del-1', '{}'::jsonb, 'borrada@test.local') = 'queued', 'eliminación: encolado con la dirección y sin usuario');
create temp table c3 as select * from public.email_claim(10, 60);
select pg_temp.ok((select recipient = 'borrada@test.local' from c3), 'el proceso de envío recibe la dirección');
select public.email_complete((select id from c3), 'accepted', 'msg_del');
select pg_temp.ok((select recipient is null and status = 'accepted' from public.email_outbox where kind = 'account_deleted'), 'tras el envío no queda la dirección');

/* -------------------------------------------------------- Borrado de la cuenta */
select public.email_enqueue('payment_failed', 'ea000000-0000-4000-8000-000000000002', 'payment_failed:sub_x:1');
delete from auth.users where id = 'ea000000-0000-4000-8000-000000000002';
select pg_temp.ok((select count(*) = 0 from public.email_outbox where user_id = 'ea000000-0000-4000-8000-000000000002' or dedupe_key like 'payment_failed:sub_x%'), 'al borrar la cuenta se borran sus correos (también los pendientes)');
select pg_temp.ok((select count(*) = 1 from public.email_outbox where kind = 'account_deleted'), 'el registro de eliminación (sin usuario ni dirección) se conserva');

/* --------------------------------------------------------------------- Permisos */
set role authenticated;
set request.jwt.claim.sub = 'ea000000-0000-4000-8000-000000000001';
do $$ begin
  perform count(*) from public.email_outbox;
  raise exception 'FAIL: el navegador lee la cola';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede leer la cola de correos';
end $$;
do $$ begin
  perform public.email_enqueue('welcome', 'ea000000-0000-4000-8000-000000000001', 'welcome:hack');
  raise exception 'FAIL: el navegador encola correos';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede encolar correos';
end $$;
do $$ begin
  perform public.email_claim(10, 60);
  raise exception 'FAIL: el navegador reserva correos';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede reservar ni ver correos pendientes';
end $$;
reset role;
set role anon;
do $$ begin
  perform public.email_provider_event('msg_1', 'delivered');
  raise exception 'FAIL: anon registra eventos del proveedor';
exception when insufficient_privilege then raise warning 'PASS: anónimo no puede registrar eventos del proveedor';
end $$;
reset role;
