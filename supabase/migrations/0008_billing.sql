-- Kascai: prueba gratuita, planes Basic/Premium, Kascai Credits, monedero auditable y desbloqueo de contenido.
--
-- Principios:
-- - Toda la configuración comercial (precios, packs, tarifas, límites) está en tablas, no en el código.
--   Los valores iniciales son la PROPUESTA del documento de lanzamiento, pendiente de aprobación
--   (planes y packs se crean inactivos hasta que haya pasarela de pago).
-- - El saldo y las prestaciones solo cambian mediante funciones atómicas e idempotentes que únicamente
--   puede ejecutar el servidor (service_role). El navegador solo puede LEER sus propios datos (RLS).
-- - Reserva al empezar a generar, confirma al entregar, libera si falla: nunca se cobra lo no entregado.
-- No destructiva.

/* ------------------------------------------------------------------ Configuración */

create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  description text,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.app_settings (key, value, description) values
  ('trial.visible_photos', '1', 'Fotos del chat gratuitas y visibles por cuenta (prueba gratuita).'),
  ('trial.blurred_photos', '3', 'Fotos adicionales generadas y mostradas difuminadas por cuenta, en total.'),
  ('trial.chat_messages', '50', 'Mensajes de chat de la prueba gratuita por cuenta (aprobado provisionalmente 2026-12-03).'),
  ('portrait.max_generations', '5', 'Retratos que se pueden generar al crear la pareja, por cuenta (aprobado provisionalmente 2026-12-03).'),
  ('audio.long_threshold_chars', '600', 'Caracteres a partir de los cuales una nota de voz es «larga» (tarifa audio_long).')
on conflict (key) do nothing;

create table if not exists public.plans (
  id text primary key check (id in ('basic', 'premium')),
  name text not null,
  price_cents integer not null check (price_cents > 0),
  currency text not null default 'EUR',
  monthly_photos integer not null default 0 check (monthly_photos >= 0),
  monthly_audio integer not null default 0 check (monthly_audio >= 0),
  monthly_videos integer not null default 0 check (monthly_videos >= 0),
  chat_daily_fair_use integer check (chat_daily_fair_use is null or chat_daily_fair_use > 0),
  active boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.plans (id, name, price_cents, monthly_photos, monthly_audio, monthly_videos) values
  ('basic', 'Basic', 999, 30, 0, 0),
  ('premium', 'Premium', 1999, 60, 30, 5)
on conflict (id) do nothing;

create table if not exists public.credit_packs (
  id text primary key,
  price_cents integer not null check (price_cents >= 1000),
  currency text not null default 'EUR',
  credits integer not null check (credits > 0),
  active boolean not null default false,
  sort integer not null default 0
);
insert into public.credit_packs (id, price_cents, credits, sort) values
  ('pack_10', 1000, 50, 1), ('pack_20', 2000, 110, 2), ('pack_50', 5000, 300, 3)
on conflict (id) do nothing;

-- Tarifas en créditos. Los vídeos de 10 y 15 s quedan inactivos hasta confirmar que el proveedor los ofrece.
create table if not exists public.content_prices (
  kind text primary key check (kind in ('photo', 'audio', 'audio_long', 'video_5s', 'video_10s', 'video_15s')),
  credits integer not null check (credits > 0),
  active boolean not null default true
);
insert into public.content_prices (kind, credits, active) values
  ('photo', 1, true), ('audio', 1, true), ('audio_long', 2, true), ('video_5s', 5, true), ('video_10s', 10, false), ('video_15s', 15, false)
on conflict (kind) do nothing;

/* ------------------------------------------------------------- Estado por usuario */

create table if not exists public.wallets (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  balance integer not null default 0 check (balance >= 0),
  reserved integer not null default 0 check (reserved >= 0),
  updated_at timestamptz not null default now(),
  constraint reserved_within_balance check (reserved <= balance)
);

create table if not exists public.subscriptions (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  plan_id text not null references public.plans (id),
  status text not null check (status in ('active', 'past_due', 'canceled', 'expired')),
  current_period_start timestamptz not null,
  current_period_end timestamptz not null,
  cancel_at_period_end boolean not null default false,
  provider text,
  provider_ref text unique,
  updated_at timestamptz not null default now()
);

-- Prueba gratuita por CUENTA (no por pareja ni dispositivo): no se reinicia al crear otra pareja.
create table if not exists public.trial_state (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  visible_photos_used integer not null default 0 check (visible_photos_used >= 0),
  blurred_photos_used integer not null default 0 check (blurred_photos_used >= 0),
  chat_messages_used integer not null default 0 check (chat_messages_used >= 0)
);

-- Prestaciones mensuales consumidas por periodo (no se acumulan entre periodos).
create table if not exists public.usage_counters (
  user_id uuid not null references public.profiles (id) on delete cascade,
  period_start timestamptz not null,
  kind text not null check (kind in ('photo', 'audio', 'video')),
  used integer not null default 0 check (used >= 0),
  primary key (user_id, period_start, kind)
);

-- Contenido multimedia con control de acceso: el original solo se entrega si no está bloqueado.
create table if not exists public.media_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  message_id uuid,
  kind text not null check (kind in ('photo', 'video', 'audio')),
  original_path text not null,
  preview_path text,
  locked boolean not null default false,
  unlock_source text check (unlock_source in ('trial', 'plan', 'credits', 'included')),
  unlocked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists media_items_user on public.media_items (user_id, created_at);

-- Reservas de generación: una por petición (idempotente por clave).
create table if not exists public.generation_holds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('photo', 'audio', 'audio_long', 'video_5s', 'video_10s', 'video_15s')),
  source text not null check (source in ('trial_visible', 'trial_blurred', 'plan', 'credits')),
  credits integer not null default 0 check (credits >= 0),
  period_start timestamptz,
  status text not null default 'reserved' check (status in ('reserved', 'captured', 'released')),
  idempotency_key text not null,
  media_id uuid references public.media_items (id),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  unique (user_id, idempotency_key)
);

-- Pagos recibidos (idempotentes por referencia del proveedor).
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  provider text not null,
  provider_ref text not null unique,
  kind text not null check (kind in ('credit_pack', 'subscription')),
  pack_id text references public.credit_packs (id),
  amount_cents integer not null,
  currency text not null,
  credits integer not null default 0,
  status text not null check (status in ('succeeded', 'refunded', 'disputed')),
  created_at timestamptz not null default now()
);

-- Libro de movimientos: cada cambio de saldo o reserva queda registrado con su referencia.
create table if not exists public.wallet_ledger (
  id bigserial primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  entry_type text not null check (entry_type in ('purchase', 'reserve', 'capture', 'release', 'refund', 'adjustment', 'unlock')),
  balance_delta integer not null default 0,
  reserved_delta integer not null default 0,
  balance_after integer not null,
  reserved_after integer not null,
  hold_id uuid references public.generation_holds (id),
  media_id uuid references public.media_items (id),
  payment_id uuid references public.payments (id),
  description text not null,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists wallet_ledger_user on public.wallet_ledger (user_id, created_at);

/* -------------------------------------------------------------- Administración */

create table if not exists public.admins (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  role text not null default 'admin' check (role in ('admin', 'support')),
  created_at timestamptz not null default now()
);
create table if not exists public.admin_audit (
  id bigserial primary key,
  admin_id uuid not null,
  action text not null,
  target_user uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

/* ------------------------------------------------------------------- Seguridad */

do $$ declare t text; begin
  foreach t in array array['app_settings','plans','credit_packs','content_prices','wallets','subscriptions','trial_state',
                           'usage_counters','media_items','generation_holds','payments','wallet_ledger','admins','admin_audit'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Catálogo comercial público (landing incluida). Sin políticas de escritura: solo el servidor escribe.
drop policy if exists "public read settings" on public.app_settings;
create policy "public read settings" on public.app_settings for select to anon, authenticated using (true);
drop policy if exists "public read plans" on public.plans;
create policy "public read plans" on public.plans for select to anon, authenticated using (true);
drop policy if exists "public read packs" on public.credit_packs;
create policy "public read packs" on public.credit_packs for select to anon, authenticated using (true);
drop policy if exists "public read prices" on public.content_prices;
create policy "public read prices" on public.content_prices for select to anon, authenticated using (true);

-- Datos propios: solo lectura. admins y admin_audit: sin acceso desde el navegador.
do $$ declare t text; begin
  foreach t in array array['wallets','subscriptions','trial_state','usage_counters','media_items','generation_holds','payments','wallet_ledger'] loop
    execute format('drop policy if exists "read own" on public.%I', t);
    execute format('create policy "read own" on public.%I for select to authenticated using (user_id = auth.uid())', t);
  end loop;
end $$;

/* --------------------------------------------------------------- Funciones de negocio */

create or replace function public.billing_setting_int(p_key text) returns integer
language sql stable security definer set search_path = public as $$
  select nullif(value::text, 'null')::integer from public.app_settings where key = p_key
$$;

-- Plan activo y periodo actual (sin suscripción: mes natural, para no acumular prestaciones).
create or replace function public.billing_current_plan(p_user uuid)
returns table (plan_id text, period_start timestamptz, monthly_photos integer, monthly_audio integer, monthly_videos integer)
language sql stable security definer set search_path = public as $$
  select p.id, s.current_period_start, p.monthly_photos, p.monthly_audio, p.monthly_videos
    from public.subscriptions s join public.plans p on p.id = s.plan_id
   where s.user_id = p_user and s.status in ('active', 'past_due') and now() < s.current_period_end
$$;

create or replace function public.billing_ensure_user(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'unknown_user'; end if;
  insert into public.wallets (user_id) values (p_user) on conflict do nothing;
  insert into public.trial_state (user_id) values (p_user) on conflict do nothing;
end $$;

create or replace function public.billing_log(p_user uuid, p_type text, p_bal integer, p_res integer, p_desc text,
  p_hold uuid default null, p_media uuid default null, p_payment uuid default null, p_by uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare w public.wallets;
begin
  update public.wallets set balance = balance + p_bal, reserved = reserved + p_res, updated_at = now()
   where user_id = p_user returning * into w;
  insert into public.wallet_ledger (user_id, entry_type, balance_delta, reserved_delta, balance_after, reserved_after,
                                    hold_id, media_id, payment_id, description, created_by)
  values (p_user, p_type, p_bal, p_res, w.balance, w.reserved, p_hold, p_media, p_payment, p_desc, p_by);
end $$;

/*
 * Reserva antes de generar. Orden: prueba gratuita (solo fotos, sin plan) → prestación del plan →
 * créditos (solo con confirmación explícita del coste) → nada.
 * outcome: reserved | existing | confirmation_required | insufficient_credits | limit_reached | unavailable
 */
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
  counter_kind text := case when p_kind like 'video%' then 'video' when p_kind like 'audio%' then 'audio' else p_kind end;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) < 8 then raise exception 'invalid_idempotency_key'; end if;
  perform public.billing_ensure_user(p_user);
  -- Bloqueo por usuario: serializa reservas simultáneas del mismo usuario.
  select * into w from public.wallets where user_id = p_user for update;

  select * into h from public.generation_holds where user_id = p_user and idempotency_key = p_idempotency_key;
  if found then
    return query select 'existing'::text, h.id, h.source, h.credits, h.source = 'trial_blurred';
    return;
  end if;

  select cp.credits into price from public.content_prices cp where cp.kind = p_kind and cp.active;
  if price is null then return query select 'unavailable'::text, null::uuid, null::text, 0, false; return; end if;

  select * into pl from public.billing_current_plan(p_user);

  -- 1. Prueba gratuita (solo fotos y solo sin plan activo).
  if p_kind = 'photo' and pl.plan_id is null then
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

  -- 4. Foto de prueba difuminada (sin plan y sin créditos suficientes), dentro del límite por cuenta.
  if p_kind = 'photo' and pl.plan_id is null then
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

-- Confirmar al entregar el contenido. Idempotente.
create or replace function public.billing_capture(p_user uuid, p_hold uuid, p_media uuid default null)
returns text language plpgsql security definer set search_path = public as $$
declare h public.generation_holds;
begin
  perform 1 from public.wallets where user_id = p_user for update;
  select * into h from public.generation_holds where id = p_hold and user_id = p_user for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.status <> 'reserved' then return h.status; end if;
  update public.generation_holds set status = 'captured', settled_at = now(), media_id = coalesce(p_media, media_id) where id = h.id;
  if h.credits > 0 then
    perform public.billing_log(p_user, 'capture', -h.credits, -h.credits, 'Consumo: ' || h.kind, h.id, p_media);
  end if;
  return 'captured';
end $$;

-- Liberar si la generación falla: devuelve créditos, prestación o uso de prueba. Idempotente.
create or replace function public.billing_release(p_user uuid, p_hold uuid)
returns text language plpgsql security definer set search_path = public as $$
declare h public.generation_holds;
begin
  perform 1 from public.wallets where user_id = p_user for update;
  select * into h from public.generation_holds where id = p_hold and user_id = p_user for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.status <> 'reserved' then return h.status; end if;
  update public.generation_holds set status = 'released', settled_at = now() where id = h.id;
  if h.source = 'credits' then
    perform public.billing_log(p_user, 'release', 0, -h.credits, 'Generación fallida: reserva liberada', h.id);
  elsif h.source = 'plan' then
    update public.usage_counters
       set used = greatest(0, used - (case when h.kind like 'video%' then (select credits from public.content_prices where kind = h.kind) / 5 else 1 end))
     where user_id = p_user and period_start = h.period_start and kind = (case when h.kind like 'video%' then 'video' when h.kind like 'audio%' then 'audio' else h.kind end);
  elsif h.source = 'trial_visible' then
    update public.trial_state set visible_photos_used = greatest(0, visible_photos_used - 1) where user_id = p_user;
  elsif h.source = 'trial_blurred' then
    update public.trial_state set blurred_photos_used = greatest(0, blurred_photos_used - 1) where user_id = p_user;
  end if;
  return 'released';
end $$;

/*
 * Desbloquear una foto difuminada: prestación del plan → créditos (con confirmación) → nada.
 * La imagen desbloqueada es exactamente la original guardada: no se vuelve a generar. Idempotente.
 * outcome: unlocked | already_unlocked | confirmation_required | insufficient_credits | not_found
 */
create or replace function public.billing_unlock(p_user uuid, p_media uuid, p_confirm_credits boolean default false)
returns table (outcome text, credits integer)
language plpgsql security definer set search_path = public as $$
declare m public.media_items; w public.wallets; pl record; price integer; v_used integer;
begin
  perform public.billing_ensure_user(p_user);
  select * into w from public.wallets where user_id = p_user for update;
  select * into m from public.media_items where id = p_media and user_id = p_user for update;
  if not found then return query select 'not_found'::text, 0; return; end if;
  if not m.locked then return query select 'already_unlocked'::text, 0; return; end if;
  select cp.credits into price from public.content_prices cp where cp.kind = m.kind;

  select * into pl from public.billing_current_plan(p_user);
  if pl.plan_id is not null and m.kind = 'photo' then
    insert into public.usage_counters (user_id, period_start, kind) values (p_user, pl.period_start, 'photo') on conflict do nothing;
    select uc.used into v_used from public.usage_counters uc where uc.user_id = p_user and uc.period_start = pl.period_start and uc.kind = 'photo' for update;
    if v_used < pl.monthly_photos then
      update public.usage_counters set used = used + 1 where user_id = p_user and period_start = pl.period_start and kind = 'photo';
      update public.media_items set locked = false, unlock_source = 'plan', unlocked_at = now() where id = m.id;
      return query select 'unlocked'::text, 0; return;
    end if;
  end if;

  if w.balance - w.reserved < price then return query select 'insufficient_credits'::text, price; return; end if;
  if not p_confirm_credits then return query select 'confirmation_required'::text, price; return; end if;
  update public.media_items set locked = false, unlock_source = 'credits', unlocked_at = now() where id = m.id;
  perform public.billing_log(p_user, 'unlock', -price, 0, 'Desbloqueo de ' || m.kind, null, m.id);
  return query select 'unlocked'::text, price;
end $$;

-- Compra de créditos confirmada por el webhook del proveedor. Idempotente por referencia del proveedor.
create or replace function public.billing_grant_purchase(p_user uuid, p_provider text, p_ref text, p_pack text, p_amount_cents integer, p_currency text)
returns text language plpgsql security definer set search_path = public as $$
declare pk public.credit_packs; pay public.payments;
begin
  perform public.billing_ensure_user(p_user);
  perform 1 from public.wallets where user_id = p_user for update;
  select * into pk from public.credit_packs where id = p_pack;
  if not found then raise exception 'unknown_pack'; end if;
  if p_amount_cents <> pk.price_cents or upper(p_currency) <> pk.currency then raise exception 'amount_mismatch'; end if;
  insert into public.payments (user_id, provider, provider_ref, kind, pack_id, amount_cents, currency, credits, status)
  values (p_user, p_provider, p_ref, 'credit_pack', p_pack, p_amount_cents, upper(p_currency), pk.credits, 'succeeded')
  on conflict (provider_ref) do nothing returning * into pay;
  if pay.id is null then return 'duplicate'; end if;
  perform public.billing_log(p_user, 'purchase', pk.credits, 0, 'Compra de ' || pk.credits || ' créditos', null, null, pay.id);
  return 'granted';
end $$;

-- Ajuste manual auditado (solo administradores).
create or replace function public.billing_admin_adjust(p_admin uuid, p_user uuid, p_delta integer, p_reason text)
returns text language plpgsql security definer set search_path = public as $$
declare w public.wallets;
begin
  if not exists (select 1 from public.admins where user_id = p_admin and role = 'admin') then raise exception 'not_admin'; end if;
  if p_reason is null or char_length(trim(p_reason)) < 5 then raise exception 'reason_required'; end if;
  perform public.billing_ensure_user(p_user);
  select * into w from public.wallets where user_id = p_user for update;
  if w.balance + p_delta < w.reserved then raise exception 'would_go_negative'; end if;
  perform public.billing_log(p_user, 'adjustment', p_delta, 0, 'Ajuste: ' || p_reason, null, null, null, p_admin);
  insert into public.admin_audit (admin_id, action, target_user, details) values (p_admin, 'wallet_adjust', p_user, jsonb_build_object('delta', p_delta, 'reason', p_reason));
  return 'adjusted';
end $$;

-- Solo el servidor (service_role) ejecuta las funciones de negocio. Supabase concede EXECUTE a anon y
-- authenticated por defecto: se retira explícitamente.
do $$ declare f text; begin
  foreach f in array array[
    'billing_setting_int(text)', 'billing_current_plan(uuid)', 'billing_ensure_user(uuid)',
    'billing_log(uuid,text,integer,integer,text,uuid,uuid,uuid,uuid)', 'billing_reserve(uuid,text,text,boolean)',
    'billing_capture(uuid,uuid,uuid)', 'billing_release(uuid,uuid)', 'billing_unlock(uuid,uuid,boolean)',
    'billing_grant_purchase(uuid,text,text,text,integer,text)', 'billing_admin_adjust(uuid,uuid,integer,text)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
