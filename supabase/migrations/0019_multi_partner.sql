-- Kascai: varias parejas por cuenta según el plan (aprobado 2026-12-10).
--
-- - Parejas ACTIVAS (se puede chatear y generar contenido): prueba gratuita 1, Basic 2, Premium 3.
-- - Parejas CONSERVADAS por cuenta (activas + bloqueadas): máximo 3. Para crear otra hay que eliminar una.
-- - Al bajar de plan o cancelar NUNCA se borra nada: las parejas que sobran quedan bloqueadas (sin chat ni costes).
--   Se conservan activas las usadas más recientemente y el usuario puede cambiar cuáles. Al subir de plan se
--   recuperan solas mientras haya huecos.
-- - El estado activo se recalcula en la base de datos en cada acceso (partners_reconcile), de modo que no depende
--   de cuándo llegue el webhook de Stripe: el plan vigente (billing_current_plan) manda.
-- - Retratos: hasta portrait.max_generations (5) por pareja que se crea; el contador vuelve a 0 al crearla.
-- - Cupos de fotos, vídeos, audio, mensajes y créditos: siguen siendo por CUENTA (sin cambios).
-- - Solo el servidor (service_role) ejecuta las funciones. RLS sin cambios: el navegador solo lee lo suyo.
-- No destructiva: no borra ni mueve datos. Cada pareja existente queda activa con su conversación y archivos.

/* ------------------------------------------------------------------------------------- Esquema */

-- Ya no hay una sola pareja por usuario: el límite lo aplican las funciones de abajo (atómicas).
drop index if exists public.characters_one_per_user;

alter table public.characters add column if not exists active boolean not null default true;
alter table public.characters add column if not exists last_used_at timestamptz;
alter table public.characters add column if not exists updated_at timestamptz not null default now();
update public.characters c
   set last_used_at = coalesce((select max(v.updated_at) from public.conversations v where v.character_id = c.id), c.created_at)
 where c.last_used_at is null;
alter table public.characters alter column last_used_at set default now();
alter table public.characters alter column last_used_at set not null;
create index if not exists characters_user_active on public.characters (user_id, active, last_used_at desc);

alter table public.plans add column if not exists max_partners integer not null default 1 check (max_partners between 1 and 3);
update public.plans set max_partners = 2 where id = 'basic';
update public.plans set max_partners = 3 where id = 'premium';

insert into public.app_settings (key, value, description) values
  ('partners.trial_max', '1', 'Parejas activas sin plan (prueba gratuita o suscripción cancelada) (aprobado 2026-12-10).'),
  ('partners.max_per_account', '3', 'Parejas conservadas por cuenta, activas o bloqueadas (aprobado 2026-12-10).')
on conflict (key) do nothing;
update public.app_settings
   set description = 'Retratos que se pueden generar para cada pareja nueva; vuelve a 0 al crearla (aprobado 2026-12-10).'
 where key = 'portrait.max_generations';

-- Multimedia con control de acceso: a qué pareja pertenece (para borrarla con ella). Se rellena desde el mensaje.
alter table public.media_items add column if not exists character_id uuid references public.characters (id) on delete cascade;
update public.media_items mi
   set character_id = v.character_id
  from public.messages m join public.conversations v on v.id = m.conversation_id
 where mi.character_id is null and (m.media_item_id = mi.id or m.id = mi.message_id) and v.user_id = mi.user_id;
create index if not exists media_items_character on public.media_items (character_id);

-- Borrar una pareja borra su multimedia; las reservas y el libro de movimientos se conservan sin el enlace.
do $$ declare r record; begin
  for r in select conrelid::regclass as tbl, conname from pg_constraint
            where contype = 'f' and confrelid = 'public.media_items'::regclass
              and conrelid in ('public.generation_holds'::regclass, 'public.wallet_ledger'::regclass) loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;
alter table public.generation_holds add constraint generation_holds_media_id_fkey
  foreign key (media_id) references public.media_items (id) on delete set null;
alter table public.wallet_ledger add constraint wallet_ledger_media_id_fkey
  foreign key (media_id) references public.media_items (id) on delete set null;

-- Usuarios que ya crearon su pareja: los retratos que generaron se usaron en ella (ahora el límite es por pareja).
update public.trial_state t set portrait_generations = 0
 where portrait_generations > 0 and exists (select 1 from public.characters c where c.user_id = t.user_id);

/* ----------------------------------------------------------------------------------- Funciones */

-- Parejas activas permitidas por el plan vigente (sin plan: prueba gratuita / cancelada).
create or replace function public.partners_limit(p_user uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select p.max_partners from public.billing_current_plan(p_user) cp join public.plans p on p.id = cp.plan_id limit 1),
    public.billing_setting_int('partners.trial_max'), 1)
$$;

create or replace function public.partners_max_per_account() returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(public.billing_setting_int('partners.max_per_account'), 3)
$$;

-- Serializa los cambios de parejas de un usuario (creación, activación, borrado) dentro de la transacción.
create or replace function public.partners_lock(p_user uuid) returns void
language sql security definer set search_path = public as $$
  select pg_advisory_xact_lock(hashtextextended('kascai.partners:' || p_user::text, 0))
$$;

-- Ajusta el estado activo al plan: bloquea las menos usadas que sobren y recupera las bloqueadas si hay hueco.
-- Nunca borra. Devuelve el límite aplicado.
create or replace function public.partners_reconcile(p_user uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare lim integer := public.partners_limit(p_user); n integer;
begin
  perform public.partners_lock(p_user);
  select count(*) into n from public.characters where user_id = p_user and active;
  if n > lim then
    update public.characters set active = false, updated_at = now()
     where id in (select id from public.characters where user_id = p_user and active
                   order by last_used_at desc, created_at desc offset lim);
  elsif n < lim then
    update public.characters set active = true, updated_at = now()
     where id in (select id from public.characters where user_id = p_user and not active
                   order by last_used_at desc, created_at desc limit lim - n);
  end if;
  return lim;
end $$;

-- Estado de las parejas del usuario (tras ajustar al plan).
create or replace function public.partners_state(p_user uuid)
returns table (plan_limit integer, account_max integer, held integer, active_count integer)
language plpgsql security definer set search_path = public as $$
declare lim integer := public.partners_reconcile(p_user);
begin
  return query select lim, public.partners_max_per_account(),
    (select count(*)::integer from public.characters where user_id = p_user),
    (select count(*)::integer from public.characters where user_id = p_user and active);
end $$;

-- Acceso a una pareja antes de chatear o generar. outcome: active | inactive | not_found.
-- p_touch: marca la pareja como usada (decide cuáles siguen activas si se baja de plan).
create or replace function public.partner_access(p_user uuid, p_character uuid, p_touch boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare c public.characters;
begin
  perform public.partners_reconcile(p_user);
  select * into c from public.characters where id = p_character and user_id = p_user;
  if not found then return 'not_found'; end if;
  if not c.active then return 'inactive'; end if;
  if p_touch then update public.characters set last_used_at = now() where id = c.id; end if;
  return 'active';
end $$;

-- Se puede crear una pareja nueva? outcome: allowed | account_limit | plan_limit
create or replace function public.partner_can_create(p_user uuid) returns text
language plpgsql security definer set search_path = public as $$
declare s record;
begin
  select * into s from public.partners_state(p_user);
  if s.held >= s.account_max then return 'account_limit'; end if;
  if s.active_count >= s.plan_limit then return 'plan_limit'; end if;
  return 'allowed';
end $$;

-- Crea la pareja y su conversación de forma atómica respetando los límites (también con peticiones simultáneas).
-- outcome: created | account_limit | plan_limit
create or replace function public.partner_create(p_user uuid, p_id uuid, p_name text, p_appearance text, p_age integer,
  p_portrait_path text, p_voice_id text)
returns text language plpgsql security definer set search_path = public as $$
declare verdict text;
begin
  perform public.billing_ensure_user(p_user);
  verdict := public.partner_can_create(p_user); -- toma el cerrojo del usuario hasta el final de la transacción
  if verdict <> 'allowed' then return verdict; end if;
  insert into public.characters (id, user_id, name, appearance, age, portrait_path, voice_id, active, last_used_at)
  values (p_id, p_user, p_name, p_appearance, p_age, p_portrait_path, p_voice_id, true, now());
  insert into public.conversations (user_id, character_id) values (p_user, p_id);
  -- Los retratos de la pareja nueva empiezan de cero.
  update public.trial_state set portrait_generations = 0 where user_id = p_user;
  return 'created';
end $$;

-- Elige qué parejas quedan activas (dentro del límite). outcome: ok | too_many | not_found
create or replace function public.partners_set_active(p_user uuid, p_ids uuid[])
returns text language plpgsql security definer set search_path = public as $$
declare lim integer; ids uuid[] := array(select distinct unnest(coalesce(p_ids, '{}'::uuid[])));
begin
  lim := public.partners_reconcile(p_user);
  if cardinality(ids) = 0 then return 'not_found'; end if;
  if cardinality(ids) > lim then return 'too_many'; end if;
  if (select count(*) from public.characters where user_id = p_user and id = any(ids)) <> cardinality(ids) then
    return 'not_found';
  end if;
  update public.characters set active = (id = any(ids)), updated_at = now() where user_id = p_user;
  -- Las elegidas pasan a ser las más recientes: si luego se baja de plan, se conservan ellas.
  update public.characters set last_used_at = now() where user_id = p_user and id = any(ids);
  return 'ok';
end $$;

-- Datos editables de una pareja (nombre, descripción, voz). outcome: ok | not_found
create or replace function public.partner_update(p_user uuid, p_character uuid, p_name text, p_appearance text, p_voice_id text)
returns text language plpgsql security definer set search_path = public as $$
begin
  update public.characters
     set name = coalesce(p_name, name), appearance = coalesce(p_appearance, appearance),
         voice_id = coalesce(p_voice_id, voice_id), updated_at = now()
   where id = p_character and user_id = p_user;
  return case when found then 'ok' else 'not_found' end;
end $$;

-- Borra UNA pareja: conversación, mensajes, memoria y multimedia en cascada. Otras parejas y la cuenta no se tocan.
-- Los archivos de Storage los borra antes el servidor. outcome: deleted | not_found
create or replace function public.partner_delete(p_user uuid, p_character uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  perform public.partners_lock(p_user);
  delete from public.characters where id = p_character and user_id = p_user;
  if not found then return 'not_found'; end if;
  perform public.partners_reconcile(p_user); -- libera el hueco: una bloqueada puede volver a estar activa
  return 'deleted';
end $$;

-- Retratos: ahora por pareja nueva. Sin hueco para crear la pareja no se genera (ni se cobra) ningún retrato.
-- outcome: allowed | limit_reached | account_limit | plan_limit
drop function if exists public.billing_portrait_attempt(uuid);
create function public.billing_portrait_attempt(p_user uuid)
returns table (outcome text, used integer, max_allowed integer)
language plpgsql security definer set search_path = public as $$
declare t public.trial_state; lim integer := public.billing_setting_int('portrait.max_generations'); slot text;
begin
  perform public.billing_ensure_user(p_user);
  slot := public.partner_can_create(p_user);
  select * into t from public.trial_state where user_id = p_user for update;
  if slot <> 'allowed' then
    return query select slot, t.portrait_generations, lim; return;
  end if;
  if lim is not null and t.portrait_generations >= lim then
    return query select 'limit_reached'::text, t.portrait_generations, lim; return;
  end if;
  update public.trial_state set portrait_generations = portrait_generations + 1 where user_id = p_user;
  return query select 'allowed'::text, t.portrait_generations + 1, lim;
end $$;

-- Nombres de las funciones nuevas a la API solo para el servidor.
do $$ declare f text; begin
  foreach f in array array['partners_limit(uuid)', 'partners_max_per_account()', 'partners_lock(uuid)', 'partners_reconcile(uuid)',
    'partners_state(uuid)', 'partner_access(uuid, uuid, boolean)', 'partner_can_create(uuid)',
    'partner_create(uuid, uuid, text, text, integer, text, text)', 'partners_set_active(uuid, uuid[])',
    'partner_update(uuid, uuid, text, text, text)', 'partner_delete(uuid, uuid)', 'billing_portrait_attempt(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
