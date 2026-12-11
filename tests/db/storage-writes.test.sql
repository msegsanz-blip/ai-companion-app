-- Pruebas reales (PostgreSQL): solo el servidor escribe en el bucket `media` (migración 0020).
-- El usuario conserva la lectura de sus propios archivos, pero no puede subir, sustituir ni borrar (p. ej. su retrato).
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;
create or replace function pg_temp.denied(stmt text, label text) returns void language plpgsql as $$
declare n integer;
begin
  execute stmt;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: % (% filas modificadas)', label, n; end if;
  raise warning 'PASS: % (0 filas)', label;
exception when insufficient_privilege then raise warning 'PASS: % (sin permiso)', label;
end $$;
grant execute on function pg_temp.denied(text, text) to authenticated;

insert into auth.users (id, email) values
  ('a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0', 'storage-a@test.local'),
  ('b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0', 'storage-b@test.local');

-- Políticas resultantes: solo lectura propia en `media`.
select pg_temp.ok(
  (select string_agg(policyname || ':' || cmd, ',' order by policyname) from pg_policies where schemaname = 'storage' and tablename = 'objects')
    = 'media: read own:SELECT',
  'storage.objects solo tiene la política de lectura propia');

-- El servidor (clave de servicio) sube el retrato, una foto, un audio y la vista previa de una foto bloqueada.
set role service_role;
insert into storage.objects (bucket_id, name) values
  ('media', 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0/c1/portrait.webp'),
  ('media', 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0/c1/foto-1.webp'),
  ('media', 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0/c1/tts-m1.mp3'),
  ('media', 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0/prev-1.webp'),
  ('media', 'b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0/c2/portrait.webp');
select pg_temp.ok((select count(*) = 5 from storage.objects where bucket_id = 'media' and (name like 'a0a0a0a0-%' or name like 'b0b0b0b0-%')), 'el servidor puede subir a media');
reset role;

-- Usuario A con su propia sesión (lo que podría hacer desde el navegador con la clave pública).
set role authenticated; set request.jwt.claim.sub = 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0';
select pg_temp.ok((select count(*) = 4 from storage.objects where bucket_id = 'media'), 'A ve (y puede firmar y descargar) sus 4 archivos');
select pg_temp.ok((select count(*) = 0 from storage.objects where name like 'b0b0b0b0-%'), 'A no ve los archivos de B');
select pg_temp.denied($sql$delete from storage.objects where name = 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0/c1/portrait.webp'$sql$,
  'A no puede borrar su retrato');
select pg_temp.denied($sql$insert into storage.objects (bucket_id, name) values ('media', 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0/c1/portrait.png')$sql$,
  'A no puede subir un retrato nuevo en su carpeta');
select pg_temp.denied($sql$insert into storage.objects (bucket_id, name) values ('media', 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0/c1/otra.webp')$sql$,
  'A no puede subir ningún archivo en su carpeta');
select pg_temp.denied($sql$update storage.objects set name = name where name like 'a0a0a0a0-%'$sql$,
  'A no puede sobrescribir ni renombrar sus archivos');
select pg_temp.denied($sql$delete from storage.objects where name like 'b0b0b0b0-%'$sql$, 'A no puede borrar archivos de B');
select pg_temp.denied($sql$insert into storage.objects (bucket_id, name) values ('locked', 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0/x.webp')$sql$,
  'A no puede subir al bucket protegido locked');
reset role;

-- Nada se ha perdido: los 5 archivos siguen ahí y el servidor puede borrarlos (borrado de pareja o de cuenta).
select pg_temp.ok((select count(*) = 5 from storage.objects where bucket_id = 'media' and (name like 'a0a0a0a0-%' or name like 'b0b0b0b0-%')), 'los archivos siguen intactos tras los intentos');
set role service_role;
delete from storage.objects where name like 'a0a0a0a0-%' or name like 'b0b0b0b0-%';
select pg_temp.ok((select count(*) = 0 from storage.objects where name like 'a0a0a0a0-%' or name like 'b0b0b0b0-%'), 'el servidor puede borrar archivos');
reset role;
delete from auth.users where id in ('a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0', 'b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0');
