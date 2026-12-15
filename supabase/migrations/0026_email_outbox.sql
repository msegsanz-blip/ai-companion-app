-- 0026 · Correos transaccionales: cola de notificaciones (email_outbox).
--
-- Un registro por correo, con clave única (dedupe_key) derivada del evento confirmado: aunque Stripe reenvíe un
-- webhook, la sincronización y el webhook procesen el mismo cambio o dos procesos lo intenten a la vez, solo existe
-- un registro y solo se envía un correo.
--
-- Qué se guarda (mínimo necesario):
--   · tipo de correo, usuario, clave del evento, fechas, estado, intentos, identificador de Resend y error técnico;
--   · payload: identificadores (suscripción, pago, programación) y, tras el primer intento, una instantánea de los
--     datos de la plantilla (plan, importes, fechas). Nunca conversaciones, parejas, imágenes ni el cuerpo del correo;
--   · recipient: SOLO en el correo de eliminación de cuenta (la cuenta ya no existe al enviarlo). Se borra en cuanto el
--     envío termina (aceptado, fallido u omitido). En el resto de correos la dirección se lee de Supabase Auth al enviar.
-- Al eliminar una cuenta, sus registros se borran en cascada (el de eliminación no tiene user_id).
--
-- Estados: pending → processing → accepted (aceptado por Resend) → delivered | bounced (webhook de Resend);
--          failed (definitivo, sin más intentos); skipped (no corresponde enviarlo: configuración, cuenta inexistente,
--          prueba ya superada por una suscripción, etc.).
-- Concurrencia: email_claim reserva registros con FOR UPDATE SKIP LOCKED y un plazo (locked_until). Si un proceso
-- muere a mitad, el registro vuelve a estar disponible al vencer el plazo; la clave de idempotencia de Resend evita
-- un segundo envío del mismo correo en ese caso.
-- Sin acceso desde el navegador: RLS activado sin políticas y funciones solo para service_role.

create table if not exists public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in (
    'welcome', 'trial_ended', 'plan_activated', 'plan_upgraded', 'downgrade_scheduled', 'downgrade_effective',
    'downgrade_canceled', 'subscription_canceled', 'subscription_reactivated', 'subscription_ended', 'payment_failed',
    'credits_purchased', 'account_deleted')),
  user_id uuid references auth.users (id) on delete cascade,
  dedupe_key text not null,
  payload jsonb not null default '{}'::jsonb,
  recipient text,
  status text not null default 'pending' check (status in ('pending', 'processing', 'accepted', 'delivered', 'bounced', 'failed', 'skipped')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  provider_message_id text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  delivered_at timestamptz,
  constraint email_outbox_dedupe unique (dedupe_key),
  constraint email_outbox_target check (user_id is not null or recipient is not null or status in ('accepted', 'delivered', 'bounced', 'failed', 'skipped'))
);

create index if not exists email_outbox_due on public.email_outbox (next_attempt_at) where status in ('pending', 'processing');
create index if not exists email_outbox_user on public.email_outbox (user_id);
create index if not exists email_outbox_message on public.email_outbox (provider_message_id) where provider_message_id is not null;

alter table public.email_outbox enable row level security;
revoke all on table public.email_outbox from public, anon, authenticated;
grant select, insert, update, delete on table public.email_outbox to service_role;

/* Encola un correo. Idempotente por clave: 'queued' la primera vez, 'duplicate' después (sin modificar nada). */
create or replace function public.email_enqueue(p_kind text, p_user uuid, p_key text, p_payload jsonb default '{}'::jsonb,
  p_recipient text default null)
returns text language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_key is null or length(p_key) = 0 or length(p_key) > 200 then raise exception 'invalid_key'; end if;
  if p_user is null and p_recipient is null then raise exception 'no_target'; end if;
  insert into public.email_outbox (kind, user_id, dedupe_key, payload, recipient)
  values (p_kind, p_user, p_key, coalesce(p_payload, '{}'::jsonb), p_recipient)
  on conflict (dedupe_key) do nothing
  returning id into v_id;
  return case when v_id is null then 'duplicate' else 'queued' end;
end $$;

/*
 * Reserva hasta p_limit correos listos (pendientes con su hora cumplida, o en proceso con el plazo vencido) y los
 * marca «processing» con un plazo de p_lease_seconds. Dos procesos simultáneos nunca reciben el mismo registro.
 */
create or replace function public.email_claim(p_limit integer default 10, p_lease_seconds integer default 120)
returns setof public.email_outbox language plpgsql security definer set search_path = public as $$
begin
  return query
  update public.email_outbox o
     set status = 'processing', attempts = o.attempts + 1, locked_until = now() + make_interval(secs => greatest(p_lease_seconds, 10)),
         updated_at = now()
   where o.id in (
     select x.id from public.email_outbox x
      where (x.status = 'pending' and x.next_attempt_at <= now())
         or (x.status = 'processing' and x.locked_until < now())
      order by x.next_attempt_at
      limit greatest(least(p_limit, 50), 1)
      for update skip locked)
  returning o.*;
end $$;

/*
 * Resultado de un intento. p_status: accepted | failed | skipped | retry (vuelve a pending en p_retry_at).
 * Solo actúa sobre registros en proceso (un resultado tardío de un proceso cuyo plazo venció no pisa a otro).
 * p_payload (opcional) guarda la instantánea de datos de la plantilla para que los reintentos envíen exactamente lo
 * mismo. Al terminar (accepted, failed, skipped) se borra la dirección guardada (solo existe en el de eliminación).
 */
create or replace function public.email_complete(p_id uuid, p_status text, p_message_id text default null, p_error text default null,
  p_retry_at timestamptz default null, p_payload jsonb default null)
returns text language plpgsql security definer set search_path = public as $$
declare v_final boolean := p_status in ('accepted', 'failed', 'skipped');
begin
  if p_status not in ('accepted', 'failed', 'skipped', 'retry') then raise exception 'invalid_status'; end if;
  update public.email_outbox
     set status = case when p_status = 'retry' then 'pending' else p_status end,
         provider_message_id = coalesce(p_message_id, provider_message_id),
         last_error = case when p_error is null then last_error else left(p_error, 500) end,
         next_attempt_at = case when p_status = 'retry' then coalesce(p_retry_at, now() + interval '5 minutes') else next_attempt_at end,
         payload = coalesce(p_payload, payload),
         recipient = case when v_final then null else recipient end,
         locked_until = null,
         sent_at = case when p_status = 'accepted' then now() else sent_at end,
         updated_at = now()
   where id = p_id and status = 'processing';
  return case when found then 'updated' else 'not_processing' end;
end $$;

/* Evento del proveedor (webhook de Resend firmado): entregado, rebotado o queja. Idempotente. */
create or replace function public.email_provider_event(p_message_id text, p_event text)
returns text language plpgsql security definer set search_path = public as $$
begin
  if p_event not in ('delivered', 'bounced', 'complained') then raise exception 'invalid_event'; end if;
  update public.email_outbox
     set status = case when p_event = 'delivered' then 'delivered' else 'bounced' end,
         delivered_at = case when p_event = 'delivered' then coalesce(delivered_at, now()) else delivered_at end,
         last_error = case when p_event = 'delivered' then last_error else p_event end,
         updated_at = now()
   where provider_message_id = p_message_id
     and status in ('accepted', 'delivered', 'bounced')
     -- «entregado» no deshace un rebote o queja posterior ya registrado.
     and not (p_event = 'delivered' and status = 'bounced');
  return case when found then 'updated' else 'not_found' end;
end $$;

do $$ declare f text; begin
  foreach f in array array['email_enqueue(text, uuid, text, jsonb, text)', 'email_claim(integer, integer)',
    'email_complete(uuid, text, text, text, timestamptz, jsonb)', 'email_provider_event(text, text)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
