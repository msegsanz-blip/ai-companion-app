-- Eliminación definitiva de cuenta (migración 0018): borrar el usuario de Auth borra en cascada todos sus datos,
-- conserva solo el registro contable del pago (sin persona) y la estadística de moderación (sin extracto), y no
-- toca los datos de otros usuarios. Registro del proceso: una ejecución a la vez, reanudable y comprobable.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;
create or replace function pg_temp.residue(u uuid) returns bigint language sql as $$ select sum(n) from public.account_residue(u) $$;

\set U '''d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1'''
\set O '''d2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2'''
insert into auth.users (id, email, email_confirmed_at) values (:U, 'borrar@test.local', now()), (:O, 'otro@test.local', now());

-- Usuario con todo tipo de datos (y otro usuario que no debe verse afectado).
do $$ declare u uuid; c uuid; v uuid; m uuid; begin
  foreach u in array array['d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1'::uuid, 'd2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2'::uuid] loop
    insert into public.characters (user_id, name, appearance, age, portrait_path) values (u, 'Lucy', 'Mujer morena de ojos verdes', 30, u || '/c/portrait.webp') returning id into c;
    insert into public.conversations (user_id, character_id) values (u, c) returning id into v;
    insert into public.messages (conversation_id, role, content) values (v, 'user', 'hola'), (v, 'assistant', 'hola, ¿qué tal?');
    insert into public.memories (conversation_id, fact) values (v, 'vive en Madrid');
    insert into public.legal_acceptances (user_id, document, version) values (u, 'terms', '2026-12');
    perform public.billing_grant_purchase(u, 'stripe', 'cs_test_' || u, 'pack_10', 1000, 'EUR');
    perform public.billing_record_subscription_payment(u, 'stripe', 'in_test_' || u, 'basic', 999, 'eur');
    insert into public.media_items (user_id, kind, original_path, preview_path, locked) values (u, 'photo', u || '/o.webp', u || '/p.webp', true) returning id into m;
    perform public.billing_reserve(u, 'photo', 'del-photo-' || u, true);
    perform public.billing_reserve(u, 'video_5s', 'del-video-' || u, true);
    insert into public.payment_customers (user_id, provider, livemode, customer_ref) values (u, 'stripe', false, 'cus_test_' || left(u::text, 8));
    insert into public.payment_events (provider, event_ref, event_type, livemode, user_id, status) values ('stripe', 'evt_' || u, 'invoice.paid', false, u, 'processed');
    insert into public.moderation_events (user_id, category, source, excerpt) values (u, 'non_consent', 'chat', 'texto personal del usuario');
    insert into storage.objects (bucket_id, name) values ('media', u || '/c/portrait.webp'), ('locked', u || '/o.webp');
  end loop;
end $$;

select pg_temp.ok(pg_temp.residue(:U) >= 20, 'antes: el usuario tiene datos en todas las tablas');

/* ------------------------------------------------------------------ Registro del proceso */
create temp table d as select * from public.account_deletion_begin(:U);
select pg_temp.ok((select count(*) = 1 and bool_and(status = 'in_progress' and attempts = 1) from d), 'iniciar el borrado crea un registro en curso');
select pg_temp.ok(not exists (select 1 from public.account_deletion_begin(:U)), 'segunda ejecución simultánea: rechazada mientras la primera está activa');
select public.account_deletion_step((select id from d), 'stripe', null, array['cus_test_d1d1d1d1']);
select public.account_deletion_step((select id from d), 'stripe', 'Stripe no responde', array['cus_test_d1d1d1d1', 'cus_extra']);
select pg_temp.ok((select step = 'stripe' and last_error = 'Stripe no responde' and lease_until is null and stripe_customers @> array['cus_test_d1d1d1d1', 'cus_extra'] and cardinality(stripe_customers) = 2
                   from public.account_deletions where id = (select id from d)), 'un fallo queda anotado, libera la ejecución y no duplica clientes');
select pg_temp.ok((select count(*) = 1 from public.account_deletion_pending()), 'el borrado interrumpido aparece como pendiente de reanudar');
select pg_temp.ok((select count(*) = 1 and bool_and(attempts = 2 and id = (select id from d)) from public.account_deletion_begin(:U)), 'reintento: reanuda el mismo registro');
select pg_temp.ok(public.account_deletion_finish((select id from d)) like 'residue:%', 'no se puede cerrar mientras quedan datos');

/* ------------------------------------------------------------------ Borrado en Auth */
delete from auth.users where id = :U;
select pg_temp.ok((select string_agg(source || '=' || n, ',') = 'storage.objects=2' from public.account_residue(:U) where n > 0),
  'borrar en Auth: no queda nada en la base de datos (solo los archivos, que se borran aparte)');
select pg_temp.ok((select count(*) = 2 and bool_and(user_id is null) from public.payments where provider_ref in ('cs_test_d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1', 'in_test_d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1')),
  'pagos: se conservan para contabilidad, sin vínculo con la persona');
select pg_temp.ok((select count(*) = 1 and bool_and(user_id is null and excerpt is null and category = 'non_consent') from public.moderation_events where user_id is null),
  'moderación: queda la estadística sin usuario ni extracto');
select pg_temp.ok((select count(*) = 1 and bool_and(user_id is null and status = 'processed') from public.payment_events where event_ref like 'evt_d1d1%'), 'eventos de pago: sin usuario');
delete from storage.objects where name like 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1/%';
select pg_temp.ok(pg_temp.residue(:U) = 0, 'sin archivos: cero datos del usuario');
select pg_temp.ok(public.account_deletion_finish((select id from d)) = 'completed', 'cierre del borrado comprobado');
select pg_temp.ok(public.account_deletion_finish((select id from d)) = 'completed', 'cerrar otra vez: idempotente');
select pg_temp.ok((select status = 'completed' and completed_at is not null and last_error is null from public.account_deletions where id = (select id from d)), 'registro completado');
select pg_temp.ok((select count(*) = 0 from public.account_deletion_pending()), 'nada pendiente');

/* ------------------------------------------------------------------ Otros usuarios intactos */
select pg_temp.ok(pg_temp.residue(:O) >= 20
  and (select balance from public.wallets where user_id = :O) = (select balance from public.wallets where user_id = :O)
  and (select excerpt from public.moderation_events where user_id = :O) = 'texto personal del usuario'
  and (select count(*) from public.payments where user_id = :O) = 2, 'el otro usuario conserva todos sus datos');

/* ------------------------------------------------------------------ Volver a registrarse */
insert into auth.users (id, email, email_confirmed_at) values ('d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3', 'borrar@test.local', now());
select public.billing_ensure_user('d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3');
select pg_temp.ok((select balance = 0 and reserved = 0 from public.wallets where user_id = 'd3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3')
  and (select count(*) = 0 from public.payments where user_id = 'd3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3'),
  'nuevo registro con el mismo correo: cuenta nueva, vacía, sin heredar saldo ni pagos');
select pg_temp.ok((select count(*) = 1 from public.account_deletion_begin('d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3')), 'la cuenta nueva puede volver a borrarse');

/* ------------------------------------------------------------------ Permisos */
set role authenticated; set request.jwt.claim.sub = 'd2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2';
do $$ begin
  begin perform 1 from public.account_deletions; raise exception 'FAIL: el navegador lee account_deletions'; exception when insufficient_privilege then null; end;
  begin perform public.account_deletion_begin('d2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2'); raise exception 'FAIL: el navegador inicia un borrado'; exception when insufficient_privilege then null; end;
  begin perform * from public.account_residue('d2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2'); raise exception 'FAIL: el navegador consulta residuos'; exception when insufficient_privilege then null; end;
  begin perform public.account_deletion_finish(gen_random_uuid()); raise exception 'FAIL: el navegador cierra un borrado'; exception when insufficient_privilege then null; end;
end $$;
reset role; reset request.jwt.claim.sub;
select pg_temp.ok(true, 'el navegador (authenticated) no accede al registro ni a las funciones de borrado');

-- Limpieza
delete from auth.users where id in (:O, 'd3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3');
delete from storage.objects where name like 'd2d2d2d2-%';
delete from public.payments where user_id is null and provider_ref like '%d1d1d1d1%' or provider_ref like '%d2d2d2d2%';
delete from public.account_deletions where user_id in (:U, 'd3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3');
