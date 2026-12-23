-- 0030: contenido bloqueado sin generación anticipada y sin gasto automático.
--
-- Rediseño de planes y créditos (sesión 6b): primero lo incluido en el plan; agotado, cada gasto adicional lo autoriza el
-- usuario con una pulsación en el chat. Esta migración es ADITIVA: no borra columnas, funciones ni datos, y no modifica
-- ninguna función existente (billing_reserve, billing_reserve_voice, billing_reserve_media, billing_unlock y los
-- permisos de 0022/0029 quedan idénticos para el código que aún los use). El código nuevo deja de usarlos.
--
-- 1. messages.status admite 'locked': tarjeta bloqueada de foto o vídeo guardada en el historial, SIN contenido generado
--    (se dibuja en el navegador con el retrato de la pareja desenfocado). Al desbloquearla, el mismo mensaje pasa a
--    'ready' (foto) o 'pending' (vídeo en cola).
-- 2. content_offers: la petición pendiente de cada tarjeta (foto, vídeo o nota de voz de un mensaje ya escrito), para
--    desbloquearla más tarde, desde otro dispositivo o tras comprar/cambiar de plan. Solo la lee su dueño (RLS) y solo
--    la escribe el servidor (funciones de abajo).
-- 3. billing_reserve_explicit: el orden de billing_reserve (prueba visible → plan → créditos con confirmación expresa)
--    SIN la foto difuminada de prueba (nunca se genera contenido antes de pagar) y sin ningún permiso automático.
-- 4. billing_reserve_voice_explicit: nota de voz con la cuota del plan; con créditos, solo con confirmación expresa
--    (ignora voice_auto_credits y media_auto_credits).
-- 5. offer_begin / offer_settle: desbloqueo de una tarjeta con una sola reserva por intento. Dos pulsaciones o dos
--    dispositivos a la vez: la fila de la oferta se bloquea (for update) y el segundo recibe in_progress; la clave del
--    intento (offer-<id>-<n>) hace imposible un segundo cargo.
--
-- Reversión: supabase/rollback/0030_rollback.sql (borra funciones y tabla; las tarjetas 'locked' pasan a 'failed' para
-- poder restaurar la restricción anterior; ningún saldo ni cuota se toca).

alter table public.messages drop constraint if exists messages_status_check;
alter table public.messages add constraint messages_status_check check (status in ('ready', 'pending', 'failed', 'locked'));

create table if not exists public.content_offers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  character_id uuid not null references public.characters (id) on delete cascade,
  message_id uuid not null unique references public.messages (id) on delete cascade,
  kind text not null check (kind in ('photo', 'video_5s', 'audio')),
  request text not null default '' check (char_length(request) <= 2000),
  status text not null default 'open' check (status in ('open', 'processing', 'delivered')),
  attempts integer not null default 0 check (attempts >= 0),
  current_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists content_offers_user on public.content_offers (user_id, created_at desc);
alter table public.content_offers enable row level security;
drop policy if exists "read own offers" on public.content_offers;
create policy "read own offers" on public.content_offers for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete on public.content_offers from anon, authenticated;

-- Reserva con autorización expresa: como billing_reserve (0025) pero sin foto difuminada de prueba.
create or replace function public.billing_reserve_explicit(p_user uuid, p_kind text, p_idempotency_key text, p_confirm_credits boolean default false)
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
  select * into w from public.wallets where user_id = p_user for update;

  select * into h from public.generation_holds where user_id = p_user and idempotency_key = p_idempotency_key;
  if found then
    return query select
      (case when h.kind <> p_kind then 'key_conflict'
            when h.status = 'reserved' then 'in_progress'
            when h.status = 'captured' then 'completed'
            else 'released' end)::text,
      h.id, h.source, h.credits, false;
    return;
  end if;

  select cp.credits into price from public.content_prices cp where cp.kind = p_kind and cp.active;
  if price is null then return query select 'unavailable'::text, null::uuid, null::text, 0, false; return; end if;

  select * into pl from public.billing_current_plan(p_user);
  v_trial := pl.plan_id is null and public.trial_available(p_user);

  -- 1. Foto incluida en la prueba gratuita.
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

  -- 3. Créditos: solo con la autorización expresa de este gasto.
  if w.balance - w.reserved >= price then
    if not coalesce(p_confirm_credits, false) then
      return query select 'confirmation_required'::text, null::uuid, 'credits'::text, price, false;
      return;
    end if;
    insert into public.generation_holds (user_id, kind, source, credits, idempotency_key)
    values (p_user, p_kind, 'credits', price, p_idempotency_key) returning * into h;
    perform public.billing_log(p_user, 'reserve', 0, price, 'Reserva: ' || p_kind, h.id);
    return query select 'reserved'::text, h.id, h.source, price, false;
    return;
  end if;

  return query select 'insufficient_credits'::text, null::uuid, null::text, price, false;
end $$;

-- Nota de voz: solo lo incluido en el plan sin preguntar; nunca créditos sin confirmación (sin permisos automáticos).
create or replace function public.billing_reserve_voice_explicit(p_user uuid, p_chars integer, p_idempotency_key text, p_message uuid default null)
returns table (outcome text, hold_id uuid, source text, credits integer, kind text)
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if p_chars is null or p_chars < 1 then raise exception 'invalid_length'; end if;
  perform public.billing_ensure_user(p_user);
  perform public.billing_expire_holds(p_user, 20);
  select * into r from public.billing_reserve_explicit(p_user, 'audio', p_idempotency_key, false);
  if r.outcome = 'reserved' and p_message is not null then
    update public.generation_holds set pending_message_id = p_message where id = r.hold_id;
  end if;
  return query select r.outcome, r.hold_id, r.source, r.credits, 'audio'::text;
end $$;

-- Crea la tarjeta de una petición pendiente. El mensaje debe ser de una conversación del usuario con esa pareja.
create or replace function public.offer_create(p_user uuid, p_character uuid, p_message uuid, p_kind text, p_request text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_kind not in ('photo', 'video_5s', 'audio') then raise exception 'invalid_kind'; end if;
  if not exists (
    select 1 from public.messages m join public.conversations c on c.id = m.conversation_id
     where m.id = p_message and c.user_id = p_user and c.character_id = p_character and m.role = 'assistant'
  ) then raise exception 'not_found'; end if;
  insert into public.content_offers (user_id, character_id, message_id, kind, request)
  values (p_user, p_character, p_message, p_kind, left(coalesce(p_request, ''), 2000))
  on conflict (message_id) do nothing
  returning id into v_id;
  if v_id is null then select co.id into v_id from public.content_offers co where co.message_id = p_message and co.user_id = p_user; end if;
  return v_id;
end $$;

-- Desbloqueo: reserva lo incluido o, con p_confirm (la pulsación del usuario), los créditos. Una reserva por intento.
-- outcome: reserved | in_progress | completed | not_found | confirmation_required | insufficient_credits | unavailable
create or replace function public.offer_begin(p_user uuid, p_offer uuid, p_confirm boolean default false)
returns table (outcome text, offer_id uuid, message_id uuid, character_id uuid, kind text, request text, hold_id uuid, source text, credits integer, idempotency_key text)
language plpgsql security definer set search_path = public as $$
declare
  o public.content_offers;
  h public.generation_holds;
  r record;
  v_key text;
begin
  perform public.billing_ensure_user(p_user);
  perform public.billing_expire_holds(p_user, 20);
  select co.* into o from public.content_offers co where co.id = p_offer and co.user_id = p_user for update;
  if not found then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, 0, null::text;
    return;
  end if;
  if o.status = 'delivered' then
    return query select 'completed'::text, o.id, o.message_id, o.character_id, o.kind, o.request, null::uuid, null::text, 0, o.current_key;
    return;
  end if;
  if o.status = 'processing' and o.current_key is not null then
    select gh.* into h from public.generation_holds gh where gh.user_id = p_user and gh.idempotency_key = o.current_key;
    if found and h.status = 'reserved' then
      return query select 'in_progress'::text, o.id, o.message_id, o.character_id, o.kind, o.request, h.id, h.source, h.credits, o.current_key;
      return;
    end if;
    if found and h.status = 'captured' then
      update public.content_offers co set status = 'delivered', updated_at = now() where co.id = o.id;
      return query select 'completed'::text, o.id, o.message_id, o.character_id, o.kind, o.request, h.id, h.source, h.credits, o.current_key;
      return;
    end if;
    -- Reserva liberada o caducada: la tarjeta vuelve a estar disponible (nuevo intento, nueva clave).
  end if;
  v_key := 'offer-' || o.id::text || '-' || (o.attempts + 1)::text;
  select * into r from public.billing_reserve_explicit(p_user, o.kind, v_key, coalesce(p_confirm, false));
  if r.outcome <> 'reserved' then
    update public.content_offers co set status = 'open', updated_at = now() where co.id = o.id and co.status <> 'open';
    return query select r.outcome, o.id, o.message_id, o.character_id, o.kind, o.request, null::uuid, r.source, r.credits, null::text;
    return;
  end if;
  update public.generation_holds gh set pending_message_id = o.message_id where gh.id = r.hold_id;
  update public.content_offers co set status = 'processing', attempts = co.attempts + 1, current_key = v_key, updated_at = now() where co.id = o.id;
  return query select 'reserved'::text, o.id, o.message_id, o.character_id, o.kind, o.request, r.hold_id, r.source, r.credits, v_key;
end $$;

-- Cierre de un intento: entregado (definitivo) o devuelto a disponible (la reserva se libera aparte, billing_release).
create or replace function public.offer_settle(p_user uuid, p_offer uuid, p_delivered boolean)
returns text
language plpgsql security definer set search_path = public as $$
declare v_status text;
begin
  update public.content_offers co
     set status = case when p_delivered then 'delivered' else 'open' end, updated_at = now()
   where co.id = p_offer and co.user_id = p_user and co.status <> 'delivered'
  returning co.status into v_status;
  return coalesce(v_status, 'unchanged');
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'billing_reserve_explicit(uuid,text,text,boolean)',
    'billing_reserve_voice_explicit(uuid,integer,text,uuid)',
    'offer_create(uuid,uuid,uuid,text,text)',
    'offer_begin(uuid,uuid,boolean)',
    'offer_settle(uuid,uuid,boolean)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
grant select on public.content_offers to authenticated;
grant all on public.content_offers to service_role;
