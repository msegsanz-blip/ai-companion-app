-- 0023 · Bloque D1: memoria conversacional fiable.
--
-- Problema (auditoría D, hallazgo D-1): la memoria se actualizaba cuando el número de mensajes del usuario en la ventana
-- de historial (60 mensajes) era múltiplo de 4. Con la ventana llena ese número deja de cambiar y la memoria no vuelve a
-- actualizarse nunca. Los fallos eran silenciosos y dos peticiones simultáneas podían pisarse la memoria.
--
-- Cambios (no destructivos; no tocan precios, límites, planes ni datos existentes):
--   1. conversations: cursor de memoria (fecha del último mensaje ya incorporado), versión, fecha de actualización,
--      fallos consecutivos, momento del siguiente reintento y una reserva temporal (lease) para que solo una petición
--      actualice la memoria de una conversación a la vez.
--   2. memory_claim: reserva la actualización (o dice por qué no: otra en curso, en espera tras un fallo, no existe).
--   3. memory_save: guarda la memoria nueva SOLO si la reserva sigue siendo suya y la versión no ha cambiado (protege
--      también las futuras correcciones del usuario, fase D2), valida el formato y nunca hace retroceder el cursor.
--   4. memory_fail: anota el fallo y programa el reintento con espera creciente (1, 2, 4… minutos, máximo 60).
--   5. memory_release: libera la reserva sin cambios (no había nada pendiente).
-- Cada pareja tiene su propia conversación: la memoria es de la conversación (usuario + pareja) y todas las funciones
-- exigen que la conversación sea del usuario indicado. Solo el servidor (service_role) puede ejecutarlas; el navegador
-- sigue teniendo solo lectura (0009/0013).

alter table public.conversations add column if not exists memory_version integer not null default 0;
alter table public.conversations add column if not exists memory_cursor timestamptz;
alter table public.conversations add column if not exists memory_updated_at timestamptz;
alter table public.conversations add column if not exists memory_failures integer not null default 0;
alter table public.conversations add column if not exists memory_retry_at timestamptz;
alter table public.conversations add column if not exists memory_lease uuid;
alter table public.conversations add column if not exists memory_lease_until timestamptz;

-- Formato de la memoria (D1): lista de textos breves. El servidor limita a 25 de 200 caracteres; la base admite algo
-- más de margen para la fase D2 sin aceptar contenidos desmesurados.
create or replace function public.memory_is_valid(p_memory jsonb) returns boolean
language sql immutable set search_path = public as $$
  select jsonb_typeof(p_memory) = 'array'
     and jsonb_array_length(p_memory) <= 50
     and not exists (
       select 1 from jsonb_array_elements(p_memory) e
        where jsonb_typeof(e) <> 'string' or length(e #>> '{}') not between 1 and 300
     )
$$;

create or replace function public.memory_claim(p_user uuid, p_conversation uuid, p_lease_seconds integer default 90)
returns table (outcome text, lease uuid, memory jsonb, version integer, memory_cursor timestamptz, failures integer, retry_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare c public.conversations;
begin
  select * into c from public.conversations v where v.id = p_conversation and v.user_id = p_user for update;
  if not found then
    return query select 'not_found'::text, null::uuid, null::jsonb, null::integer, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;
  if c.memory_lease is not null and c.memory_lease_until > now() then
    return query select 'busy'::text, null::uuid, c.memory, c.memory_version, c.memory_cursor, c.memory_failures, c.memory_retry_at;
    return;
  end if;
  if c.memory_retry_at is not null and c.memory_retry_at > now() then
    return query select 'backoff'::text, null::uuid, c.memory, c.memory_version, c.memory_cursor, c.memory_failures, c.memory_retry_at;
    return;
  end if;
  update public.conversations v
     set memory_lease = gen_random_uuid(),
         memory_lease_until = now() + make_interval(secs => greatest(10, least(coalesce(p_lease_seconds, 90), 300)))
   where v.id = c.id
   returning v.memory_lease into c.memory_lease;
  return query select 'claimed'::text, c.memory_lease, c.memory, c.memory_version, c.memory_cursor, c.memory_failures, c.memory_retry_at;
end $$;

create or replace function public.memory_save(
  p_user uuid, p_conversation uuid, p_lease uuid, p_expected_version integer, p_memory jsonb, p_cursor timestamptz)
returns text
language plpgsql security definer set search_path = public as $$
declare c public.conversations;
begin
  if p_memory is null or not public.memory_is_valid(p_memory) or p_cursor is null then return 'invalid'; end if;
  select * into c from public.conversations v where v.id = p_conversation and v.user_id = p_user for update;
  if not found then return 'not_found'; end if;
  if p_lease is null or c.memory_lease is distinct from p_lease or c.memory_version <> p_expected_version then
    return 'conflict';
  end if;
  update public.conversations v
     set memory = p_memory,
         memory_version = c.memory_version + 1,
         memory_cursor = greatest(coalesce(c.memory_cursor, p_cursor), p_cursor),
         memory_updated_at = now(),
         memory_failures = 0,
         memory_retry_at = null,
         memory_lease = null,
         memory_lease_until = null
   where v.id = c.id;
  return 'saved';
end $$;

create or replace function public.memory_fail(p_user uuid, p_conversation uuid, p_lease uuid)
returns table (outcome text, failures integer, retry_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare c public.conversations; n integer; r timestamptz;
begin
  select * into c from public.conversations v where v.id = p_conversation and v.user_id = p_user for update;
  if not found then
    return query select 'not_found'::text, null::integer, null::timestamptz;
    return;
  end if;
  if p_lease is null or c.memory_lease is distinct from p_lease then
    return query select 'conflict'::text, c.memory_failures, c.memory_retry_at;
    return;
  end if;
  n := c.memory_failures + 1;
  r := now() + make_interval(mins => least(60, power(2, least(n - 1, 10))::integer));
  update public.conversations v
     set memory_failures = n, memory_retry_at = r, memory_lease = null, memory_lease_until = null
   where v.id = c.id;
  return query select 'recorded'::text, n, r;
end $$;

create or replace function public.memory_release(p_user uuid, p_conversation uuid, p_lease uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.conversations v
     set memory_lease = null, memory_lease_until = null
   where v.id = p_conversation and v.user_id = p_user and v.memory_lease = p_lease;
  return found;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'memory_is_valid(jsonb)',
    'memory_claim(uuid, uuid, integer)',
    'memory_save(uuid, uuid, uuid, integer, jsonb, timestamptz)',
    'memory_fail(uuid, uuid, uuid)',
    'memory_release(uuid, uuid, uuid)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
