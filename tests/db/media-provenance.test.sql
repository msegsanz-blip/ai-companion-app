-- Pruebas reales (PostgreSQL): procedencia de las imágenes animables (migración 0021).
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;
create or replace function pg_temp.fails(stmt text, label text) returns void language plpgsql as $$
begin
  execute stmt;
  raise exception 'FAIL: % (se aceptó)', label;
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
  raise warning 'PASS: % (rechazado)', label;
end $$;
create or replace function pg_temp.denied(stmt text, label text) returns void language plpgsql as $$
declare n integer;
begin
  execute stmt;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: % (% filas)', label, n; end if;
  raise warning 'PASS: % (0 filas)', label;
exception when insufficient_privilege then raise warning 'PASS: % (sin permiso)', label;
end $$;
grant execute on function pg_temp.denied(text, text) to authenticated;

\set A '''a1a1a1a1-0021-4a1a-8a1a-a1a1a1a1a1a1'''
\set B '''b1b1b1b1-0021-4b1b-8b1b-b1b1b1b1b1b1'''
\set PA '''a1a1a1a1-0021-4000-8000-00000000000a'''
\set PA2 '''a1a1a1a1-0021-4000-8000-00000000000b'''
\set PB '''b1b1b1b1-0021-4000-8000-00000000000a'''
\set H1 '''1111111111111111111111111111111111111111111111111111111111111111'''
\set H2 '''2222222222222222222222222222222222222222222222222222222222222222'''
\set H3 '''3333333333333333333333333333333333333333333333333333333333333333'''
insert into auth.users (id, email) values (:A, 'prov-a@test.local'), (:B, 'prov-b@test.local');
insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end)
  values (:A, 'basic', 'active', now(), now() + interval '30 days');
select pg_temp.ok(public.partner_create(:A, :PA, 'Ana', 'Descripción física de Ana', 30, :A || '/' || :PA || '/portrait.webp', 'f-calida') = 'created', 'pareja A1 creada');
select pg_temp.ok(public.partner_create(:A, :PA2, 'Eva', 'Descripción física de Eva', 30, :A || '/' || :PA2 || '/portrait.webp', 'f-calida') = 'created', 'pareja A2 creada');
select pg_temp.ok(public.partner_create(:B, :PB, 'Lia', 'Descripción física de Lia', 30, :B || '/' || :PB || '/portrait.webp', 'f-calida') = 'created', 'pareja B creada');

-- Registro (solo servidor): retrato, foto visible del chat, foto protegida y una foto antigua pendiente.
insert into public.messages (id, conversation_id, role, kind, content, media_path)
  select 'a1a1a1a1-0021-4000-8000-0000000000c1', c.id, 'assistant', 'image', 'foto 1', :A || '/' || :PA || '/f1.webp'
    from public.conversations c where c.character_id = :PA;
insert into public.messages (id, conversation_id, role, kind, content, media_path)
  select 'a1a1a1a1-0021-4000-8000-0000000000c2', c.id, 'assistant', 'image', 'foto antigua', :A || '/' || :PA || '/f2.webp'
    from public.conversations c where c.character_id = :PA;
insert into public.media_items (id, user_id, character_id, kind, original_path, original_bucket, preview_path, locked)
  values ('a1a1a1a1-0021-4000-8000-0000000000d1', :A, :PA, 'photo', :A || '/orig.webp', 'locked', :A || '/prev.webp', true);
set role service_role;
insert into public.media_provenance (user_id, character_id, source, bucket, path, sha256, mime, validation, validated_at) values
  (:A, :PA, 'portrait', 'media', :A || '/' || :PA || '/portrait.webp', :H1, 'image/webp', 'verified', now()),
  (:A, :PA2, 'portrait', 'media', :A || '/' || :PA2 || '/portrait.webp', :H1, 'image/webp', 'verified', now()),
  (:B, :PB, 'portrait', 'media', :B || '/' || :PB || '/portrait.webp', :H1, 'image/webp', 'verified', now());
insert into public.media_provenance (user_id, character_id, source, bucket, path, sha256, mime, validation, validated_at, message_id) values
  (:A, :PA, 'chat_photo', 'media', :A || '/' || :PA || '/f1.webp', :H2, 'image/webp', 'verified', now(), 'a1a1a1a1-0021-4000-8000-0000000000c1'),
  (:A, :PA, 'chat_photo', 'media', :A || '/' || :PA || '/f2.webp', :H3, 'image/webp', 'pending', null, 'a1a1a1a1-0021-4000-8000-0000000000c2');
insert into public.media_provenance (user_id, character_id, source, bucket, path, sha256, mime, validation, validated_at, media_item_id) values
  (:A, :PA, 'chat_photo', 'locked', :A || '/orig.webp', :H2, 'image/webp', 'verified', now(), 'a1a1a1a1-0021-4000-8000-0000000000d1');
select pg_temp.ok((select count(*) = 6 from public.media_provenance where user_id in (:A, :B)), 'el servidor registra procedencia');
reset role;

-- Restricciones de integridad.
select pg_temp.fails($$insert into public.media_provenance (user_id, character_id, source, bucket, path, sha256, mime, validation)
  values ('a1a1a1a1-0021-4a1a-8a1a-a1a1a1a1a1a1', 'a1a1a1a1-0021-4000-8000-00000000000a', 'portrait', 'media', 'a1a1a1a1-0021-4a1a-8a1a-a1a1a1a1a1a1/otro.webp', repeat('4', 64), 'image/webp', 'verified')$$,
  'un solo retrato registrado por pareja');
select pg_temp.fails($$insert into public.media_provenance (user_id, character_id, source, bucket, path, sha256, mime, validation)
  values ('a1a1a1a1-0021-4a1a-8a1a-a1a1a1a1a1a1', 'a1a1a1a1-0021-4000-8000-00000000000a', 'chat_photo', 'media', 'b1b1b1b1-0021-4b1b-8b1b-b1b1b1b1b1b1/x.webp', repeat('5', 64), 'image/webp', 'verified')$$,
  'la ruta debe estar en la carpeta del propio usuario');
select pg_temp.fails($$insert into public.media_provenance (user_id, character_id, source, bucket, path, sha256, mime, validation)
  values ('a1a1a1a1-0021-4a1a-8a1a-a1a1a1a1a1a1', 'a1a1a1a1-0021-4000-8000-00000000000a', 'chat_photo', 'media', 'a1a1a1a1-0021-4a1a-8a1a-a1a1a1a1a1a1/y.webp', 'no-es-un-hash', 'image/webp', 'verified')$$,
  'el hash debe ser SHA-256 en hexadecimal');
select pg_temp.fails($$insert into public.media_provenance (user_id, character_id, source, bucket, path, sha256, mime, validation)
  values ('a1a1a1a1-0021-4a1a-8a1a-a1a1a1a1a1a1', 'a1a1a1a1-0021-4000-8000-00000000000a', 'chat_photo', 'media', 'a1a1a1a1-0021-4a1a-8a1a-a1a1a1a1a1a1/z.webp', repeat('6', 64), 'image/webp', 'verified')$$,
  'una foto del chat debe estar ligada a su mensaje o a su foto protegida');
select pg_temp.fails($$insert into public.media_provenance (user_id, character_id, source, bucket, path, sha256, mime, validation)
  values ('a1a1a1a1-0021-4a1a-8a1a-a1a1a1a1a1a1', 'a1a1a1a1-0021-4000-8000-00000000000a', 'portrait', 'media', 'a1a1a1a1-0021-4a1a-8a1a-a1a1a1a1a1a1/v.mp4', repeat('7', 64), 'video/mp4', 'verified')$$,
  'solo se registran imágenes (no vídeo ni audio)');

-- El navegador (authenticated) no puede leer, escribir ni ejecutar nada de esto.
set role authenticated; set request.jwt.claim.sub = 'a1a1a1a1-0021-4a1a-8a1a-a1a1a1a1a1a1';
select pg_temp.denied($$select 1 from public.media_provenance$$, 'el navegador no lee la procedencia');
select pg_temp.denied($$insert into public.media_provenance (user_id, character_id, source, bucket, path, sha256, mime, validation, message_id) values ('a1a1a1a1-0021-4a1a-8a1a-a1a1a1a1a1a1', 'a1a1a1a1-0021-4000-8000-00000000000a', 'chat_photo', 'media', 'a1a1a1a1-0021-4a1a-8a1a-a1a1a1a1a1a1/u.webp', repeat('8', 64), 'image/webp', 'verified', 'a1a1a1a1-0021-4000-8000-0000000000c1')$$,
  'el navegador no puede registrar una imagen como validada');
select pg_temp.denied($$update public.media_provenance set validation = 'verified'$$, 'el navegador no puede marcar imágenes como validadas');
do $$ begin
  perform public.media_provenance_claim('a1a1a1a1-0021-4a1a-8a1a-a1a1a1a1a1a1', gen_random_uuid(), repeat('3', 64));
  raise exception 'FAIL: el navegador ejecutó media_provenance_claim';
exception when insufficient_privilege then raise warning 'PASS: solo el servidor ejecuta las funciones de procedencia';
end $$;
reset role;

-- Candidatas para un vídeo: retrato + fotos pedidas, solo de ese usuario y esa pareja; estado de bloqueo incluido.
select pg_temp.ok((select count(*) = 4 from public.media_provenance_for_video(:A, :PA,
  array['a1a1a1a1-0021-4000-8000-0000000000c1', 'a1a1a1a1-0021-4000-8000-0000000000c2']::uuid[], array['a1a1a1a1-0021-4000-8000-0000000000d1']::uuid[])),
  'candidatas de A1: retrato, 2 fotos y la foto protegida');
select pg_temp.ok((select item_locked from public.media_provenance_for_video(:A, :PA, '{}', array['a1a1a1a1-0021-4000-8000-0000000000d1']::uuid[]) where source = 'chat_photo'),
  'la foto protegida aparece como bloqueada');
select pg_temp.ok((select count(*) = 1 and bool_and(source = 'portrait') from public.media_provenance_for_video(:A, :PA2,
  array['a1a1a1a1-0021-4000-8000-0000000000c1']::uuid[], array['a1a1a1a1-0021-4000-8000-0000000000d1']::uuid[])),
  'otra pareja del mismo usuario no ve las fotos de A1 (solo su retrato)');
select pg_temp.ok((select count(*) = 1 and bool_and(source = 'portrait') from public.media_provenance_for_video(:B, :PB,
  array['a1a1a1a1-0021-4000-8000-0000000000c1']::uuid[], array['a1a1a1a1-0021-4000-8000-0000000000d1']::uuid[])),
  'otro usuario no ve las fotos de A (solo su propio retrato)');
select pg_temp.ok((select count(*) = 0 from public.media_provenance_for_video(:B, :PA, '{}', '{}')),
  'otro usuario no obtiene nada de una pareja ajena');

-- Comprobación única de una imagen antigua (pendiente), ligada al hash.
select pg_temp.ok(public.media_provenance_claim(:A, (select id from public.media_provenance where sha256 = :H3), :H2) = 'not_found', 'claim con otro hash: no encontrada');
select pg_temp.ok(public.media_provenance_claim(:A, (select id from public.media_provenance where sha256 = :H3), :H3) = 'claimed', '1.ª comprobación: reservada');
select pg_temp.ok(public.media_provenance_claim(:A, (select id from public.media_provenance where sha256 = :H3), :H3) = 'busy', 'comprobación simultánea: ocupada (sin duplicar)');
select pg_temp.ok(public.media_provenance_claim(:B, (select id from public.media_provenance where sha256 = :H3), :H3) = 'not_found', 'otro usuario no puede comprobarla');
select pg_temp.ok(public.media_provenance_settle(:A, (select id from public.media_provenance where sha256 = :H3), :H3, 'release') = 'pending', 'fallo técnico: sigue pendiente');
select pg_temp.ok((select checking_until is null from public.media_provenance where sha256 = :H3), 'fallo técnico: se libera la reserva de comprobación');
select pg_temp.ok(public.media_provenance_claim(:A, (select id from public.media_provenance where sha256 = :H3), :H3) = 'claimed', 'se puede volver a intentar');
select pg_temp.ok(public.media_provenance_settle(:A, (select id from public.media_provenance where sha256 = :H3), :H3, 'verified') = 'verified', 'comprobación superada: verificada');
select pg_temp.ok(public.media_provenance_claim(:A, (select id from public.media_provenance where sha256 = :H3), :H3) = 'verified', 'ya verificada: no se vuelve a comprobar');
select pg_temp.ok(public.media_provenance_settle(:A, (select id from public.media_provenance where sha256 = :H3), :H3, 'rejected') = 'verified', 'una verificada no cambia por un resultado tardío');
-- Rechazo definitivo.
update public.media_provenance set validation = 'pending', validated_at = null where sha256 = :H3;
select public.media_provenance_claim(:A, (select id from public.media_provenance where sha256 = :H3), :H3);
select pg_temp.ok(public.media_provenance_settle(:A, (select id from public.media_provenance where sha256 = :H3), :H3, 'rejected') = 'rejected', 'comprobación no superada: rechazada');
select pg_temp.ok(public.media_provenance_claim(:A, (select id from public.media_provenance where sha256 = :H3), :H3) = 'rejected', 'rechazada: no se puede animar ni se vuelve a comprobar');
-- Reserva de comprobación caducada (proceso interrumpido): se puede volver a reclamar.
update public.media_provenance set validation = 'pending', checking_until = now() - interval '1 second' where sha256 = :H3;
select pg_temp.ok(public.media_provenance_claim(:A, (select id from public.media_provenance where sha256 = :H3), :H3) = 'claimed', 'comprobación interrumpida: caduca y se puede repetir');

-- Borrados: mensaje, foto protegida, pareja y cuenta se llevan su procedencia; account_residue la cuenta.
delete from public.messages where id = 'a1a1a1a1-0021-4000-8000-0000000000c1';
select pg_temp.ok((select count(*) = 0 from public.media_provenance where message_id = 'a1a1a1a1-0021-4000-8000-0000000000c1'), 'borrar el mensaje borra su procedencia');
select pg_temp.ok(public.partner_delete(:A, :PA2) = 'deleted', 'borrar la pareja A2');
select pg_temp.ok((select count(*) = 0 from public.media_provenance where character_id = :PA2), 'borrar la pareja borra su procedencia');
select pg_temp.ok((select count(*) = 3 from public.media_provenance where user_id = :A), 'las otras parejas conservan la suya');
select pg_temp.ok((select n = 3 from public.account_residue(:A) where source = 'media_provenance'), 'account_residue cuenta la procedencia');
delete from auth.users where id = :A;
select pg_temp.ok((select count(*) = 0 from public.media_provenance where user_id = :A), 'borrar la cuenta borra toda su procedencia');
select pg_temp.ok((select coalesce(sum(n), 0) = 0 from public.account_residue(:A)), 'cuenta borrada: ningún residuo');
select pg_temp.ok((select count(*) = 1 from public.media_provenance where user_id = :B), 'otras cuentas no se ven afectadas');
delete from auth.users where id = :B;
