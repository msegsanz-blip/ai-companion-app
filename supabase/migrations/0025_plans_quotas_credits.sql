-- 0025 · Sistema comercial definitivo (F1, aprobado 2026-12-14): cuotas de conversación por tiempo, horas adicionales
-- con créditos, registro centralizado de consumo, nota de voz de formato único, prueba única por usuario y parejas
-- sin bloqueo automático.
--
-- Reglas comerciales aprobadas:
--   · Prueba gratis: 1 pareja, 30 min de conversación, 1 imagen gratis (+3 difuminadas, sin cambios), memoria. Una por
--     usuario: no vuelve tras contratar un plan ni la recupera quien agotó la prueba anterior (50 mensajes).
--   · Basic: 2 parejas, 20 h/mes, 30 imágenes, 10 notas de voz, 1 vídeo de 5 s.
--   · Premium: 3 parejas, 50 h/mes, 60 imágenes, 30 notas de voz, 5 vídeos de 5 s.
--   · Cuotas por CUENTA (compartidas entre parejas) y por periodo de facturación; no se acumulan.
--   · Horas adicionales: 2 créditos por hora, con confirmación expresa. Bolsa propia, separada de la cuota mensual y
--     sin caducidad; se usan tras agotar la cuota y también sin suscripción.
--   · Nota de voz: un único formato (hasta 20 s), 1 unidad de cuota o 1 crédito. La tarifa «larga» deja de usarse.
--   · Sin suscripción y con la prueba consumida («credits_only»): conserva todas sus parejas; interactúa (pagando con
--     créditos) con UNA que elige él; no crea parejas nuevas.
--   · Nunca se elige automáticamente qué parejas siguen accesibles. Si hay más parejas que las permitidas, el usuario
--     elige; hasta entonces no hay interacción, pero no se borra ni se oculta nada.
--   · Bajada de plan: el usuario elige qué parejas conserva; las demás se ELIMINAN DEFINITIVAMENTE para el usuario cuando la
--     bajada es efectiva (se ocultan al instante y se purgan pasados 7 días; esa retención es solo una protección técnica
--     interna ante errores operativos, no una recuperación ofrecida al usuario). Cancelaciones e impagos: nunca se borra nada.
--
-- Compatibilidad con el código desplegado (Preview 8f460a8): las funciones existentes conservan firma y valores de
-- retorno. partners_reconcile deja de bloquear; partner_access sigue devolviendo active | inactive | not_found;
-- billing_chat_message sigue contando mensajes (el código nuevo usará el tiempo). No destructiva: no borra, no mueve
-- ni modifica parejas, conversaciones, recuerdos ni archivos. Reversión: supabase/rollback/0025_rollback.sql.

/* ------------------------------------------------------------------------------------- Esquema */

-- Cuota mensual de conversación (segundos).
alter table public.plans add column if not exists monthly_chat_seconds integer check (monthly_chat_seconds is null or monthly_chat_seconds > 0);
update public.plans set monthly_chat_seconds = 72000, monthly_audio = 10, monthly_videos = 1 where id = 'basic';
update public.plans set monthly_chat_seconds = 180000 where id = 'premium';

insert into public.app_settings (key, value, description) values
  ('trial.chat_seconds', '1800', 'Segundos de conversación de la prueba gratuita, por cuenta (aprobado 2026-12-14).'),
  ('chat.heartbeat_window_seconds', '20', 'Hueco máximo entre latidos que cuenta como conversación (latido cada 15 s).'),
  ('chat.message_window_seconds', '60', 'Hueco máximo antes de un mensaje que cuenta como conversación (pausa por inactividad).'),
  ('chat.ai_wait_grace_seconds', '15', 'Espera de la IA que cuenta como conversación; el exceso no se descuenta.'),
  ('chat.ai_wait_stale_seconds', '120', 'Una espera de la IA más larga se da por terminada (proceso caído).'),
  ('chat.extra_hour_seconds', '3600', 'Segundos que añade una hora adicional comprada con créditos.'),
  ('partners.credits_only_max', '1', 'Parejas con interacción sin suscripción (prueba consumida), elegida por el usuario.'),
  ('partners.retention_days', '7', 'Días de retención técnica interna de una pareja eliminada en una bajada de plan antes de purgarla (protección ante errores operativos; no es una recuperación para el usuario).'),
  ('rate.chat_turn.per_minute', '20', 'Mensajes de chat por minuto (protección contra automatizaciones).'),
  ('rate.chat_turn.per_hour', '600', 'Mensajes de chat por hora.'),
  ('rate.photo.per_hour', '20', 'Imágenes por hora.'),
  ('rate.voice.per_hour', '60', 'Notas de voz generadas por hora.'),
  ('rate.video.per_hour', '10', 'Vídeos por hora.'),
  ('rate.asr.per_minute', '6', 'Audios del usuario transcritos por minuto.'),
  ('cost.daily_block_usd', '5', 'Freno de abuso: coste estimado de IA por usuario en 24 h (el máximo legítimo ronda 1,5 $).'),
  ('cost.alert_usd_per_hour', '0.15', 'Alerta (sin efecto para el usuario): coste estimado del chat por hora consumida.')
on conflict (key) do nothing;

-- Precio en créditos de una hora adicional y nota de voz de formato único.
alter table public.content_prices drop constraint if exists content_prices_kind_check;
alter table public.content_prices add constraint content_prices_kind_check
  check (kind in ('photo', 'audio', 'audio_long', 'video_5s', 'video_10s', 'video_15s', 'chat_hour'));
insert into public.content_prices (kind, credits, active) values ('chat_hour', 2, true) on conflict (kind) do nothing;
update public.content_prices set active = false where kind = 'audio_long';

-- Gasto directo de créditos (sin reserva previa): horas adicionales.
alter table public.wallet_ledger drop constraint if exists wallet_ledger_entry_type_check;
alter table public.wallet_ledger add constraint wallet_ledger_entry_type_check
  check (entry_type in ('purchase', 'reserve', 'capture', 'release', 'refund', 'adjustment', 'unlock', 'spend'));

-- Prueba: tiempo usado y cierre (prueba anterior agotada). Quien ha tenido suscripción tampoco tiene prueba.
alter table public.trial_state add column if not exists chat_seconds_used integer not null default 0 check (chat_seconds_used >= 0);
alter table public.trial_state add column if not exists trial_closed_at timestamptz;

-- Segundos de conversación del plan por periodo.
alter table public.usage_counters drop constraint if exists usage_counters_kind_check;
alter table public.usage_counters add constraint usage_counters_kind_check check (kind in ('photo', 'audio', 'video', 'chat', 'chat_seconds'));

-- Medidor de conversación (uno por usuario: varios dispositivos comparten la misma marca de tiempo) y bolsa de horas
-- adicionales (sin caducidad).
create table if not exists public.chat_time (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  last_event_at timestamptz,
  busy_since timestamptz,
  extra_seconds integer not null default 0 check (extra_seconds >= 0),
  updated_at timestamptz not null default now()
);

-- Registro centralizado de consumo (chat, imágenes, voz, vídeo, transcripción, memoria, horas adicionales).
create table if not exists public.usage_events (
  id bigserial primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  op text not null check (op in ('chat_turn', 'photo', 'portrait', 'voice', 'video', 'asr', 'memory', 'moderation', 'chat_hour')),
  plan_id text,
  period_start timestamptz,
  source text check (source in ('trial', 'plan', 'extra', 'credits', 'none')),
  units integer not null default 1,
  credits integer not null default 0,
  tokens_in integer,
  tokens_out integer,
  est_cost_usd numeric(12, 6),
  outcome text not null default 'started' check (outcome in ('started', 'ok', 'failed', 'refunded', 'blocked')),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 200),
  hold_id uuid references public.generation_holds (id) on delete set null,
  character_id uuid references public.characters (id) on delete set null,
  unique (user_id, idempotency_key)
);
create index if not exists usage_events_user_op_time on public.usage_events (user_id, op, created_at desc);

-- Parejas elegidas por el usuario cuando tiene más de las que permite su situación (nunca elección automática).
create table if not exists public.partner_selection (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  character_ids uuid[] not null default '{}',
  updated_at timestamptz not null default now()
);

-- Eliminación de parejas en una bajada de plan (oculta al instante; purga diferida tras la retención técnica).
alter table public.characters add column if not exists deleted_at timestamptz;
alter table public.characters add column if not exists deleted_by_request uuid;
create index if not exists characters_deleted on public.characters (deleted_at) where deleted_at is not null;

create table if not exists public.partner_retention_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  target_plan text not null references public.plans (id),
  keep_ids uuid[] not null,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'applied', 'canceled', 'superseded')),
  provider_ref text,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  applied_at timestamptz,
  closed_at timestamptz,
  close_reason text
);
create unique index if not exists partner_retention_one_open on public.partner_retention_requests (user_id) where status in ('pending', 'confirmed');

do $$ declare t text; begin
  foreach t in array array['chat_time', 'usage_events', 'partner_selection', 'partner_retention_requests'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "read own" on public.%I', t);
    execute format('create policy "read own" on public.%I for select to authenticated using (user_id = auth.uid())', t);
    -- Mínimo privilegio (0013): el navegador solo lee lo suyo; las escrituras pasan por funciones del servidor.
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;

-- Una pareja retirada (bajada de plan, pendiente de purga) deja de verse desde el navegador, con todo su contenido.
drop policy if exists "read own characters" on public.characters;
create policy "read own characters" on public.characters for select to authenticated using (auth.uid() = user_id and deleted_at is null);
drop policy if exists "read own conversations" on public.conversations;
create policy "read own conversations" on public.conversations for select to authenticated
  using (auth.uid() = user_id and exists (select 1 from public.characters c where c.id = character_id and c.deleted_at is null));
drop policy if exists "read own" on public.media_items;
create policy "read own" on public.media_items for select to authenticated
  using (user_id = auth.uid() and (character_id is null or exists (select 1 from public.characters c where c.id = character_id and c.deleted_at is null)));

/* ------------------------------------------------------------------- Transición de usuarios */

-- Prueba anterior agotada (50 mensajes) o suscripción previa: la prueba queda cerrada. Los demás reciben los 30 min
-- completos (chat_seconds_used = 0). No se toca ninguna pareja ni conversación.
insert into public.trial_state (user_id)
  select s.user_id from public.subscriptions s on conflict do nothing;
update public.trial_state t set trial_closed_at = now()
 where t.trial_closed_at is null
   and (t.chat_messages_used >= coalesce((select nullif(value::text, 'null')::integer from public.app_settings where key = 'trial.chat_messages'), 50)
        or exists (select 1 from public.subscriptions s where s.user_id = t.user_id));

/* ----------------------------------------------------------------------------------- Funciones */

create or replace function public.billing_setting_num(p_key text) returns numeric
language sql stable security definer set search_path = public as $$
  select nullif(value::text, 'null')::numeric from public.app_settings where key = p_key
$$;

-- Prueba disponible: nunca ha tenido suscripción y no agotó la prueba anterior.
create or replace function public.trial_available(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.subscriptions s where s.user_id = p_user)
     and coalesce((select t.trial_closed_at is null from public.trial_state t where t.user_id = p_user), true)
$$;

-- Situación de la cuenta: plan (suscripción vigente), trial (prueba disponible) o credits_only.
create or replace function public.account_entitlement(p_user uuid)
returns table (state text, plan_id text, period_start timestamptz, period_end timestamptz,
               partner_allowance integer, partner_create_max integer)
language plpgsql stable security definer set search_path = public as $$
declare pl record; v_end timestamptz; v_max integer;
begin
  select * into pl from public.billing_current_plan(p_user);
  if pl.plan_id is not null then
    select s.current_period_end into v_end from public.subscriptions s where s.user_id = p_user;
    select p.max_partners into v_max from public.plans p where p.id = pl.plan_id;
    return query select 'plan'::text, pl.plan_id, pl.period_start, v_end, v_max, v_max; return;
  end if;
  if public.trial_available(p_user) then
    v_max := coalesce(public.billing_setting_int('partners.trial_max'), 1);
    return query select 'trial'::text, null::text, null::timestamptz, null::timestamptz, v_max, v_max; return;
  end if;
  return query select 'credits_only'::text, null::text, null::timestamptz, null::timestamptz,
    coalesce(public.billing_setting_int('partners.credits_only_max'), 1), 0;
end $$;

/* --------------------------------------------------------------------- Parejas (sin bloqueo) */

create or replace function public.partners_held(p_user uuid) returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::integer from public.characters where user_id = p_user and deleted_at is null
$$;

-- Parejas con interacción permitidas en la situación actual.
create or replace function public.partners_limit(p_user uuid) returns integer
language sql stable security definer set search_path = public as $$
  select partner_allowance from public.account_entitlement(p_user)
$$;

-- Ya no bloquea ni desbloquea nada (0019 lo hacía automáticamente). Se conserva por compatibilidad.
create or replace function public.partners_reconcile(p_user uuid) returns integer
language sql stable security definer set search_path = public as $$
  select public.partners_limit(p_user)
$$;

-- Selección vigente: solo parejas propias no retiradas, y como mucho las permitidas (si no, no vale: hay que elegir).
-- Transición desde 0019 (sin bloqueos): mientras el usuario no haya guardado ninguna selección en 0025, vale la que ya
-- tenía en el sistema anterior (characters.active, que 0019 mantenía y 0025 ya no modifica). No es una elección nueva:
-- conserva el acceso que el usuario tenía el día anterior. Si esa selección anterior ya no cabe en lo permitido (p. ej.
-- canceló un plan con 3 parejas activas), no vale y el usuario elige.
create or replace function public.partners_selected(p_user uuid) returns uuid[]
language plpgsql stable security definer set search_path = public as $$
declare sel uuid[]; lim integer := public.partners_limit(p_user);
begin
  if exists (select 1 from public.partner_selection s where s.user_id = p_user) then
    select array(select c.id from public.characters c join public.partner_selection s on s.user_id = c.user_id
                  where c.user_id = p_user and c.deleted_at is null and c.id = any(s.character_ids)) into sel;
  else
    select array(select c.id from public.characters c where c.user_id = p_user and c.deleted_at is null and c.active) into sel;
  end if;
  if cardinality(sel) = 0 or cardinality(sel) > lim then return '{}'; end if;
  return sel;
end $$;

-- Interacción con una pareja: active | not_selected | selection_required | not_found.
create or replace function public.partner_interactive(p_user uuid, p_character uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare sel uuid[];
begin
  if not exists (select 1 from public.characters where id = p_character and user_id = p_user and deleted_at is null) then
    return 'not_found';
  end if;
  if public.partners_held(p_user) <= public.partners_limit(p_user) then return 'active'; end if;
  sel := public.partners_selected(p_user);
  if cardinality(sel) = 0 then return 'selection_required'; end if;
  return case when p_character = any(sel) then 'active' else 'not_selected' end;
end $$;

-- Compatibilidad (código desplegado): active | inactive | not_found.
create or replace function public.partner_access(p_user uuid, p_character uuid, p_touch boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare v text := public.partner_interactive(p_user, p_character);
begin
  if v = 'not_found' then return 'not_found'; end if;
  if v <> 'active' then return 'inactive'; end if;
  if p_touch then update public.characters set last_used_at = now() where id = p_character; end if;
  return 'active';
end $$;

-- Estado de las parejas. account_max: parejas que se pueden tener para crear otra (credits_only: no se crean).
create or replace function public.partners_state(p_user uuid)
returns table (plan_limit integer, account_max integer, held integer, active_count integer)
language plpgsql stable security definer set search_path = public as $$
declare e record; n integer := public.partners_held(p_user); sel uuid[];
begin
  select * into e from public.account_entitlement(p_user);
  sel := case when n <= e.partner_allowance then null else public.partners_selected(p_user) end;
  return query select e.partner_allowance,
    case when e.state = 'credits_only' then greatest(n, 1) else e.partner_create_max end,
    n, case when sel is null then n else cardinality(sel) end;
end $$;

-- ¿Se puede crear una pareja? allowed | account_limit (máximo del plan) | plan_limit (sin plan: hay que contratar).
create or replace function public.partner_can_create(p_user uuid) returns text
language plpgsql security definer set search_path = public as $$
declare e record;
begin
  perform public.partners_lock(p_user);
  select * into e from public.account_entitlement(p_user);
  if e.state = 'credits_only' then return 'plan_limit'; end if;
  if public.partners_held(p_user) >= e.partner_create_max then return 'account_limit'; end if;
  return 'allowed';
end $$;

-- El usuario elige con qué parejas interactúa cuando tiene más de las permitidas. ok | too_many | not_found | empty
create or replace function public.partners_select(p_user uuid, p_ids uuid[])
returns text language plpgsql security definer set search_path = public as $$
declare ids uuid[] := array(select distinct unnest(coalesce(p_ids, '{}'::uuid[])));
begin
  perform public.partners_lock(p_user);
  if cardinality(ids) = 0 then return 'empty'; end if;
  if cardinality(ids) > public.partners_limit(p_user) then return 'too_many'; end if;
  if (select count(*) from public.characters where user_id = p_user and deleted_at is null and id = any(ids)) <> cardinality(ids) then
    return 'not_found';
  end if;
  insert into public.partner_selection (user_id, character_ids, updated_at) values (p_user, ids, now())
  on conflict (user_id) do update set character_ids = excluded.character_ids, updated_at = now();
  update public.characters set last_used_at = now() where user_id = p_user and id = any(ids);
  return 'ok';
end $$;

-- Compatibilidad: «elegir parejas activas» del código desplegado = selección del usuario (no toca characters.active).
create or replace function public.partners_set_active(p_user uuid, p_ids uuid[])
returns text language plpgsql security definer set search_path = public as $$
declare v text := public.partners_select(p_user, p_ids);
begin
  return case v when 'empty' then 'not_found' else v end;
end $$;

/* ------------------------------------------- Bajada de plan: eliminación con retención técnica interna */

-- Registra la selección del usuario antes de programar la bajada. outcome: pending | not_needed | invalid_plan |
-- wrong_count | not_found. Sustituye cualquier petición abierta anterior.
create or replace function public.partner_retention_request(p_user uuid, p_target_plan text, p_keep uuid[])
returns table (outcome text, request_id uuid)
language plpgsql security definer set search_path = public as $$
declare lim integer; ids uuid[] := array(select distinct unnest(coalesce(p_keep, '{}'::uuid[]))); r public.partner_retention_requests;
begin
  perform public.partners_lock(p_user);
  select p.max_partners into lim from public.plans p where p.id = p_target_plan;
  if lim is null then return query select 'invalid_plan'::text, null::uuid; return; end if;
  if public.partners_held(p_user) <= lim then return query select 'not_needed'::text, null::uuid; return; end if;
  if cardinality(ids) <> lim then return query select 'wrong_count'::text, null::uuid; return; end if;
  if (select count(*) from public.characters where user_id = p_user and deleted_at is null and id = any(ids)) <> lim then
    return query select 'not_found'::text, null::uuid; return;
  end if;
  update public.partner_retention_requests set status = 'superseded', closed_at = now(), close_reason = 'new_request'
   where user_id = p_user and status in ('pending', 'confirmed');
  insert into public.partner_retention_requests (user_id, target_plan, keep_ids) values (p_user, p_target_plan, ids) returning * into r;
  return query select 'pending'::text, r.id;
end $$;

-- Stripe aceptó programar la bajada. outcome: confirmed | already_confirmed | not_found
create or replace function public.partner_retention_confirm(p_user uuid, p_request uuid, p_provider_ref text)
returns text language plpgsql security definer set search_path = public as $$
declare r public.partner_retention_requests;
begin
  select * into r from public.partner_retention_requests where id = p_request and user_id = p_user for update;
  if not found or r.status not in ('pending', 'confirmed') then return 'not_found'; end if;
  if r.status = 'confirmed' then return 'already_confirmed'; end if;
  update public.partner_retention_requests set status = 'confirmed', confirmed_at = now(), provider_ref = p_provider_ref where id = r.id;
  return 'confirmed';
end $$;

-- El usuario o Stripe cancelan la bajada (o Stripe la rechaza): no se toca nada. outcome: canceled | not_found
create or replace function public.partner_retention_cancel(p_user uuid, p_request uuid, p_reason text)
returns text language plpgsql security definer set search_path = public as $$
begin
  update public.partner_retention_requests set status = 'canceled', closed_at = now(), close_reason = left(coalesce(p_reason, 'canceled'), 100)
   where id = p_request and user_id = p_user and status in ('pending', 'confirmed');
  return case when found then 'canceled' else 'not_found' end;
end $$;

-- Aplica una bajada YA EFECTIVA: comprueba la petición confirmada, el plan vigente y la selección, y RETIRA (sin borrar)
-- las parejas no elegidas. Idempotente. outcome: applied | already_applied | not_confirmed | not_effective |
-- invalid_selection | not_found
create or replace function public.partner_retention_apply(p_user uuid, p_request uuid)
returns table (outcome text, retired integer)
language plpgsql security definer set search_path = public as $$
declare r public.partner_retention_requests; pl record; lim integer; n integer;
begin
  perform public.partners_lock(p_user);
  select * into r from public.partner_retention_requests where id = p_request and user_id = p_user for update;
  if not found then return query select 'not_found'::text, 0; return; end if;
  if r.status = 'applied' then
    return query select 'already_applied'::text, (select count(*)::integer from public.characters where deleted_by_request = r.id); return;
  end if;
  if r.status <> 'confirmed' then return query select 'not_confirmed'::text, 0; return; end if;
  select * into pl from public.billing_current_plan(p_user);
  if pl.plan_id is distinct from r.target_plan then return query select 'not_effective'::text, 0; return; end if;
  select p.max_partners into lim from public.plans p where p.id = r.target_plan;
  if cardinality(r.keep_ids) <> lim
     or (select count(*) from public.characters where user_id = p_user and deleted_at is null and id = any(r.keep_ids)) <> lim then
    return query select 'invalid_selection'::text, 0; return;
  end if;
  update public.characters set deleted_at = now(), deleted_by_request = r.id, updated_at = now()
   where user_id = p_user and deleted_at is null and not (id = any(r.keep_ids));
  get diagnostics n = row_count;
  update public.partner_retention_requests set status = 'applied', applied_at = now() where id = r.id;
  -- La selección pasa a ser la que el usuario eligió conservar: si un operador restaurase una pareja por un error
  -- operativo, las elegidas siguen activas y la restaurada queda conservada sin interacción. Nunca se bloquea el chat.
  insert into public.partner_selection (user_id, character_ids, updated_at) values (p_user, r.keep_ids, now())
  on conflict (user_id) do update set character_ids = excluded.character_ids, updated_at = now();
  return query select 'applied'::text, n;
end $$;

-- Restauración OPERATIVA interna (solo servicio; no se ofrece al usuario) ante un error operativo dentro de la retención
-- técnica, p. ej. un webhook aplicado por error. outcome: restored | not_found
create or replace function public.partner_restore(p_user uuid, p_character uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  perform public.partners_lock(p_user);
  update public.characters set deleted_at = null, deleted_by_request = null, updated_at = now()
   where id = p_character and user_id = p_user and deleted_at is not null;
  return case when found then 'restored' else 'not_found' end;
end $$;

-- Parejas eliminadas cuya retención técnica ha vencido (para el proceso de purga).
create or replace function public.partner_purge_due(p_limit integer default 50)
returns table (user_id uuid, character_id uuid, deleted_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.user_id, c.id, c.deleted_at from public.characters c
   where c.deleted_at is not null
     and c.deleted_at <= now() - make_interval(days => coalesce(public.billing_setting_int('partners.retention_days'), 7))
   order by c.deleted_at limit greatest(p_limit, 1)
$$;

-- Archivos que quedan de una pareja (Storage). La purga solo borra la fila cuando esto da 0.
create or replace function public.partner_storage_residue(p_user uuid, p_character uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select count(*) from storage.objects o
   where o.bucket_id in ('media', 'locked')
     and (o.name like p_user::text || '/' || p_character::text || '/%'
          or o.name in (select mi.original_path from public.media_items mi where mi.character_id = p_character and mi.user_id = p_user
                        union select mi.preview_path from public.media_items mi where mi.character_id = p_character and mi.user_id = p_user
                        union select c.portrait_path from public.characters c where c.id = p_character and c.user_id = p_user))
$$;

-- Purga definitiva (tras borrar sus archivos): solo parejas retiradas con el plazo vencido y sin archivos.
-- Idempotente. outcome: purged | not_found | not_due | files_remaining
create or replace function public.partner_purge(p_user uuid, p_character uuid)
returns text language plpgsql security definer set search_path = public as $$
declare c public.characters;
begin
  perform public.partners_lock(p_user);
  select * into c from public.characters where id = p_character and user_id = p_user for update;
  if not found or c.deleted_at is null then return 'not_found'; end if;
  if c.deleted_at > now() - make_interval(days => coalesce(public.billing_setting_int('partners.retention_days'), 7)) then
    return 'not_due';
  end if;
  if public.partner_storage_residue(p_user, p_character) > 0 then return 'files_remaining'; end if;
  delete from public.characters where id = c.id;
  return 'purged';
end $$;

/* -------------------------------------------------------------- Tiempo de conversación */

-- Cuota incluida del periodo (plan o prueba) y bolsa de horas adicionales.
create or replace function public.chat_time_status(p_user uuid)
returns table (state text, plan_id text, period_end timestamptz, included_total integer, included_used integer,
               included_remaining integer, extra_remaining integer, total_remaining integer)
language plpgsql stable security definer set search_path = public as $$
declare e record; tot integer := 0; used integer := 0; extra integer;
begin
  select * into e from public.account_entitlement(p_user);
  if e.state = 'plan' then
    select p.monthly_chat_seconds into tot from public.plans p where p.id = e.plan_id;
    select coalesce(uc.used, 0) into used from public.usage_counters uc
     where uc.user_id = p_user and uc.period_start = e.period_start and uc.kind = 'chat_seconds';
  elsif e.state = 'trial' then
    tot := coalesce(public.billing_setting_int('trial.chat_seconds'), 0);
    select coalesce(t.chat_seconds_used, 0) into used from public.trial_state t where t.user_id = p_user;
  end if;
  tot := coalesce(tot, 0); used := coalesce(used, 0);
  select coalesce(ct.extra_seconds, 0) into extra from public.chat_time ct where ct.user_id = p_user;
  extra := coalesce(extra, 0);
  return query select e.state, e.plan_id, e.period_end, tot, least(used, tot), greatest(tot - used, 0), extra,
    greatest(tot - used, 0) + extra;
end $$;

/*
 * Suma tiempo de conversación efectiva. p_event: heartbeat (el navegador está visible y el usuario activo en los
 * últimos 60 s; uno cada 15 s) | message (mensaje enviado). Cuenta el hueco desde el evento anterior solo si es
 * corto (20 s / 60 s); si no, es una pausa y no cuenta. Una marca por usuario: varios dispositivos a la vez no cuentan
 * doble, y repetir un evento no suma nada (el hueco es ~0). Las esperas de la IA solo cuentan hasta 15 s.
 * Consume primero la cuota incluida (plan o prueba) y después la bolsa adicional.
 * outcome: counted | idle | exhausted (sin tiempo antes del evento: el mensaje no debe enviarse)
 */
create or replace function public.chat_time_tick(p_user uuid, p_event text)
returns table (outcome text, counted integer, included_remaining integer, extra_remaining integer)
language plpgsql security definer set search_path = public as $$
declare
  ct public.chat_time; st record; v_now timestamptz := clock_timestamp(); eff timestamptz; gap numeric;
  win integer; add integer := 0; from_incl integer := 0; from_extra integer := 0; e record;
begin
  if p_event not in ('heartbeat', 'message') then raise exception 'invalid_event'; end if;
  perform public.billing_ensure_user(p_user);
  insert into public.chat_time (user_id) values (p_user) on conflict do nothing;
  select * into ct from public.chat_time where user_id = p_user for update;

  eff := v_now;
  if ct.busy_since is not null then
    if ct.busy_since < v_now - make_interval(secs => coalesce(public.billing_setting_int('chat.ai_wait_stale_seconds'), 120)) then
      -- Espera abandonada: se cierra sin contar el tiempo.
      ct.busy_since := null; ct.last_event_at := v_now;
    elsif p_event = 'message' then
      -- Fin de una respuesta ENTREGADA (lo marca el servidor): su espera cuenta hasta el margen.
      eff := least(v_now, ct.busy_since + make_interval(secs => coalesce(public.billing_setting_int('chat.ai_wait_grace_seconds'), 15)));
    else
      -- Latidos durante una espera: cuentan solo hasta su inicio. Si la petición falla, la espera no cuenta nada.
      eff := least(v_now, ct.busy_since);
    end if;
  end if;

  win := case p_event when 'heartbeat' then coalesce(public.billing_setting_int('chat.heartbeat_window_seconds'), 20)
                      else coalesce(public.billing_setting_int('chat.message_window_seconds'), 60) end;
  if ct.last_event_at is not null then
    gap := extract(epoch from eff - ct.last_event_at);
    if gap > 0 and gap <= win then add := floor(gap)::integer; end if;
  end if;

  select * into st from public.chat_time_status(p_user);
  if st.total_remaining <= 0 then
    update public.chat_time set last_event_at = greatest(coalesce(ct.last_event_at, eff), eff), busy_since = ct.busy_since, updated_at = now()
     where user_id = p_user;
    return query select 'exhausted'::text, 0, 0, 0; return;
  end if;

  from_incl := least(add, st.included_remaining);
  from_extra := least(add - from_incl, st.extra_remaining);
  if from_incl > 0 then
    select * into e from public.account_entitlement(p_user);
    if e.state = 'plan' then
      insert into public.usage_counters (user_id, period_start, kind, used) values (p_user, e.period_start, 'chat_seconds', from_incl)
      on conflict (user_id, period_start, kind) do update set used = public.usage_counters.used + excluded.used;
    else
      update public.trial_state set chat_seconds_used = chat_seconds_used + from_incl where user_id = p_user;
    end if;
  end if;
  update public.chat_time
     set last_event_at = greatest(coalesce(ct.last_event_at, eff), eff), busy_since = ct.busy_since,
         extra_seconds = extra_seconds - from_extra, updated_at = now()
   where user_id = p_user;
  return query select (case when add > 0 then 'counted' else 'idle' end)::text, from_incl + from_extra,
    st.included_remaining - from_incl, st.extra_remaining - from_extra;
end $$;

-- La IA empieza a generar (la espera solo cuenta hasta chat.ai_wait_grace_seconds).
create or replace function public.chat_ai_begin(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.chat_time (user_id) values (p_user) on conflict do nothing;
  update public.chat_time set busy_since = coalesce(busy_since, clock_timestamp()), updated_at = now() where user_id = p_user;
end $$;

-- La IA termina: el exceso de espera sobre el margen no se cuenta.
create or replace function public.chat_ai_end(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare ct public.chat_time; v_now timestamptz := clock_timestamp();
begin
  select * into ct from public.chat_time where user_id = p_user for update;
  if not found or ct.busy_since is null then return; end if;
  update public.chat_time
     set last_event_at = case when v_now > ct.busy_since + make_interval(secs => coalesce(public.billing_setting_int('chat.ai_wait_grace_seconds'), 15))
                              then greatest(coalesce(last_event_at, v_now), v_now) else last_event_at end,
         busy_since = null, updated_at = now()
   where user_id = p_user;
end $$;

-- La IA no entregó la respuesta (error, bloqueo, cancelación): su espera no se cuenta.
create or replace function public.chat_ai_abort(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.chat_time set busy_since = null, last_event_at = greatest(coalesce(last_event_at, clock_timestamp()), clock_timestamp()), updated_at = now()
   where user_id = p_user and busy_since is not null;
end $$;

-- Compra de una hora adicional con créditos (confirmación expresa; una vez por clave).
-- outcome: purchased | completed (clave ya usada) | confirmation_required | insufficient_credits | unavailable
create or replace function public.chat_buy_hour(p_user uuid, p_idempotency_key text, p_confirm_credits boolean default false)
returns table (outcome text, credits integer, extra_remaining integer)
language plpgsql security definer set search_path = public as $$
declare w public.wallets; price integer; secs integer := coalesce(public.billing_setting_int('chat.extra_hour_seconds'), 3600); x integer;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) < 8 then raise exception 'invalid_idempotency_key'; end if;
  perform public.billing_ensure_user(p_user);
  select * into w from public.wallets where user_id = p_user for update;
  insert into public.chat_time (user_id) values (p_user) on conflict do nothing;
  if exists (select 1 from public.usage_events u where u.user_id = p_user and u.idempotency_key = p_idempotency_key) then
    select ct.extra_seconds into x from public.chat_time ct where ct.user_id = p_user;
    return query select 'completed'::text, 0, x; return;
  end if;
  select cp.credits into price from public.content_prices cp where cp.kind = 'chat_hour' and cp.active;
  if price is null then return query select 'unavailable'::text, 0, 0; return; end if;
  if w.balance - w.reserved < price then return query select 'insufficient_credits'::text, price, 0; return; end if;
  if not p_confirm_credits then return query select 'confirmation_required'::text, price, 0; return; end if;
  perform public.billing_log(p_user, 'spend', -price, 0, 'Hora adicional de conversación');
  update public.chat_time set extra_seconds = extra_seconds + secs, updated_at = now() where user_id = p_user returning extra_seconds into x;
  insert into public.usage_events (user_id, op, source, units, credits, outcome, idempotency_key, finished_at)
  values (p_user, 'chat_hour', 'credits', secs, price, 'ok', p_idempotency_key, now());
  return query select 'purchased'::text, price, x;
end $$;

/* ------------------------------------------------------------ Registro centralizado de consumo */

/*
 * Abre una operación: comprueba frecuencia (rate.<op>.per_minute / per_hour) y el freno de abuso por coste
 * (cost.daily_block_usd en 24 h), y la registra con su clave. Serializado por usuario.
 * outcome: ok | duplicate | rate_limited | cost_blocked
 */
create or replace function public.usage_begin(p_user uuid, p_op text, p_idempotency_key text, p_character uuid default null)
returns text language plpgsql security definer set search_path = public as $$
declare per_min integer := public.billing_setting_int('rate.' || p_op || '.per_minute');
        per_hour integer := public.billing_setting_int('rate.' || p_op || '.per_hour');
        cap numeric := public.billing_setting_num('cost.daily_block_usd'); e record;
begin
  perform public.billing_ensure_user(p_user);
  perform pg_advisory_xact_lock(hashtextextended('kascai.usage:' || p_user::text, 0));
  if exists (select 1 from public.usage_events where user_id = p_user and idempotency_key = p_idempotency_key) then return 'duplicate'; end if;
  if (per_min is not null and (select count(*) from public.usage_events where user_id = p_user and op = p_op and created_at > now() - interval '1 minute') >= per_min)
     or (per_hour is not null and (select count(*) from public.usage_events where user_id = p_user and op = p_op and created_at > now() - interval '1 hour') >= per_hour) then
    return 'rate_limited';
  end if;
  if cap is not null and (select coalesce(sum(est_cost_usd), 0) from public.usage_events where user_id = p_user and created_at > now() - interval '24 hours') >= cap then
    return 'cost_blocked';
  end if;
  select * into e from public.account_entitlement(p_user);
  insert into public.usage_events (user_id, op, plan_id, period_start, idempotency_key, character_id)
  values (p_user, p_op, e.plan_id, e.period_start, p_idempotency_key,
          (select id from public.characters where id = p_character and user_id = p_user));
  return 'ok';
end $$;

-- Cierra una operación con su resultado, tokens y coste. Solo una vez. outcome: updated | not_found | already_final
create or replace function public.usage_finish(p_user uuid, p_idempotency_key text, p_outcome text, p_source text default null,
  p_units integer default null, p_credits integer default null, p_tokens_in integer default null, p_tokens_out integer default null,
  p_cost_usd numeric default null, p_hold uuid default null)
returns text language plpgsql security definer set search_path = public as $$
declare u public.usage_events;
begin
  select * into u from public.usage_events where user_id = p_user and idempotency_key = p_idempotency_key for update;
  if not found then return 'not_found'; end if;
  if u.outcome <> 'started' then return 'already_final'; end if;
  update public.usage_events
     set outcome = p_outcome, source = coalesce(p_source, source), units = coalesce(p_units, units), credits = coalesce(p_credits, credits),
         tokens_in = p_tokens_in, tokens_out = p_tokens_out, est_cost_usd = p_cost_usd, hold_id = p_hold, finished_at = now()
   where id = u.id;
  return 'updated';
end $$;

-- Coste estimado del usuario: últimas 24 h, periodo actual y alerta de coste por hora de conversación consumida.
create or replace function public.usage_cost_status(p_user uuid)
returns table (day_cost_usd numeric, period_chat_cost_usd numeric, period_chat_seconds bigint, alert boolean, blocked boolean)
language plpgsql stable security definer set search_path = public as $$
declare e record; since timestamptz; day_cost numeric; chat_cost numeric; secs bigint;
begin
  select * into e from public.account_entitlement(p_user);
  since := coalesce(e.period_start, date_trunc('month', now()));
  select coalesce(sum(est_cost_usd), 0) into day_cost from public.usage_events where user_id = p_user and created_at > now() - interval '24 hours';
  select coalesce(sum(est_cost_usd), 0) into chat_cost from public.usage_events
   where user_id = p_user and created_at >= since and op in ('chat_turn', 'memory', 'moderation', 'asr');
  if e.state = 'plan' then
    select coalesce(sum(uc.used), 0) into secs from public.usage_counters uc where uc.user_id = p_user and uc.period_start = e.period_start and uc.kind = 'chat_seconds';
  else
    select coalesce(t.chat_seconds_used, 0) into secs from public.trial_state t where t.user_id = p_user;
  end if;
  return query select day_cost, chat_cost, secs,
    chat_cost > coalesce(public.billing_setting_num('cost.alert_usd_per_hour'), 0.15) * greatest(secs, 600) / 3600.0,
    day_cost >= coalesce(public.billing_setting_num('cost.daily_block_usd'), 5);
end $$;

/* ------------------------------------------------- Ajustes en funciones existentes (compatibles) */

-- Nota de voz de formato único: siempre 'audio' (1 unidad o 1 crédito). Resto idéntico a 0022.
create or replace function public.billing_reserve_voice(p_user uuid, p_chars integer, p_idempotency_key text, p_message uuid default null)
returns table (outcome text, hold_id uuid, source text, credits integer, kind text, auto_enabled boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_kind text := 'audio';
  v_auto boolean;
  r record;
begin
  if p_chars is null or p_chars < 1 then raise exception 'invalid_length'; end if;
  perform public.billing_ensure_user(p_user);
  perform public.billing_expire_holds(p_user, 20);
  select w.voice_auto_credits into v_auto from public.wallets w where w.user_id = p_user;
  select * into r from public.billing_reserve(p_user, v_kind, p_idempotency_key, coalesce(v_auto, false));
  if r.outcome = 'reserved' and p_message is not null then
    update public.generation_holds set pending_message_id = p_message where id = r.hold_id;
  end if;
  return query select r.outcome, r.hold_id, r.source, r.credits, v_kind, coalesce(v_auto, false);
end $$;

-- Reserva (0015) con la prueba gratuita solo para quien la tiene disponible (prueba única). Resto idéntico.
create or replace function public.billing_reserve(p_user uuid, p_kind text, p_idempotency_key text, p_confirm_credits boolean default false)
returns table (outcome text, hold_id uuid, source text, credits integer, locked boolean)
language plpgsql security definer set search_path = public as $$
declare
  h public.generation_holds;
  w public.wallets;
  t public.trial_state;
  pl record;
  price integer;
  allowance integer;
  v_used integer;
  v_trial boolean;
  counter_kind text := case when p_kind like 'video%' then 'video' when p_kind like 'audio%' then 'audio' else p_kind end;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) < 8 then raise exception 'invalid_idempotency_key'; end if;
  perform public.billing_ensure_user(p_user);
  -- Bloqueo por usuario: serializa reservas simultáneas del mismo usuario.
  select * into w from public.wallets where user_id = p_user for update;

  -- Clave ya usada: NUNCA da derecho a otra generación. Solo informa del estado de su reserva.
  select * into h from public.generation_holds where user_id = p_user and idempotency_key = p_idempotency_key;
  if found then
    return query select
      (case when h.kind <> p_kind then 'key_conflict'
            when h.status = 'reserved' then 'in_progress'
            when h.status = 'captured' then 'completed'
            else 'released' end)::text,
      h.id, h.source, h.credits, h.source = 'trial_blurred';
    return;
  end if;

  select cp.credits into price from public.content_prices cp where cp.kind = p_kind and cp.active;
  if price is null then return query select 'unavailable'::text, null::uuid, null::text, 0, false; return; end if;

  select * into pl from public.billing_current_plan(p_user);
  v_trial := pl.plan_id is null and public.trial_available(p_user);

  -- 1. Prueba gratuita (solo fotos, sin plan y con la prueba disponible).
  if p_kind = 'photo' and v_trial then
    select * into t from public.trial_state where user_id = p_user for update;
    if t.visible_photos_used < coalesce(public.billing_setting_int('trial.visible_photos'), 0) then
      update public.trial_state set visible_photos_used = visible_photos_used + 1 where user_id = p_user;
      insert into public.generation_holds (user_id, kind, source, idempotency_key) values (p_user, p_kind, 'trial_visible', p_idempotency_key) returning * into h;
      return query select 'reserved'::text, h.id, h.source, 0, false;
      return;
    end if;
  end if;

  -- 2. Prestación mensual del plan.
  if pl.plan_id is not null then
    allowance := case counter_kind when 'photo' then pl.monthly_photos when 'audio' then pl.monthly_audio else pl.monthly_videos end;
    -- Un vídeo de 10/15 s consume tantas unidades de vídeo como bloques de 5 s.
    insert into public.usage_counters (user_id, period_start, kind) values (p_user, pl.period_start, counter_kind) on conflict do nothing;
    select uc.used into v_used from public.usage_counters uc where uc.user_id = p_user and uc.period_start = pl.period_start and uc.kind = counter_kind for update;
    if v_used + (case when p_kind like 'video%' then price / 5 else 1 end) <= allowance then
      update public.usage_counters set used = used + (case when p_kind like 'video%' then price / 5 else 1 end)
       where user_id = p_user and period_start = pl.period_start and kind = counter_kind;
      insert into public.generation_holds (user_id, kind, source, period_start, idempotency_key)
      values (p_user, p_kind, 'plan', pl.period_start, p_idempotency_key) returning * into h;
      return query select 'reserved'::text, h.id, h.source, 0, false;
      return;
    end if;
  end if;

  -- 3. Créditos comprados (requiere confirmación explícita del coste).
  if w.balance - w.reserved >= price then
    if not p_confirm_credits then
      return query select 'confirmation_required'::text, null::uuid, 'credits'::text, price, false;
      return;
    end if;
    insert into public.generation_holds (user_id, kind, source, credits, idempotency_key)
    values (p_user, p_kind, 'credits', price, p_idempotency_key) returning * into h;
    perform public.billing_log(p_user, 'reserve', 0, price, 'Reserva: ' || p_kind, h.id);
    return query select 'reserved'::text, h.id, h.source, price, false;
    return;
  end if;

  -- 4. Foto de prueba difuminada (prueba disponible y sin créditos suficientes), dentro del límite por cuenta.
  if p_kind = 'photo' and v_trial then
    select * into t from public.trial_state where user_id = p_user for update;
    if t.blurred_photos_used < coalesce(public.billing_setting_int('trial.blurred_photos'), 0) then
      update public.trial_state set blurred_photos_used = blurred_photos_used + 1 where user_id = p_user;
      insert into public.generation_holds (user_id, kind, source, idempotency_key) values (p_user, p_kind, 'trial_blurred', p_idempotency_key) returning * into h;
      return query select 'reserved'::text, h.id, h.source, 0, true;
      return;
    end if;
    return query select 'limit_reached'::text, null::uuid, null::text, price, false;
    return;
  end if;

  return query select 'insufficient_credits'::text, null::uuid, null::text, price, false;
end $$;

-- Chat por mensajes del código desplegado (0010): sin plan y sin prueba disponible ya no hay mensajes gratis.
create or replace function public.billing_chat_message(p_user uuid)
returns table (outcome text, used_count integer, max_allowed integer)
language plpgsql security definer set search_path = public as $$
declare t public.trial_state; pl record; day timestamptz := date_trunc('day', now()); lim integer; v_used integer;
begin
  perform public.billing_ensure_user(p_user);
  select * into pl from public.billing_current_plan(p_user);
  if pl.plan_id is null then
    lim := public.billing_setting_int('trial.chat_messages');
    select * into t from public.trial_state where user_id = p_user for update;
    if not public.trial_available(p_user) then
      return query select 'trial_limit'::text, t.chat_messages_used, coalesce(lim, t.chat_messages_used); return;
    end if;
    if lim is not null and t.chat_messages_used >= lim then
      return query select 'trial_limit'::text, t.chat_messages_used, lim; return;
    end if;
    update public.trial_state set chat_messages_used = chat_messages_used + 1 where user_id = p_user;
    return query select 'allowed'::text, t.chat_messages_used + 1, lim; return;
  end if;
  select chat_daily_fair_use into lim from public.plans where id = pl.plan_id;
  insert into public.usage_counters (user_id, period_start, kind) values (p_user, day, 'chat') on conflict do nothing;
  select uc.used into v_used from public.usage_counters uc where uc.user_id = p_user and uc.period_start = day and uc.kind = 'chat' for update;
  if lim is not null and v_used >= lim then
    return query select 'fair_use_limit'::text, v_used, lim; return;
  end if;
  update public.usage_counters set used = used + 1 where user_id = p_user and period_start = day and kind = 'chat';
  return query select 'allowed'::text, v_used + 1, lim;
end $$;

-- Residuos de una cuenta borrada: incluye las tablas nuevas.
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
    select 'media_provenance', count(*) from public.media_provenance where user_id = p_user union all
    select 'subscriptions', count(*) from public.subscriptions where user_id = p_user union all
    select 'trial_state', count(*) from public.trial_state where user_id = p_user union all
    select 'usage_counters', count(*) from public.usage_counters where user_id = p_user union all
    select 'payment_customers', count(*) from public.payment_customers where user_id = p_user union all
    select 'admins', count(*) from public.admins where user_id = p_user union all
    select 'payments', count(*) from public.payments where user_id = p_user union all
    select 'payment_events', count(*) from public.payment_events where user_id = p_user union all
    select 'moderation_events', count(*) from public.moderation_events where user_id = p_user union all
    select 'chat_time', count(*) from public.chat_time where user_id = p_user union all
    select 'usage_events', count(*) from public.usage_events where user_id = p_user union all
    select 'partner_selection', count(*) from public.partner_selection where user_id = p_user union all
    select 'partner_retention_requests', count(*) from public.partner_retention_requests where user_id = p_user union all
    select 'storage.objects', count(*) from storage.objects
      where bucket_id in ('media', 'locked') and name like p_user::text || '/%';
end $$;

-- Solo el servidor ejecuta las funciones nuevas y las redefinidas.
do $$ declare f text; begin
  foreach f in array array['billing_setting_num(text)', 'trial_available(uuid)', 'account_entitlement(uuid)', 'partners_held(uuid)',
    'partners_limit(uuid)', 'partners_reconcile(uuid)', 'partners_selected(uuid)', 'partner_interactive(uuid, uuid)',
    'partner_access(uuid, uuid, boolean)', 'partners_state(uuid)', 'partner_can_create(uuid)', 'partners_select(uuid, uuid[])',
    'partners_set_active(uuid, uuid[])', 'partner_retention_request(uuid, text, uuid[])', 'partner_retention_confirm(uuid, uuid, text)',
    'partner_retention_cancel(uuid, uuid, text)', 'partner_retention_apply(uuid, uuid)', 'partner_restore(uuid, uuid)',
    'partner_purge_due(integer)', 'partner_storage_residue(uuid, uuid)', 'partner_purge(uuid, uuid)', 'chat_time_status(uuid)',
    'chat_time_tick(uuid, text)', 'chat_ai_begin(uuid)', 'chat_ai_end(uuid)', 'chat_ai_abort(uuid)', 'chat_buy_hour(uuid, text, boolean)',
    'usage_begin(uuid, text, text, uuid)', 'usage_finish(uuid, text, text, text, integer, integer, integer, integer, numeric, uuid)',
    'usage_cost_status(uuid)', 'billing_reserve_voice(uuid, integer, text, uuid)', 'billing_reserve(uuid, text, text, boolean)',
    'billing_chat_message(uuid)', 'account_residue(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
