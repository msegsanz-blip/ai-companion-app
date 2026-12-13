-- Identidad de la pareja (0024): alta con identidad, alta sin ella (código anterior), edición, valores no válidos,
-- conservación de voz y datos, aislamiento entre usuarios y permisos (solo service_role ejecuta las funciones).
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', label; end if; raise warning 'PASS: %', label; end $$;
\set U '''d24d0001-0d24-4d24-8d24-d24d0d24d001'''
\set O '''d24d0002-0d24-4d24-8d24-d24d0d24d002'''
\set A '''d24d0101-0000-4000-8000-000000000001'''
\set B '''d24d0101-0000-4000-8000-000000000002'''
insert into auth.users (id, email) values (:U, 'identidad@test.local'), (:O, 'otro24@test.local');
select public.billing_ensure_user(:U); select public.billing_ensure_user(:O);
insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end)
  values (:U, 'premium', 'active', now() - interval '1 day', now() + interval '29 days');

select pg_temp.ok(public.partner_create(:U, :A, 'Alex', 'Persona adulta de pelo corto', 30, 'd24/a.webp', 'nb-claro', 'nonbinary') = 'created',
  'alta con identidad (No binario) y voz de su grupo');
select pg_temp.ok((select identity = 'nonbinary' and voice_id = 'nb-claro' from public.characters where id = :A), 'la identidad y la voz quedan guardadas');
select pg_temp.ok(public.partner_create(:U, :B, 'Nora', 'Mujer morena de pelo largo', 31, 'd24/b.webp', 'f-calida') = 'created',
  'firma anterior (código desplegado): alta sin identidad');
select pg_temp.ok((select identity is null and voice_id = 'f-calida' from public.characters where id = :B), 'sin identidad: null (sin indicar), nunca deducida');
select pg_temp.ok((select count(*) from public.conversations where character_id in (:A, :B)) = 2, 'cada alta crea su conversación');
select pg_temp.ok(public.partner_create(:U, gen_random_uuid(), 'X', 'Descripción de prueba', 30, 'd24/x.webp', 'f-calida', 'female') = 'invalid_identity',
  'identidad no válida en el alta: rechazada sin crear nada');
select pg_temp.ok((select count(*) from public.characters where user_id = :U) = 2, 'el alta rechazada no deja pareja');

-- Edición: completar la identidad de una pareja anterior sin tocar su voz; luego cambiar identidad y voz a la vez.
select pg_temp.ok(public.partner_update(:U, :B, null, null, null, 'woman') = 'ok', 'completar la identidad de una pareja anterior');
select pg_temp.ok((select identity = 'woman' and voice_id = 'f-calida' and name = 'Nora' and portrait_path = 'd24/b.webp' from public.characters where id = :B),
  'la voz, el nombre y el retrato no cambian al completar la identidad');
select pg_temp.ok(public.partner_update(:U, :B, null, null, 'm-grave', 'man') = 'ok', 'cambiar identidad y voz juntas');
select pg_temp.ok((select identity = 'man' and voice_id = 'm-grave' from public.characters where id = :B), 'identidad y voz nuevas guardadas');
select pg_temp.ok(public.partner_update(:U, :B, 'Noa', null, null) = 'ok', 'firma anterior de edición (sin identidad)');
select pg_temp.ok((select identity = 'man' and name = 'Noa' from public.characters where id = :B), 'la firma anterior no borra la identidad');
select pg_temp.ok(public.partner_update(:U, :B, null, null, null, 'otra') = 'invalid_identity', 'identidad no válida en la edición: rechazada');
select pg_temp.ok((select identity = 'man' from public.characters where id = :B), 'tras el rechazo la identidad sigue igual');
select pg_temp.ok(public.partner_update(:O, :B, null, null, null, 'woman') = 'not_found', 'otro usuario no puede cambiar la identidad');
select pg_temp.ok((select identity = 'man' from public.characters where id = :B), 'la pareja ajena no cambia');

-- Restricción de la tabla (también ante escrituras directas con la clave de servicio).
do $$ begin
  begin update public.characters set identity = 'female' where id = 'd24d0101-0000-4000-8000-000000000001'; raise exception 'FAIL: check';
  exception when check_violation then raise warning 'PASS: la tabla rechaza identidades fuera de woman/man/nonbinary'; end;
end $$;

-- Permisos: el navegador (anon/authenticated) no ejecuta las funciones; lee la identidad de SUS parejas (RLS).
select pg_temp.ok(not has_function_privilege('authenticated', 'public.partner_create(uuid, uuid, text, text, integer, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.partner_update(uuid, uuid, text, text, text, text)', 'execute')
  and has_function_privilege('service_role', 'public.partner_update(uuid, uuid, text, text, text, text)', 'execute')
  and has_function_privilege('service_role', 'public.partner_create(uuid, uuid, text, text, integer, text, text)', 'execute'),
  'solo service_role ejecuta las funciones nuevas y las anteriores');
set role authenticated;
select set_config('request.jwt.claim.sub', 'd24d0002-0d24-4d24-8d24-d24d0d24d002', false);
select pg_temp.ok((select count(*) from public.characters where id in ('d24d0101-0000-4000-8000-000000000001', 'd24d0101-0000-4000-8000-000000000002')) = 0,
  'otro usuario no ve la identidad de parejas ajenas (RLS)');
select set_config('request.jwt.claim.sub', 'd24d0001-0d24-4d24-8d24-d24d0d24d001', false);
select pg_temp.ok((select string_agg(identity, ',' order by name) from public.characters where user_id = 'd24d0001-0d24-4d24-8d24-d24d0d24d001') = 'nonbinary,man',
  'el usuario lee la identidad de sus parejas');
reset role;
select set_config('request.jwt.claim.sub', '', false);
