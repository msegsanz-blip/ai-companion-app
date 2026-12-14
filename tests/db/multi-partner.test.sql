-- Varias parejas por cuenta (0019, reglas de 0025): límite por plan (prueba 1, Basic 2, Premium 3) que es también el
-- máximo de parejas conservadas; sin bloqueo automático (si sobran, el usuario elige y no se borra nada); sin
-- suscripción, una pareja elegida; borrado de una sola pareja, aislamiento entre usuarios y retratos por pareja.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;
create or replace function pg_temp.mk(u uuid, n text) returns text language sql as $$
  select public.partner_create(u, gen_random_uuid(), n, 'Descripción física de ' || n, 30, u || '/x/portrait.webp', 'f-calida')
$$;
create or replace function pg_temp.pid(u uuid, n text) returns uuid language sql as $$ select id from public.characters where user_id = u and name = n $$;
create or replace function pg_temp.active(u uuid) returns text language sql as $$
  select coalesce(string_agg(name, ',' order by name), '') from public.characters where user_id = u and active
$$;
create or replace function pg_temp.plan(u uuid, p text, st text default 'active') returns void language sql as $$
  insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end)
  values (u, p, st, now() - interval '1 day', now() + interval '29 days')
  on conflict (user_id) do update set plan_id = excluded.plan_id, status = excluded.status
$$;

\set T '''e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1'''
\set B '''e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2'''
\set P '''e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3'''
\set X '''e4e4e4e4-e4e4-4e4e-8e4e-e4e4e4e4e4e4'''
insert into auth.users (id, email) values (:T, 'trial@test.local'), (:B, 'basic@test.local'), (:P, 'premium@test.local'), (:X, 'otro@test.local');
select pg_temp.plan(:B, 'basic');
select pg_temp.plan(:P, 'premium');

-- Límites por plan.
select pg_temp.ok(public.partners_limit(:T) = 1 and public.partners_limit(:B) = 2 and public.partners_limit(:P) = 3, 'límite de parejas activas: prueba 1, Basic 2, Premium 3');
select pg_temp.ok(pg_temp.mk(:T, 'Ana') = 'created', 'prueba gratuita: crea 1 pareja');
select pg_temp.ok(pg_temp.mk(:T, 'Bea') = 'account_limit', 'prueba gratuita: la 2.ª se rechaza (máximo del plan)');
select pg_temp.ok(pg_temp.mk(:B, 'Ana') = 'created' and pg_temp.mk(:B, 'Bea') = 'created', 'Basic: crea 2 parejas');
select pg_temp.ok(pg_temp.mk(:B, 'Cris') = 'account_limit', 'Basic: la 3.ª se rechaza (máximo del plan)');
select pg_temp.ok(pg_temp.mk(:P, 'Ana') = 'created' and pg_temp.mk(:P, 'Bea') = 'created' and pg_temp.mk(:P, 'Cris') = 'created', 'Premium: crea 3 parejas');
select pg_temp.ok(pg_temp.mk(:P, 'Dani') = 'account_limit', 'Premium: la 4.ª se rechaza (máximo del plan: 3)');
select pg_temp.ok((select count(*) from public.characters where user_id = :P) = 3 and (select count(*) from public.conversations where user_id = :P) = 3,
  'cada pareja tiene su propia conversación');

-- Conversaciones y memoria independientes.
insert into public.messages (conversation_id, role, content)
  select v.id, 'user', 'mensaje para ' || c.name from public.conversations v join public.characters c on c.id = v.character_id where v.user_id = :P;
update public.conversations v set memory = jsonb_build_array('recuerdo de ' || c.name) from public.characters c where c.id = v.character_id and v.user_id = :P;
select pg_temp.ok((select bool_and(m.content = 'mensaje para ' || c.name and v.memory = jsonb_build_array('recuerdo de ' || c.name))
                     from public.messages m join public.conversations v on v.id = m.conversation_id join public.characters c on c.id = v.character_id
                    where v.user_id = :P), 'mensajes y memoria de cada pareja no se mezclan');

-- Acceso: activa, de otro usuario.
select pg_temp.ok(public.partner_access(:P, pg_temp.pid(:P, 'Ana'), true) = 'active', 'acceso a una pareja activa propia');
select pg_temp.ok(public.partner_access(:X, pg_temp.pid(:P, 'Ana')) = 'not_found', 'otro usuario no accede a la pareja (not_found)');
select pg_temp.ok(public.partner_delete(:X, pg_temp.pid(:P, 'Ana')) = 'not_found' and pg_temp.pid(:P, 'Ana') is not null, 'otro usuario no puede borrar la pareja');
select pg_temp.ok(public.partners_set_active(:X, array[pg_temp.pid(:P, 'Ana')]) = 'not_found', 'otro usuario no puede activar la pareja');
select pg_temp.ok(public.partner_update(:X, pg_temp.pid(:P, 'Ana'), 'Hack', null, null) = 'not_found' and pg_temp.pid(:P, 'Ana') is not null, 'otro usuario no puede editar la pareja');

-- Bajada de plan Premium → Basic SIN selección previa (p. ej. desde el portal): nada se bloquea automáticamente ni se
-- borra; hasta que el usuario elige, ninguna tiene interacción.
update public.characters set last_used_at = now() - interval '3 hours' where id = pg_temp.pid(:P, 'Ana');
update public.characters set last_used_at = now() - interval '1 hours' where id = pg_temp.pid(:P, 'Bea');
update public.characters set last_used_at = now() - interval '2 hours' where id = pg_temp.pid(:P, 'Cris');
select pg_temp.plan(:P, 'basic');
select pg_temp.ok(public.partners_limit(:P) = 2, 'tras bajar a Basic el límite es 2 (sin esperar a ningún proceso)');
select pg_temp.ok(public.partner_interactive(:P, pg_temp.pid(:P, 'Ana')) = 'selection_required' and public.partner_interactive(:P, pg_temp.pid(:P, 'Bea')) = 'selection_required'
  and public.partner_access(:P, pg_temp.pid(:P, 'Bea')) = 'inactive', 'con más parejas que el límite no se elige automáticamente: hay que elegir (ninguna queda bloqueada por uso)');
select pg_temp.ok(pg_temp.active(:P) = 'Ana,Bea,Cris', 'la columna active no se modifica (sin bloqueo automático)');
select pg_temp.ok((select count(*) from public.characters where user_id = :P and deleted_at is null) = 3 and (select count(*) from public.messages m join public.conversations v on v.id = m.conversation_id where v.user_id = :P) = 3,
  'la bajada de plan no borra ni retira parejas ni conversaciones');
select pg_temp.ok(pg_temp.mk(:P, 'Dani') = 'account_limit', 'con 3 conservadas y límite 2 no se puede crear otra');
-- El usuario elige con cuáles interactúa.
select pg_temp.ok(public.partners_set_active(:P, array[pg_temp.pid(:P, 'Ana'), pg_temp.pid(:P, 'Bea'), pg_temp.pid(:P, 'Cris')]) = 'too_many', 'no puede elegir más de las que permite el plan');
select pg_temp.ok(public.partners_select(:P, array[]::uuid[]) = 'empty', 'una selección vacía no vale');
select pg_temp.ok(public.partners_set_active(:P, array[pg_temp.pid(:P, 'Ana'), pg_temp.pid(:P, 'Bea')]) = 'ok', 'elige con qué parejas interactúa');
select pg_temp.ok(public.partner_access(:P, pg_temp.pid(:P, 'Cris')) = 'inactive' and public.partner_interactive(:P, pg_temp.pid(:P, 'Cris')) = 'not_selected'
  and public.partner_access(:P, pg_temp.pid(:P, 'Ana')) = 'active', 'las elegidas tienen acceso; la otra se conserva sin interacción');
select pg_temp.ok((select active_count from public.partners_state(:P)) = 2 and (select held from public.partners_state(:P)) = 3, 'estado: 3 conservadas, 2 con interacción');
select pg_temp.ok(public.partners_set_active(:P, array[pg_temp.pid(:P, 'Ana'), pg_temp.pid(:P, 'Ana')]) = 'ok', 'ids repetidos no cuentan dos veces');
select public.partners_set_active(:P, array[pg_temp.pid(:P, 'Ana'), pg_temp.pid(:P, 'Bea')]);

-- Cancelación (fin del periodo): sin suscripción y sin prueba (ya tuvo plan) → credits_only: 1 pareja elegida.
update public.subscriptions set status = 'canceled' where user_id = :P;
select pg_temp.ok((select state from public.account_entitlement(:P)) = 'credits_only' and public.partners_limit(:P) = 1, 'cancelada: sin prueba nueva; 1 pareja con interacción');
select pg_temp.ok(public.partner_interactive(:P, pg_temp.pid(:P, 'Ana')) = 'selection_required', 'la selección anterior (2) ya no vale: el usuario vuelve a elegir, nada automático');
select pg_temp.ok(public.partner_can_create(:P) = 'plan_limit', 'sin suscripción no se crean parejas');
select pg_temp.ok(public.partners_select(:P, array[pg_temp.pid(:P, 'Bea')]) = 'ok' and public.partner_access(:P, pg_temp.pid(:P, 'Bea')) = 'active'
  and public.partner_access(:P, pg_temp.pid(:P, 'Ana')) = 'inactive', 'elige una pareja para seguir con créditos');
select pg_temp.ok((select count(*) from public.characters where user_id = :P and deleted_at is null) = 3 and pg_temp.active(:P) = 'Ana,Bea,Cris',
  'cancelada: las 3 se conservan, sin retirar ni bloquear nada');
update public.subscriptions set status = 'active', current_period_end = now() - interval '1 minute' where user_id = :P;
select pg_temp.ok(public.partners_limit(:P) = 1 and (select state from public.account_entitlement(:P)) = 'credits_only', 'periodo vencido sin renovar: 1 pareja');
update public.subscriptions set current_period_end = now() + interval '29 days' where user_id = :P;

-- Subida a Premium: todas con interacción.
select pg_temp.plan(:P, 'premium');
select pg_temp.ok(public.partner_access(:P, pg_temp.pid(:P, 'Ana')) = 'active' and public.partner_access(:P, pg_temp.pid(:P, 'Bea')) = 'active'
  and public.partner_access(:P, pg_temp.pid(:P, 'Cris')) = 'active', 'al subir a Premium las 3 tienen interacción');

-- Borrar una sola pareja.
do $$ declare u uuid := 'e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3'; c uuid; v uuid; m uuid; h uuid; begin
  c := pg_temp.pid(u, 'Cris');
  select id into v from public.conversations where character_id = c;
  insert into public.memories (conversation_id, fact) values (v, 'le gusta el mar');
  insert into public.media_items (user_id, character_id, kind, original_path, original_bucket, preview_path, locked)
    values (u, c, 'photo', u || '/o.webp', 'locked', u || '/p.webp', true) returning id into m;
  insert into public.messages (conversation_id, role, kind, content, media_item_id) values (v, 'assistant', 'image', 'foto', m);
  insert into public.generation_holds (user_id, kind, source, status, idempotency_key, media_id) values (u, 'photo', 'plan', 'captured', 'mp-del-' || m, m) returning id into h;
  perform pg_temp.ok(public.partner_delete(u, c) = 'deleted', 'se elimina una sola pareja');
  perform pg_temp.ok(not exists (select 1 from public.conversations where id = v) and not exists (select 1 from public.messages where conversation_id = v)
    and not exists (select 1 from public.memories where conversation_id = v) and not exists (select 1 from public.media_items where id = m),
    'con ella se borran su conversación, mensajes, memoria y multimedia');
  perform pg_temp.ok((select media_id is null and status = 'captured' from public.generation_holds where id = h), 'la reserva cobrada se conserva (registro contable) sin el enlace');
  perform pg_temp.ok(pg_temp.active(u) = 'Ana,Bea' and (select count(*) from public.messages mm join public.conversations vv on vv.id = mm.conversation_id where vv.user_id = u) = 2,
    'las otras parejas y sus conversaciones no se tocan');
end $$;
select pg_temp.ok(pg_temp.mk(:P, 'Dani') = 'created', 'tras eliminar una, se puede crear otra');

-- Eliminar una pareja libera hueco.
select pg_temp.plan(:B, 'basic');
select pg_temp.ok(pg_temp.active(:B) = 'Ana,Bea', 'Basic con 2 parejas');
select pg_temp.plan(:B, 'premium');
select pg_temp.ok(pg_temp.mk(:B, 'Cris') = 'created', 'Basic → Premium: puede crear la 3.ª');
select pg_temp.plan(:B, 'basic');
select pg_temp.ok(public.partner_interactive(:B, pg_temp.pid(:B, 'Cris')) = 'selection_required', 'Premium → Basic con 3: hay que elegir');
select public.partner_delete(:B, pg_temp.pid(:B, 'Cris'));
select pg_temp.ok(public.partner_access(:B, pg_temp.pid(:B, 'Ana')) = 'active' and public.partner_access(:B, pg_temp.pid(:B, 'Bea')) = 'active'
  and (select count(*) from public.characters where user_id = :B) = 2, 'al eliminar una, las otras 2 caben en el plan y tienen interacción');

-- Retratos: hasta 5 por pareja nueva; sin hueco no se genera ninguno.
select pg_temp.ok((select outcome from public.billing_portrait_attempt(:T)) = 'account_limit', 'prueba con 1 pareja: no se genera retrato (sin hueco, sin coste)');
select pg_temp.ok((select outcome from public.billing_portrait_attempt(:P)) = 'account_limit', 'cuenta con 3 parejas: no se genera retrato');
insert into auth.users (id, email) values ('e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e5e5e5', 'retratos@test.local');
select pg_temp.plan('e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e5e5e5', 'premium');
do $$ declare u uuid := 'e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e5e5e5'; i int; begin
  for i in 1..5 loop perform public.billing_portrait_attempt(u); end loop;
  perform pg_temp.ok((select outcome from public.billing_portrait_attempt(u)) = 'limit_reached', 'pareja nueva: máximo 5 retratos');
  perform pg_temp.mk(u, 'Una');
  perform pg_temp.ok((select outcome from public.billing_portrait_attempt(u)) = 'allowed', 'al crear la pareja, la siguiente tiene otros 5 retratos');
  for i in 1..4 loop perform public.billing_portrait_attempt(u); end loop;
  perform pg_temp.ok((select outcome from public.billing_portrait_attempt(u)) = 'limit_reached', 'segunda pareja: también máximo 5');
end $$;

-- Navegador (RLS): solo lee sus parejas y no puede activarlas ni crearlas por su cuenta.
set role authenticated; set request.jwt.claim.sub = 'e4e4e4e4-e4e4-4e4e-8e4e-e4e4e4e4e4e4';
select pg_temp.ok((select count(*) from public.characters) = 0, 'otro usuario no ve las parejas ajenas (RLS)');
reset role;
set role authenticated; set request.jwt.claim.sub = 'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2';
select pg_temp.ok((select count(*) from public.characters) = 2, 'el usuario lee sus parejas');
do $$ begin
  update public.characters set active = true;
  raise exception 'FAIL: el navegador activó una pareja';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede activar parejas'; end $$;
do $$ begin
  insert into public.characters (user_id, name, appearance, portrait_path) values ('e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2', 'Extra', 'Descripción larga', 'x');
  raise exception 'FAIL: el navegador creó una pareja';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede crear parejas saltándose el límite'; end $$;
do $$ begin
  perform public.partner_create('e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2', gen_random_uuid(), 'X', 'Descripción larga', 30, 'x', null);
  raise exception 'FAIL: el navegador ejecutó partner_create';
exception when insufficient_privilege then raise warning 'PASS: solo el servidor ejecuta las funciones de parejas'; end $$;
reset role;

-- Borrar la cuenta borra todas sus parejas.
delete from auth.users where id = :P;
select pg_temp.ok((select sum(n) from public.account_residue(:P)) = 0 and not exists (select 1 from public.characters where user_id = :P),
  'eliminar la cuenta borra todas sus parejas y sus datos');
select pg_temp.ok((select count(*) from public.characters where user_id = :B) = 2, 'otras cuentas no se ven afectadas');
