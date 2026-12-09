-- Kascai: pasarela de pagos (Stripe). Reutiliza payments, subscriptions, wallet_ledger y billing_grant_purchase (0008).
-- Añade solo lo que faltaba:
-- - payment_customers: cliente del proveedor por usuario y modo (TEST y LIVE nunca se mezclan).
-- - payment_events: cada evento del webhook se procesa una sola vez (reintentos y duplicados del proveedor).
-- - Sincronización de suscripciones (alta, cambio de plan, cancelación, impago) y registro de pagos de suscripción.
-- Solo el servidor (service_role) escribe o ejecuta estas funciones. No destructiva.

create table if not exists public.payment_customers (
  user_id uuid not null references public.profiles (id) on delete cascade,
  provider text not null,
  livemode boolean not null default false,
  customer_ref text not null unique,
  created_at timestamptz not null default now(),
  primary key (user_id, provider, livemode)
);

create table if not exists public.payment_events (
  provider text not null,
  event_ref text not null,
  event_type text not null,
  livemode boolean not null,
  user_id uuid references public.profiles (id) on delete set null,
  status text not null default 'processing' check (status in ('processing', 'processed', 'ignored', 'failed')),
  detail text,
  attempts integer not null default 1,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  primary key (provider, event_ref)
);

alter table public.payments add column if not exists plan_id text references public.plans (id);
alter table public.subscriptions add column if not exists canceled_at timestamptz;

alter table public.payment_customers enable row level security;
alter table public.payment_events enable row level security;
-- Sin políticas: el navegador no puede leer ni escribir clientes ni eventos del proveedor.
grant all on public.payment_customers, public.payment_events to service_role;

/*
 * Reclamar un evento del webhook antes de procesarlo (idempotencia).
 * new: procesarlo · duplicate: ya procesado o descartado · in_progress: otra entrega lo está procesando ahora.
 * Un evento que falló, o que lleva más de 5 minutos «procesándose», se puede reintentar.
 */
create or replace function public.billing_claim_event(p_provider text, p_ref text, p_type text, p_livemode boolean)
returns text language plpgsql security definer set search_path = public as $$
declare e public.payment_events;
begin
  insert into public.payment_events (provider, event_ref, event_type, livemode) values (p_provider, p_ref, p_type, p_livemode)
  on conflict (provider, event_ref) do nothing returning * into e;
  if e.event_ref is not null then return 'new'; end if;
  select * into e from public.payment_events where provider = p_provider and event_ref = p_ref for update;
  if e.status in ('processed', 'ignored') then return 'duplicate'; end if;
  if e.status = 'processing' and e.received_at > now() - interval '5 minutes' then return 'in_progress'; end if;
  update public.payment_events set status = 'processing', attempts = attempts + 1, received_at = now(), detail = null
   where provider = p_provider and event_ref = p_ref;
  return 'new';
end $$;

create or replace function public.billing_finish_event(p_provider text, p_ref text, p_status text, p_detail text, p_user uuid default null)
returns void language sql security definer set search_path = public as $$
  update public.payment_events
     set status = p_status, detail = left(p_detail, 500), user_id = coalesce(p_user, user_id), processed_at = now()
   where provider = p_provider and event_ref = p_ref
$$;

/*
 * Estado de la suscripción según el proveedor (siempre el estado actual consultado al proveedor, no el del evento,
 * para que los eventos fuera de orden no reviertan el estado). Una suscripción por usuario.
 * El cambio de plan conserva el periodo: lo ya consumido del mes sigue contando.
 */
create or replace function public.billing_sync_subscription(p_user uuid, p_provider text, p_ref text, p_plan text, p_status text,
  p_start timestamptz, p_end timestamptz, p_cancel_at_period_end boolean)
returns text language plpgsql security definer set search_path = public as $$
declare s public.subscriptions;
begin
  if p_status not in ('active', 'past_due', 'canceled', 'expired') then raise exception 'invalid_status'; end if;
  if not exists (select 1 from public.plans where id = p_plan) then raise exception 'unknown_plan'; end if;
  if p_end <= p_start then raise exception 'invalid_period'; end if;
  perform public.billing_ensure_user(p_user);
  select * into s from public.subscriptions where user_id = p_user for update;
  -- Una suscripción antigua que termina no debe anular otra distinta que sigue vigente.
  if found and s.provider_ref is distinct from p_ref and s.status in ('active', 'past_due') and s.current_period_end > now()
     and p_status in ('canceled', 'expired') then
    return 'ignored_other_subscription';
  end if;
  insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end,
                                    provider, provider_ref, canceled_at, updated_at)
  values (p_user, p_plan, p_status, p_start, p_end, p_cancel_at_period_end, p_provider, p_ref,
          case when p_status in ('canceled', 'expired') then now() end, now())
  on conflict (user_id) do update set
    plan_id = excluded.plan_id, status = excluded.status, current_period_start = excluded.current_period_start,
    current_period_end = excluded.current_period_end, cancel_at_period_end = excluded.cancel_at_period_end,
    provider = excluded.provider, provider_ref = excluded.provider_ref,
    canceled_at = case when excluded.status in ('canceled', 'expired') then coalesce(public.subscriptions.canceled_at, now()) else null end,
    updated_at = now();
  return 'synced';
end $$;

-- Pago de una suscripción (alta, renovación o prorrateo por cambio de plan). Idempotente por referencia del proveedor.
create or replace function public.billing_record_subscription_payment(p_user uuid, p_provider text, p_ref text, p_plan text,
  p_amount_cents integer, p_currency text)
returns text language plpgsql security definer set search_path = public as $$
declare pay public.payments;
begin
  perform public.billing_ensure_user(p_user);
  insert into public.payments (user_id, provider, provider_ref, kind, plan_id, amount_cents, currency, credits, status)
  values (p_user, p_provider, p_ref, 'subscription', p_plan, p_amount_cents, upper(p_currency), 0, 'succeeded')
  on conflict (provider_ref) do nothing returning * into pay;
  return case when pay.id is null then 'duplicate' else 'recorded' end;
end $$;

-- Reembolso o disputa: se registra en el pago. La retirada de créditos ya concedidos queda pendiente de decisión comercial.
create or replace function public.billing_mark_payment(p_provider text, p_ref text, p_status text)
returns text language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('refunded', 'disputed') then raise exception 'invalid_status'; end if;
  update public.payments set status = p_status where provider = p_provider and provider_ref = p_ref;
  return case when found then 'marked' else 'not_found' end;
end $$;

do $$ declare f text; begin
  foreach f in array array[
    'billing_claim_event(text,text,text,boolean)', 'billing_finish_event(text,text,text,text,uuid)',
    'billing_sync_subscription(uuid,text,text,text,text,timestamptz,timestamptz,boolean)',
    'billing_record_subscription_payment(uuid,text,text,text,integer,text)', 'billing_mark_payment(text,text,text)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
