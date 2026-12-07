-- Pruebas reales (PostgreSQL): el navegador no puede escribir parejas ni mensajes (migración 0009).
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
insert into auth.users (id, email) values ('11111111-1111-4111-8111-111111111111', 'u1@test.local'), ('22222222-2222-4222-8222-222222222222', 'u2@test.local');
-- El servidor (service_role) crea la pareja y la conversación.
set role service_role;
insert into public.characters (id, user_id, name, appearance, age, portrait_path) values
  ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', 'Lucy', 'Mujer morena de ojos verdes', 30, 'p.webp');
insert into public.conversations (id, user_id, character_id) values ('44444444-4444-4444-8444-444444444444', '11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333');
insert into public.messages (conversation_id, role, content) values ('44444444-4444-4444-8444-444444444444', 'user', 'hola');
reset role;
select pg_temp.ok(true, 'el servidor (service_role) escribe pareja, conversación y mensajes');
do $$ begin
  insert into public.conversations (character_id, user_id) values ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111');
  raise exception 'FAIL: segunda conversación para la misma pareja';
exception when unique_violation then raise warning 'PASS: una sola conversación por pareja'; end $$;
do $$ begin
  insert into public.characters (user_id, name, appearance, portrait_path) values ('11111111-1111-4111-8111-111111111111', 'Otra', 'Otra descripción larga', 'x');
  raise exception 'FAIL: segunda pareja para el mismo usuario';
exception when unique_violation then raise warning 'PASS: una sola pareja por usuario (restricción en base de datos)'; end $$;

set role authenticated; set request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
select pg_temp.ok((select count(*) = 1 from public.characters) and (select count(*) = 1 from public.messages), 'el usuario lee su pareja y sus mensajes');
select pg_temp.denied($sql$update public.characters set age = 15, appearance = 'otra cosa'$sql$, 'el navegador no puede cambiar la edad ni la descripción de su pareja');
do $$ begin
  insert into public.messages (conversation_id, role, content) values ('44444444-4444-4444-8444-444444444444', 'assistant', 'mensaje inyectado');
  raise exception 'FAIL: el navegador insertó un mensaje';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede insertar mensajes (sin pasar por la moderación)'; end $$;
select pg_temp.denied($sql$delete from public.messages$sql$, 'el navegador no puede borrar mensajes');
select pg_temp.denied($sql$update public.conversations set memory = '["dato falso"]'$sql$, 'el navegador no puede alterar la memoria');
reset role;
set role authenticated; set request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
select pg_temp.ok((select count(*) = 0 from public.characters) and (select count(*) = 0 from public.messages), 'otro usuario no ve la pareja ni los mensajes ajenos');
reset role;
