-- Pruebas reales (PostgreSQL): el original de una foto bloqueada no es accesible para su dueño (migración 0011).
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;
insert into auth.users (id, email) values ('66666666-6666-4666-8666-666666666666', 'lock@test.local');
-- El servidor guarda el original en `locked` y la vista previa en `media`.
insert into storage.objects (bucket_id, name, owner) values
  ('locked', '66666666-6666-4666-8666-666666666666/orig-a1.webp', '66666666-6666-4666-8666-666666666666'),
  ('media', '66666666-6666-4666-8666-666666666666/prev-b2.webp', '66666666-6666-4666-8666-666666666666');
insert into public.media_items (id, user_id, kind, original_path, preview_path, locked)
values ('77777777-7777-4777-8777-777777777777', '66666666-6666-4666-8666-666666666666', 'photo', '66666666-6666-4666-8666-666666666666/orig-a1.webp', '66666666-6666-4666-8666-666666666666/prev-b2.webp', true);
select pg_temp.ok((select bucket_id = 'locked' and not public from storage.objects o join storage.buckets b on b.id = o.bucket_id where o.name like '%orig-a1%'), 'el original bloqueado está en el bucket privado locked');
set role authenticated; set request.jwt.claim.sub = '66666666-6666-4666-8666-666666666666';
select pg_temp.ok((select count(*) = 1 from storage.objects where bucket_id = 'media'), 'el dueño ve su vista previa difuminada (bucket media)');
select pg_temp.ok((select count(*) = 0 from storage.objects where bucket_id = 'locked'), 'el dueño NO puede ver ni descargar el original bloqueado con su sesión');
select pg_temp.ok((select locked and original_bucket = 'locked' from public.media_items where id = '77777777-7777-4777-8777-777777777777'), 'el dueño ve que la foto está bloqueada (sin poder cambiarlo)');
with u as (update public.media_items set locked = false returning 1) select pg_temp.ok((select count(*) = 0 from u), 'el navegador no puede desbloquear la foto por su cuenta');
reset role;
