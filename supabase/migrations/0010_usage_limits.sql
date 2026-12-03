-- Kascai: límites por cuenta aprobados provisionalmente (2026-12-03).
-- - Retratos al crear la pareja: máximo configurable (portrait.max_generations = 5), por CUENTA.
-- - Prueba gratuita: mensajes de chat (trial.chat_messages = 50) sin plan activo.
-- - Uso razonable del chat con plan: plans.chat_daily_fair_use (null = sin límite hasta medir costes reales).
-- Se cuenta al empezar y se devuelve si la operación falla. Solo el servidor ejecuta las funciones.
-- No destructiva.
alter table public.trial_state add column if not exists portrait_generations integer not null default 0 check (portrait_generations >= 0);
alter table public.usage_counters drop constraint if exists usage_counters_kind_check;
alter table public.usage_counters add constraint usage_counters_kind_check check (kind in ('photo', 'audio', 'video', 'chat'));

-- outcome: allowed | limit_reached
create or replace function public.billing_portrait_attempt(p_user uuid)
returns table (outcome text, used integer, max_allowed integer)
language plpgsql security definer set search_path = public as $$
declare t public.trial_state; lim integer := public.billing_setting_int('portrait.max_generations');
begin
  perform public.billing_ensure_user(p_user);
  select * into t from public.trial_state where user_id = p_user for update;
  if lim is not null and t.portrait_generations >= lim then
    return query select 'limit_reached'::text, t.portrait_generations, lim; return;
  end if;
  update public.trial_state set portrait_generations = portrait_generations + 1 where user_id = p_user;
  return query select 'allowed'::text, t.portrait_generations + 1, lim;
end $$;

create or replace function public.billing_portrait_refund(p_user uuid) returns void
language sql security definer set search_path = public as $$
  update public.trial_state set portrait_generations = greatest(0, portrait_generations - 1) where user_id = p_user
$$;

-- Un mensaje de chat del usuario. Sin plan: cuenta contra la prueba gratuita. Con plan: uso razonable diario.
-- outcome: allowed | trial_limit | fair_use_limit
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

-- Devuelve el mensaje si la respuesta no se pudo generar.
create or replace function public.billing_chat_refund(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pl record;
begin
  select * into pl from public.billing_current_plan(p_user);
  if pl.plan_id is null then
    update public.trial_state set chat_messages_used = greatest(0, chat_messages_used - 1) where user_id = p_user;
  else
    update public.usage_counters set used = greatest(0, used - 1)
     where user_id = p_user and period_start = date_trunc('day', now()) and kind = 'chat';
  end if;
end $$;

do $$ declare f text; begin
  foreach f in array array['billing_portrait_attempt(uuid)', 'billing_portrait_refund(uuid)', 'billing_chat_message(uuid)', 'billing_chat_refund(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
