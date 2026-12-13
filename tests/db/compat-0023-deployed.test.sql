-- Compatibilidad de 0023 con el código desplegado antes de D1 (1a1325c): mismas consultas sobre conversations que hace
-- ese código, ejecutadas con el mismo rol (authenticated con RLS o service_role), sobre el esquema con 0023.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', label; end if; raise warning 'PASS: %', label; end $$;
insert into auth.users (id, email, email_confirmed_at) values ('c23c0001-0c23-4c23-8c23-c23c0c23c001', 'compat23@test.local', now());
select public.billing_ensure_user('c23c0001-0c23-4c23-8c23-c23c0c23c001');
-- Alta de pareja como la hace el código desplegado (0019: crea también su conversación).
select pg_temp.ok(public.partner_create('c23c0001-0c23-4c23-8c23-c23c0c23c001', 'c23c0101-0000-4000-8000-000000000001', 'Nora', 'Mujer morena de pelo largo', 31, 'c23c/p.webp', 'f-calida') = 'created',
  'código desplegado: crear pareja (partner_create) con 0023 aplicada');
select pg_temp.ok((select memory = '[]'::jsonb and memory_version = 0 and memory_cursor is null and memory_failures = 0 from public.conversations where character_id = 'c23c0101-0000-4000-8000-000000000001'),
  'la conversación nueva recibe los valores iniciales de 0023');
create temp table cv as select id from public.conversations where character_id = 'c23c0101-0000-4000-8000-000000000001';
grant select on cv to public;
-- Lecturas del navegador/servidor con la sesión del usuario (RLS): getConversation y assertOwnConversation.
set role authenticated;
select set_config('request.jwt.claim.sub', 'c23c0001-0c23-4c23-8c23-c23c0c23c001', false);
select pg_temp.ok((select count(*) from public.conversations c join public.characters ch on ch.id = c.character_id
  where c.user_id = 'c23c0001-0c23-4c23-8c23-c23c0c23c001' and c.character_id = 'c23c0101-0000-4000-8000-000000000001') = 1,
  'código desplegado: getConversation (id, memory, pareja) con la sesión del usuario');
select pg_temp.ok((select count(*) from public.conversations where id = (select id from cv) and user_id = 'c23c0001-0c23-4c23-8c23-c23c0c23c001') = 1,
  'código desplegado: assertOwnConversation');
reset role;
select set_config('request.jwt.claim.sub', '', false);
-- Escrituras con service_role: mensajes, updated_at y memoria (saveMemory).
set role service_role;
insert into public.messages (conversation_id, role, kind, content) select (select id from cv), 'user', 'text', 'hola';
update public.conversations set updated_at = now() where id = (select id from cv) and user_id = 'c23c0001-0c23-4c23-8c23-c23c0c23c001';
update public.conversations set memory = '["Se llama Leo", "Vive en Vigo"]' where id = (select id from cv) and user_id = 'c23c0001-0c23-4c23-8c23-c23c0c23c001';
reset role;
select pg_temp.ok((select memory = '["Se llama Leo", "Vive en Vigo"]'::jsonb from public.conversations where id = (select id from cv)),
  'código desplegado: guardar mensajes, updated_at y memoria (saveMemory) con service_role');
-- Al publicar D1, la memoria escrita por el código anterior se lee y se actualiza con las funciones nuevas.
create temp table cl as select * from public.memory_claim('c23c0001-0c23-4c23-8c23-c23c0c23c001', (select id from cv));
select pg_temp.ok((select outcome = 'claimed' and memory = '["Se llama Leo", "Vive en Vigo"]'::jsonb and version = 0 from cl)
  and public.memory_save('c23c0001-0c23-4c23-8c23-c23c0c23c001', (select id from cv), (select lease from cl), 0, '["Se llama Leo", "Vive en Vigo", "Tiene un gato"]', now()) = 'saved',
  'transición: la memoria guardada por el código anterior la continúa D1');
-- Borrar la pareja (0019) y la cuenta (cascada) siguen funcionando.
select pg_temp.ok(public.partner_delete('c23c0001-0c23-4c23-8c23-c23c0c23c001', 'c23c0101-0000-4000-8000-000000000001') = 'deleted', 'código desplegado: borrar pareja');
select pg_temp.ok(not exists (select 1 from public.conversations where id = (select id from cv)), 'borrar la pareja elimina su conversación y su memoria (con las columnas de 0023)');
