-- 0018: Eliminación definitiva de cuenta.
--
-- Al borrar el usuario de Supabase Auth, la base de datos borra en cascada su perfil y todo lo que cuelga de él
-- (pareja, conversaciones, mensajes, memoria, multimedia, monedero, reservas, suscripción, contadores, aceptaciones).
-- Esta migración ajusta lo que NO debe desaparecer o NO debe conservar datos personales:
--   1. payments: registro contable obligatorio. Deja de borrarse en cascada; se conserva SIN vínculo con la persona
--      (user_id a NULL). Solo guarda importe, moneda, tipo, plan/paquete, estado, fecha y la referencia del proveedor.
--   2. moderation_events: se conserva la estadística (categoría, origen, fecha) sin usuario y SIN el extracto de texto.
--   3. account_deletions: registro mínimo del proceso (sin correo ni contenido) para reanudar borrados interrumpidos y
--      poder acreditar que se completaron. Solo accesible con la clave de servicio.
--   4. account_residue(): comprobación de que no queda ningún dato del usuario (base de datos, Auth y Storage).

/* ------------------------------------------------------------------ 1. Pagos: conservar, sin persona */

alter table public.payments alter column user_id drop not null;
do $$ declare c text; begin
  for c in select conname from pg_constraint
           where conrelid = 'public.payments'::regclass and contype = 'f'
             and conkey = array[(select attnum from pg_attribute where attrelid = 'public.payments'::regclass and attname = 'user_id')]
  loop
    execute format('alter table public.payments drop constraint %I', c);
  end loop;
end $$;
alter table public.payments add constraint payments_user_id_fkey
  foreign key (user_id) references public.profiles (id) on delete set null;

/* ------------------------------------------------- 2. Moderación: sin extracto tras borrar la cuenta */

create or replace function public.profiles_minimize_on_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.moderation_events set excerpt = null where user_id = old.id;
  return old;
end $$;
drop trigger if exists profiles_minimize_on_delete on public.profiles;
create trigger profiles_minimize_on_delete before delete on public.profiles
  for each row execute function public.profiles_minimize_on_delete();

/* ------------------------------------------------------- 3. Registro del proceso de borrado */

create table if not exists public.account_deletions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,                       -- sin clave foránea: debe sobrevivir al borrado (identificador seudónimo)
  status text not null default 'in_progress' check (status in ('in_progress', 'completed')),
  step text not null default 'started',
  stripe_customers text[] not null default '{}', -- referencias de cliente de Stripe a cancelar/borrar (para reanudar)
  attempts integer not null default 1,
  lease_until timestamptz,                     -- una sola ejecución a la vez; caduca si el proceso se interrumpe
  last_error text,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
create unique index if not exists account_deletions_open on public.account_deletions (user_id) where status = 'in_progress';
alter table public.account_deletions enable row level security; -- sin políticas: el navegador no tiene acceso
revoke all on public.account_deletions from public, anon, authenticated;
grant select, insert, update on public.account_deletions to service_role;

-- Inicia o reanuda el borrado del usuario. Devuelve la fila, o nada si otra ejecución lo tiene en curso.
create or replace function public.account_deletion_begin(p_user uuid, p_lease_seconds integer default 300)
returns setof public.account_deletions language plpgsql security definer set search_path = public as $$
declare d public.account_deletions;
begin
  if p_user is null then raise exception 'user_required'; end if;
  perform pg_advisory_xact_lock(hashtext('account_deletion:' || p_user::text));
  select * into d from public.account_deletions where user_id = p_user and status = 'in_progress' for update;
  if d.id is null then
    insert into public.account_deletions (user_id, lease_until) values (p_user, now() + make_interval(secs => p_lease_seconds))
    returning * into d;
    return next d; return;
  end if;
  if d.lease_until is not null and d.lease_until > now() then return; end if; -- otra ejecución activa
  update public.account_deletions
     set attempts = attempts + 1, lease_until = now() + make_interval(secs => p_lease_seconds), updated_at = now()
   where id = d.id returning * into d;
  return next d;
end $$;

-- Anota el paso alcanzado (y el error, si lo hubo). Un error libera la ejecución para poder reintentar.
create or replace function public.account_deletion_step(p_id uuid, p_step text, p_error text default null,
  p_customers text[] default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.account_deletions
     set step = p_step,
         last_error = left(p_error, 300),
         stripe_customers = case when p_customers is null then stripe_customers
                                 else array(select distinct unnest(stripe_customers || p_customers)) end,
         lease_until = case when p_error is null then lease_until else null end,
         updated_at = now()
   where id = p_id and status = 'in_progress';
end $$;

/* ------------------------------------------------------- 4. Comprobación de datos huérfanos */

-- Filas que siguen asociadas al usuario. Una cuenta bien borrada devuelve 0 en todas.
-- payments no aparece: se conserva sin user_id (contabilidad) y se comprueba que ninguna fila lo mantenga.
create or replace function public.account_residue(p_user uuid)
returns table (source text, n bigint) language plpgsql stable security definer set search_path = public as $$
begin
  return query
    select 'auth.users', count(*) from auth.users where id = p_user union all
    select 'profiles', count(*) from public.profiles where id = p_user union all
    select 'characters', count(*) from public.characters where user_id = p_user union all
    select 'conversations', count(*) from public.conversations where user_id = p_user union all
    select 'messages', count(*) from public.messages m join public.conversations c on c.id = m.conversation_id where c.user_id = p_user union all
    select 'memories', count(*) from public.memories m join public.conversations c on c.id = m.conversation_id where c.user_id = p_user union all
    select 'legal_acceptances', count(*) from public.legal_acceptances where user_id = p_user union all
    select 'wallets', count(*) from public.wallets where user_id = p_user union all
    select 'wallet_ledger', count(*) from public.wallet_ledger where user_id = p_user union all
    select 'generation_holds', count(*) from public.generation_holds where user_id = p_user union all
    select 'media_items', count(*) from public.media_items where user_id = p_user union all
    select 'subscriptions', count(*) from public.subscriptions where user_id = p_user union all
    select 'trial_state', count(*) from public.trial_state where user_id = p_user union all
    select 'usage_counters', count(*) from public.usage_counters where user_id = p_user union all
    select 'payment_customers', count(*) from public.payment_customers where user_id = p_user union all
    select 'admins', count(*) from public.admins where user_id = p_user union all
    select 'payments', count(*) from public.payments where user_id = p_user union all
    select 'payment_events', count(*) from public.payment_events where user_id = p_user union all
    select 'moderation_events', count(*) from public.moderation_events where user_id = p_user union all
    select 'storage.objects', count(*) from storage.objects
      where bucket_id in ('media', 'locked') and name like p_user::text || '/%';
end $$;

-- Cierra el borrado solo si no queda nada del usuario.
create or replace function public.account_deletion_finish(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare d public.account_deletions; left_over text;
begin
  select * into d from public.account_deletions where id = p_id for update;
  if d.id is null then raise exception 'not_found'; end if;
  if d.status = 'completed' then return 'completed'; end if;
  select string_agg(r.source || '=' || r.n, ', ') into left_over from public.account_residue(d.user_id) r where r.n > 0;
  if left_over is not null then
    update public.account_deletions set last_error = left('residue: ' || left_over, 300), lease_until = null, updated_at = now()
     where id = p_id;
    return 'residue: ' || left_over;
  end if;
  update public.account_deletions
     set status = 'completed', step = 'completed', last_error = null, lease_until = null, completed_at = now(), updated_at = now()
   where id = p_id;
  return 'completed';
end $$;

-- Borrados interrumpidos (sin ejecución activa) para reanudarlos desde una tarea programada.
create or replace function public.account_deletion_pending(p_limit integer default 20)
returns setof public.account_deletions language sql stable security definer set search_path = public as $$
  select * from public.account_deletions
   where status = 'in_progress' and (lease_until is null or lease_until < now())
   order by updated_at limit p_limit
$$;

do $$ declare f text; begin
  foreach f in array array['account_deletion_begin(uuid,integer)', 'account_deletion_step(uuid,text,text,text[])',
                           'account_residue(uuid)', 'account_deletion_finish(uuid)', 'account_deletion_pending(integer)',
                           'profiles_minimize_on_delete()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
