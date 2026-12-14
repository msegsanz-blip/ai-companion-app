-- REVERSIÓN SEGURA de 0025 (NO es una migración: no se aplica automáticamente).
-- Uso solo con autorización, en una transacción, y DESPUÉS de volver a desplegar un código anterior a 0025.
-- NO elimina datos:
--   · Restaura tal cual las funciones redefinidas por 0025 (de 0010, 0015, 0019, 0021 y 0022) con sus permisos, las
--     políticas RLS de parejas, conversaciones y multimedia (0008/0009) y las cuotas de Basic anteriores (0 notas de
--     voz, 0 vídeos) y la tarifa de nota larga.
--   · Elimina solo las funciones NUEVAS de 0025 (no guardan datos).
--   · CONSERVA las tablas y columnas nuevas con sus datos (chat_time con las horas adicionales compradas, usage_events,
--     partner_selection, partner_retention_requests, trial_state.chat_seconds_used/trial_closed_at,
--     plans.monthly_chat_seconds, characters.deleted_at, la tarifa chat_hour desactivada). Volver a aplicar 0025
--     después es seguro (idempotente) y recupera todo.
--   · Una pareja retirada en una bajada de plan (deleted_at) vuelve a ser visible con el código anterior: no se borra.
-- ATENCIÓN: con las funciones de 0019, partners_reconcile vuelve a bloquear automáticamente las parejas que sobren.
-- Antes de ejecutarla, guarda una copia de las horas adicionales (chat_time) y de las peticiones de retención abiertas.
begin;

-- Funciones nuevas de 0025 (sin datos).
drop function if exists public.usage_cost_status(uuid);
drop function if exists public.usage_finish(uuid, text, text, text, integer, integer, integer, integer, numeric, uuid);
drop function if exists public.usage_begin(uuid, text, text, uuid);
drop function if exists public.chat_buy_hour(uuid, text, boolean);
drop function if exists public.chat_ai_end(uuid);
drop function if exists public.chat_ai_abort(uuid);
drop function if exists public.chat_ai_begin(uuid);
drop function if exists public.chat_time_tick(uuid, text);
drop function if exists public.chat_time_status(uuid);
drop function if exists public.partner_purge(uuid, uuid);
drop function if exists public.partner_storage_residue(uuid, uuid);
drop function if exists public.partner_purge_due(integer);
drop function if exists public.partner_restore(uuid, uuid);
drop function if exists public.partner_retention_apply(uuid, uuid);
drop function if exists public.partner_retention_cancel(uuid, uuid, text);
drop function if exists public.partner_retention_confirm(uuid, uuid, text);
drop function if exists public.partner_retention_request(uuid, text, uuid[]);
drop function if exists public.partners_select(uuid, uuid[]);
drop function if exists public.partner_interactive(uuid, uuid);

-- Funciones redefinidas: versión anterior exacta.
-- partners_limit: definición de 0019_multi_partner.sql
create or replace function public.partners_limit(p_user uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select p.max_partners from public.billing_current_plan(p_user) cp join public.plans p on p.id = cp.plan_id limit 1),
    public.billing_setting_int('partners.trial_max'), 1)
$$;

-- partners_reconcile: definición de 0019_multi_partner.sql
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

-- partners_state: definición de 0019_multi_partner.sql
create or replace function public.partners_state(p_user uuid)
returns table (plan_limit integer, account_max integer, held integer, active_count integer)
language plpgsql security definer set search_path = public as $$
declare lim integer := public.partners_reconcile(p_user);
begin
  return query select lim, public.partners_max_per_account(),
    (select count(*)::integer from public.characters where user_id = p_user),
    (select count(*)::integer from public.characters where user_id = p_user and active);
end $$;

-- partner_access: definición de 0019_multi_partner.sql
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

-- partner_can_create: definición de 0019_multi_partner.sql
create or replace function public.partner_can_create(p_user uuid) returns text
language plpgsql security definer set search_path = public as $$
declare s record;
begin
  select * into s from public.partners_state(p_user);
  if s.held >= s.account_max then return 'account_limit'; end if;
  if s.active_count >= s.plan_limit then return 'plan_limit'; end if;
  return 'allowed';
end $$;

-- partners_set_active: definición de 0019_multi_partner.sql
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

-- billing_reserve: definición de 0015_single_use_keys.sql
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

-- billing_reserve_voice: definición de 0022_voice_billing.sql
create or replace function public.billing_reserve_voice(p_user uuid, p_chars integer, p_idempotency_key text, p_message uuid default null)
returns table (outcome text, hold_id uuid, source text, credits integer, kind text, auto_enabled boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_kind text;
  v_auto boolean;
  r record;
begin
  if p_chars is null or p_chars < 1 then raise exception 'invalid_length'; end if;
  v_kind := case when p_chars >= coalesce(public.billing_setting_int('audio.long_threshold_chars'), 600) then 'audio_long' else 'audio' end;
  perform public.billing_ensure_user(p_user);
  -- Reservas caducadas del usuario (como reserve() en la app), en la misma llamada.
  perform public.billing_expire_holds(p_user, 20);
  select w.voice_auto_credits into v_auto from public.wallets w where w.user_id = p_user;
  select * into r from public.billing_reserve(p_user, v_kind, p_idempotency_key, coalesce(v_auto, false));
  if r.outcome = 'reserved' and p_message is not null then
    update public.generation_holds set pending_message_id = p_message where id = r.hold_id;
  end if;
  return query select r.outcome, r.hold_id, r.source, r.credits, v_kind, coalesce(v_auto, false);
end $$;

-- billing_chat_message: definición de 0010_usage_limits.sql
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

-- account_residue: definición de 0021_media_provenance.sql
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
    select 'storage.objects', count(*) from storage.objects
      where bucket_id in ('media', 'locked') and name like p_user::text || '/%';
end $$;

-- Funciones auxiliares nuevas que ya no usa nadie (después de restaurar las anteriores).
drop function if exists public.partners_selected(uuid);
drop function if exists public.partners_held(uuid);
drop function if exists public.account_entitlement(uuid);
drop function if exists public.trial_available(uuid);
drop function if exists public.billing_setting_num(text);

do $$ declare f text; begin
  foreach f in array array['partners_limit(uuid)', 'partners_reconcile(uuid)', 'partners_state(uuid)', 'partner_access(uuid, uuid, boolean)',
    'partner_can_create(uuid)', 'partners_set_active(uuid, uuid[])', 'billing_reserve(uuid, text, text, boolean)',
    'billing_reserve_voice(uuid, integer, text, uuid)', 'billing_chat_message(uuid)', 'account_residue(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- Políticas RLS anteriores (0008/0009).
drop policy if exists "read own characters" on public.characters;
create policy "read own characters" on public.characters for select to authenticated using (auth.uid() = user_id);
drop policy if exists "read own conversations" on public.conversations;
create policy "read own conversations" on public.conversations for select to authenticated using (auth.uid() = user_id);
drop policy if exists "read own" on public.media_items;
create policy "read own" on public.media_items for select to authenticated using (user_id = auth.uid());

-- Cuotas y tarifas anteriores (los planes y precios de los packs no cambian).
update public.plans set monthly_audio = 0, monthly_videos = 0 where id = 'basic';
update public.content_prices set active = true where kind = 'audio_long';
update public.content_prices set active = false where kind = 'chat_hour';

commit;
