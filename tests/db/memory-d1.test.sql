-- Bloque D1 (migración 0023): memoria con cursor, versión, reserva temporal (lease), fallos con espera creciente y
-- aislamiento por usuario y por pareja. Sin cambios de precios, planes ni límites.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;

-- U: usuario con dos parejas (conversaciones C1 y C2) · O: otro usuario con su pareja (C3)
insert into auth.users (id, email, email_confirmed_at) values
  ('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'mem-user@test.local', now()),
  ('d1d1d1d1-0002-4d1d-8d1d-d1d1d1d1d1d1', 'mem-other@test.local', now());
select public.billing_ensure_user(u) from (values ('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1'::uuid), ('d1d1d1d1-0002-4d1d-8d1d-d1d1d1d1d1d1')) v(u);
insert into public.characters (id, user_id, name, appearance, age, portrait_path) values
  ('d1d1d1d1-c001-4000-8000-000000000001', 'd1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'Lucía', 'Mujer morena', 30, 'p1.webp'),
  ('d1d1d1d1-c002-4000-8000-000000000002', 'd1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'Marta', 'Mujer rubia', 34, 'p2.webp'),
  ('d1d1d1d1-c003-4000-8000-000000000003', 'd1d1d1d1-0002-4d1d-8d1d-d1d1d1d1d1d1', 'Elena', 'Mujer pelirroja', 29, 'p3.webp');
insert into public.conversations (id, user_id, character_id, memory) values
  ('d1d1d1d1-a001-4000-8000-000000000001', 'd1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-c001-4000-8000-000000000001', '["Se llama Ana"]'),
  ('d1d1d1d1-a002-4000-8000-000000000002', 'd1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-c002-4000-8000-000000000002', '["Le gusta el mar"]'),
  ('d1d1d1d1-a003-4000-8000-000000000003', 'd1d1d1d1-0002-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-c003-4000-8000-000000000003', '[]');

create temp table t (k text primary key, v text);
grant all on t to public;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$
  insert into t values (k, v) on conflict (k) do update set v = excluded.v $$;
create or replace function pg_temp.get(k text) returns text language sql as $$ select v from t where t.k = $1 $$;

-- Valores iniciales: la memoria existente se conserva y el resto de columnas arranca vacío.
select pg_temp.ok((select memory = '["Se llama Ana"]'::jsonb and memory_version = 0 and memory_cursor is null and memory_failures = 0
  and memory_retry_at is null and memory_lease is null from public.conversations where id = 'd1d1d1d1-a001-4000-8000-000000000001'),
  '0023: la memoria existente se conserva; versión 0, sin cursor, sin fallos ni reserva');

-- Reserva
select pg_temp.put('c1', (select outcome || '|' || lease || '|' || memory::text || '|' || version
  from public.memory_claim('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001')));
select pg_temp.put('lease1', split_part(pg_temp.get('c1'), '|', 2));
select pg_temp.ok(pg_temp.get('c1') like 'claimed|%|["Se llama Ana"]|0', 'claim: reserva concedida con la memoria y la versión actuales');
select pg_temp.ok((select outcome from public.memory_claim('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001')) = 'busy',
  'claim: una segunda reserva mientras la primera sigue vigente → busy (sin segunda llamada al modelo)');
select pg_temp.ok((select outcome from public.memory_claim('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a002-4000-8000-000000000002')) = 'claimed',
  'claim: la otra pareja del mismo usuario es independiente (su reserva se concede)');

-- Aislamiento entre usuarios: nunca sobre una conversación ajena.
select pg_temp.ok((select outcome from public.memory_claim('d1d1d1d1-0002-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001')) = 'not_found',
  'aislamiento: otro usuario no puede reservar la memoria de una conversación ajena');
select pg_temp.ok(public.memory_save('d1d1d1d1-0002-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease1')::uuid, 0, '["Robado"]', now()) = 'not_found',
  'aislamiento: otro usuario no puede guardar en una conversación ajena, ni con la reserva correcta');
select pg_temp.ok((select outcome from public.memory_fail('d1d1d1d1-0002-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease1')::uuid)) = 'not_found',
  'aislamiento: otro usuario no puede anotar fallos en una conversación ajena');

-- Validación del formato
select pg_temp.ok(public.memory_save('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease1')::uuid, 0, '{"facts":[]}', now()) = 'invalid'
  and public.memory_save('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease1')::uuid, 0, '[1, 2]', now()) = 'invalid'
  and public.memory_save('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease1')::uuid, 0, '[""]', now()) = 'invalid'
  and public.memory_save('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease1')::uuid, 0, to_jsonb(array[repeat('x', 301)]), now()) = 'invalid'
  and public.memory_save('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease1')::uuid, 0, (select jsonb_agg('dato ' || i) from generate_series(1, 51) i), now()) = 'invalid'
  and public.memory_save('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease1')::uuid, 0, '["ok"]', null) = 'invalid',
  'save: rechaza formatos no válidos (no lista, no texto, vacío, >300 caracteres, >50 datos, sin cursor)');
select pg_temp.ok((select memory = '["Se llama Ana"]'::jsonb and memory_version = 0 from public.conversations where id = 'd1d1d1d1-a001-4000-8000-000000000001'),
  'save: un intento no válido no cambia la memoria ni la versión');

-- Conflictos
select pg_temp.ok(public.memory_save('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', gen_random_uuid(), 0, '["Se llama Ana", "Vive en Bilbao"]', now()) = 'conflict',
  'save: con una reserva que no es la vigente → conflict');
select pg_temp.ok(public.memory_save('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease1')::uuid, 7, '["Se llama Ana", "Vive en Bilbao"]', now()) = 'conflict',
  'save: con una versión distinta (otra escritura entretanto) → conflict');

-- Guardado correcto
select pg_temp.put('cur1', (now() - interval '10 min')::text);
select pg_temp.ok(public.memory_save('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease1')::uuid, 0, '["Se llama Ana", "Vive en Bilbao"]', pg_temp.get('cur1')::timestamptz) = 'saved',
  'save: con la reserva y la versión vigentes → saved');
select pg_temp.ok((select memory = '["Se llama Ana", "Vive en Bilbao"]'::jsonb and memory_version = 1 and memory_cursor = pg_temp.get('cur1')::timestamptz
  and memory_updated_at is not null and memory_lease is null and memory_lease_until is null from public.conversations where id = 'd1d1d1d1-a001-4000-8000-000000000001'),
  'save: memoria, versión 1, cursor y fecha guardados; reserva liberada');
select pg_temp.ok(public.memory_save('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease1')::uuid, 1, '["Otra cosa"]', now()) = 'conflict',
  'save: la misma reserva no sirve dos veces (ya liberada) → conflict');
select pg_temp.ok((select memory = '["Le gusta el mar"]'::jsonb and memory_version = 0 from public.conversations where id = 'd1d1d1d1-a002-4000-8000-000000000002')
  and (select memory = '[]'::jsonb from public.conversations where id = 'd1d1d1d1-a003-4000-8000-000000000003'),
  'aislamiento: guardar la memoria de una pareja no toca la de la otra pareja ni la de otro usuario');

-- El cursor nunca retrocede
select pg_temp.put('lease2', (select lease::text from public.memory_claim('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001')));
select pg_temp.ok(public.memory_save('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease2')::uuid, 1, '["Se llama Ana", "Vive en Bilbao"]', now() - interval '1 day') = 'saved', 'save: guardado con un cursor anterior');
select pg_temp.ok((select memory_cursor = pg_temp.get('cur1')::timestamptz and memory_version = 2 from public.conversations where id = 'd1d1d1d1-a001-4000-8000-000000000001'),
  'save: el cursor nunca retrocede (se queda en el más reciente)');

-- Fallos y espera creciente
select pg_temp.put('lease3', (select lease::text from public.memory_claim('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001')));
select pg_temp.ok((select outcome = 'conflict' from public.memory_fail('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', gen_random_uuid())),
  'fail: con una reserva que no es la vigente → conflict (no anota nada)');
select pg_temp.ok((select outcome = 'recorded' and failures = 1 and retry_at between now() + interval '55 s' and now() + interval '65 s'
  from public.memory_fail('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease3')::uuid)),
  'fail: primer fallo → reintento en 1 minuto');
select pg_temp.ok((select memory = '["Se llama Ana", "Vive en Bilbao"]'::jsonb and memory_version = 2 and memory_lease is null from public.conversations where id = 'd1d1d1d1-a001-4000-8000-000000000001'),
  'fail: un fallo conserva la memoria y la versión, y libera la reserva');
select pg_temp.ok((select outcome from public.memory_claim('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001')) = 'backoff',
  'claim: durante la espera tras un fallo → backoff (sin llamar al modelo)');
update public.conversations set memory_retry_at = now() - interval '1 s' where id = 'd1d1d1d1-a001-4000-8000-000000000001';
select pg_temp.put('lease4', (select lease::text from public.memory_claim('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001')));
select pg_temp.ok(pg_temp.get('lease4') is not null, 'claim: pasada la espera se puede reintentar');
select pg_temp.ok((select failures = 2 and retry_at between now() + interval '115 s' and now() + interval '125 s'
  from public.memory_fail('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease4')::uuid)),
  'fail: segundo fallo seguido → reintento en 2 minutos');
update public.conversations set memory_failures = 20, memory_retry_at = now() - interval '1 s' where id = 'd1d1d1d1-a001-4000-8000-000000000001';
select pg_temp.put('lease5', (select lease::text from public.memory_claim('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001')));
select pg_temp.ok((select failures = 21 and retry_at between now() + interval '59 min' and now() + interval '61 min'
  from public.memory_fail('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease5')::uuid)),
  'fail: la espera tiene un máximo de 60 minutos');
update public.conversations set memory_retry_at = now() - interval '1 s' where id = 'd1d1d1d1-a001-4000-8000-000000000001';
select pg_temp.put('lease6', (select lease::text from public.memory_claim('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001')));
select pg_temp.ok(public.memory_save('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease6')::uuid, 2, '["Se llama Ana", "Vive en Bilbao", "Trabaja de enfermera"]', now()) = 'saved',
  'save: tras fallos, un guardado correcto');
select pg_temp.ok((select memory_failures = 0 and memory_retry_at is null and memory_version = 3 from public.conversations where id = 'd1d1d1d1-a001-4000-8000-000000000001'),
  'save: un guardado correcto pone a cero los fallos y quita la espera');

-- Reserva caducada (función cortada a medias): otra petición la recupera y la antigua ya no puede guardar.
select pg_temp.put('lease7', (select lease::text from public.memory_claim('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001')));
update public.conversations set memory_lease_until = now() - interval '1 s' where id = 'd1d1d1d1-a001-4000-8000-000000000001';
select pg_temp.put('lease8', (select lease::text from public.memory_claim('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001')));
select pg_temp.ok(pg_temp.get('lease8') is not null and pg_temp.get('lease8') <> pg_temp.get('lease7'), 'claim: una reserva caducada se puede volver a reservar');
select pg_temp.ok(public.memory_save('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease7')::uuid, 3, '["Pisado"]', now()) = 'conflict',
  'save: la petición con la reserva caducada no pisa la memoria → conflict');
select pg_temp.ok(not public.memory_release('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease7')::uuid)
  and public.memory_release('d1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a001-4000-8000-000000000001', pg_temp.get('lease8')::uuid),
  'release: solo libera la reserva vigente');
select pg_temp.ok((select memory_lease is null and memory_version = 3 and jsonb_array_length(memory) = 3 from public.conversations where id = 'd1d1d1d1-a001-4000-8000-000000000001'),
  'release: libera sin cambiar memoria ni versión');
select public.memory_claim('d1d1d1d1-0002-4d1d-8d1d-d1d1d1d1d1d1', 'd1d1d1d1-a003-4000-8000-000000000003', 100000);
select pg_temp.ok((select memory_lease_until <= now() + interval '301 s' from public.conversations where id = 'd1d1d1d1-a003-4000-8000-000000000003'),
  'claim: la duración de la reserva tiene un máximo de 5 minutos');

-- Permisos: solo el servidor (service_role). El navegador (authenticated/anon) no puede ejecutar ni escribir.
select pg_temp.ok(not has_function_privilege('authenticated', 'public.memory_claim(uuid,uuid,integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.memory_save(uuid,uuid,uuid,integer,jsonb,timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.memory_fail(uuid,uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.memory_release(uuid,uuid,uuid)', 'execute')
  and not has_function_privilege('anon', 'public.memory_save(uuid,uuid,uuid,integer,jsonb,timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.memory_save(uuid,uuid,uuid,integer,jsonb,timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.memory_claim(uuid,uuid,integer)', 'execute'),
  'permisos: las funciones de memoria solo las ejecuta service_role');
select pg_temp.ok(not has_table_privilege('authenticated', 'public.conversations', 'update')
  and not has_column_privilege('authenticated', 'public.conversations', 'memory', 'update')
  and not has_column_privilege('authenticated', 'public.conversations', 'memory_cursor', 'update'),
  'permisos: el navegador no puede modificar la memoria ni el cursor directamente');
select pg_temp.ok((select relrowsecurity from pg_class where oid = 'public.conversations'::regclass), 'RLS sigue activado en conversations');

-- RLS: un usuario autenticado solo ve sus conversaciones (y su memoria).
set role authenticated;
select set_config('request.jwt.claim.sub', 'd1d1d1d1-0002-4d1d-8d1d-d1d1d1d1d1d1', false);
select pg_temp.ok((select count(*) from public.conversations where id in ('d1d1d1d1-a001-4000-8000-000000000001', 'd1d1d1d1-a002-4000-8000-000000000002')) = 0
  and (select count(*) from public.conversations where id = 'd1d1d1d1-a003-4000-8000-000000000003') = 1,
  'RLS: otro usuario no ve la memoria de conversaciones ajenas; sí la suya');
reset role;
select set_config('request.jwt.claim.sub', '', false);

-- Compatibilidad con el código anterior a D1 (desplegado hoy): guardaba la memoria con un UPDATE directo como
-- service_role. Con 0023 aplicada sigue funcionando y no altera el cursor ni la versión.
set role service_role;
update public.conversations set memory = '["Guardado por el código anterior"]' where id = 'd1d1d1d1-a002-4000-8000-000000000002' and user_id = 'd1d1d1d1-0001-4d1d-8d1d-d1d1d1d1d1d1';
reset role;
select pg_temp.ok((select memory = '["Guardado por el código anterior"]'::jsonb from public.conversations where id = 'd1d1d1d1-a002-4000-8000-000000000002'),
  'compatibilidad: el código anterior a D1 (UPDATE directo con service_role) sigue guardando la memoria con 0023 aplicada');
