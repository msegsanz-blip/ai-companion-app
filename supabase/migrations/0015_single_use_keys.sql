-- 0015 · Claves de petición de un solo uso (M-4) y vídeos con cobro (M-5).
--
-- Antes, una clave ya usada devolvía 'existing' en cualquier estado y la app volvía a generar: una clave
-- cobrada o liberada permitía otra generación gratis, y un doble clic generaba dos veces con un solo cobro.
-- Ahora billing_reserve distingue el estado y solo una reserva NUEVA ('reserved') autoriza a generar:
--   in_progress  · la misma petición se está generando (no se genera otra vez)
--   completed    · ya se generó y se cobró: el servidor la recupera de la conversación (generation_holds.message_id)
--   released     · terminó con error y se devolvió: hay que pedirla de nuevo con otra clave
--   key_conflict · la clave pertenece a otro tipo de contenido
-- La idempotencia del cobro no cambia: billing_capture y billing_release siguen siendo de un solo efecto.

alter table public.generation_holds add column if not exists message_id uuid references public.messages (id) on delete set null;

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

-- billing_capture con el mensaje entregado (para recuperar el contenido si se repite la clave).
drop function if exists public.billing_capture(uuid, uuid, uuid);
create or replace function public.billing_capture(p_user uuid, p_hold uuid, p_media uuid default null, p_message uuid default null)
returns text language plpgsql security definer set search_path = public as $$
declare h public.generation_holds;
begin
  perform 1 from public.wallets where user_id = p_user for update;
  select * into h from public.generation_holds where id = p_hold and user_id = p_user for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.status <> 'reserved' then return h.status; end if;
  update public.generation_holds
     set status = 'captured', settled_at = now(), media_id = coalesce(p_media, media_id), message_id = coalesce(p_message, message_id)
   where id = h.id;
  if h.credits > 0 then
    perform public.billing_log(p_user, 'capture', -h.credits, -h.credits, 'Consumo: ' || h.kind, h.id, p_media);
  end if;
  return 'captured';
end $$;

do $$ declare f text; begin
  foreach f in array array['billing_reserve(uuid,text,text,boolean)', 'billing_capture(uuid,uuid,uuid,uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
