-- 0017 · Vídeos que terminan después de caducar su reserva.
--
-- Antes (0016): si la reserva de un vídeo ya se había liberado por caducidad y el vídeo llegaba después, se entregaba
-- sin cobrar; y la limpieza liberaba a los 75 min aunque el vídeo se siguiera procesando y consultando.
--
-- Ahora:
-- · billing_extend_hold: mientras el vídeo se sigue procesando y alguien lo consulta, su reserva no caduca
--   (se amplía a now() + 30 min), con un tope duro de 3 h desde que se creó. Solo caducan las reservas abandonadas.
-- · billing_settle_video: el ÚNICO paso que autoriza entregar un vídeo terminado. Bajo el bloqueo de la cartera:
--     reserved                 → se cobra (como billing_capture)                                → 'captured'
--     captured                 → ya cobrado, no se cobra otra vez                               → 'captured'
--     released por caducidad   → nuevo cobro con la MISMA fuente:
--                                  créditos: los mismos créditos que el usuario confirmó, si los tiene disponibles
--                                  plan: un vídeo incluido del periodo ACTUAL, si queda (nunca créditos sin confirmar)
--                                → 'captured' (settle_reason 'delivered_late') | 'insufficient_credits' | 'limit_reached'
--     released por fallo       → nunca se cobra ni se entrega                                   → 'released'
--   Si no devuelve 'captured', el vídeo NO se entrega.

alter table public.generation_holds drop constraint if exists generation_holds_settle_reason_check;
alter table public.generation_holds add constraint generation_holds_settle_reason_check
  check (settle_reason in ('delivered', 'delivered_late', 'failed', 'expired'));

insert into public.app_settings (key, value, description) values
  ('video.hold_max_minutes', '180', 'Tope de una reserva de vídeo que se sigue consultando mientras se procesa (minutos desde su creación).'),
  ('video.hold_extend_minutes', '30', 'Al consultar un vídeo que se sigue procesando, su reserva no caduca antes de este margen (minutos).')
on conflict (key) do nothing;

-- Vídeo en proceso y consultado: la reserva sigue vigente (no se libera una generación activa).
create or replace function public.billing_extend_hold(p_user uuid, p_hold uuid)
returns text language plpgsql security definer set search_path = public as $$
declare h public.generation_holds; v_until timestamptz;
begin
  select * into h from public.generation_holds where id = p_hold and user_id = p_user for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.status <> 'reserved' then return h.status; end if;
  if h.kind not like 'video%' then return 'reserved'; end if;
  v_until := least(h.created_at + make_interval(mins => coalesce(public.billing_setting_int('video.hold_max_minutes'), 180)),
                   now() + make_interval(mins => coalesce(public.billing_setting_int('video.hold_extend_minutes'), 30)));
  if h.expires_at is null or h.expires_at < v_until then
    update public.generation_holds set expires_at = v_until where id = h.id;
  end if;
  return 'reserved';
end $$;

create or replace function public.billing_settle_video(p_user uuid, p_hold uuid, p_message uuid default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  h public.generation_holds;
  w public.wallets;
  pl record;
  units integer;
  v_used integer;
begin
  select * into w from public.wallets where user_id = p_user for update;
  select * into h from public.generation_holds where id = p_hold and user_id = p_user for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.kind not like 'video%' then raise exception 'not_a_video_hold'; end if;

  if h.status = 'captured' then return 'captured'; end if;
  if h.status = 'reserved' then return public.billing_capture(p_user, p_hold, null, p_message); end if;
  -- Liberada por un fallo (Venice la rechazó, la cola falló…): nunca se entrega.
  if h.settle_reason is distinct from 'expired' then return 'released'; end if;

  -- Liberada por caducidad y el vídeo ha terminado: nuevo cobro con la misma fuente, o no se entrega.
  if h.source = 'credits' then
    if w.balance - w.reserved < h.credits then return 'insufficient_credits'; end if;
    update public.generation_holds
       set status = 'captured', settle_reason = 'delivered_late', settled_at = now(), message_id = coalesce(p_message, message_id)
     where id = h.id;
    perform public.billing_log(p_user, 'capture', -h.credits, 0, 'Consumo: ' || h.kind || ' (entregado tras caducar la reserva)', h.id);
    return 'captured';
  elsif h.source = 'plan' then
    select * into pl from public.billing_current_plan(p_user);
    if pl.plan_id is null then return 'limit_reached'; end if;
    units := (select cp.credits from public.content_prices cp where cp.kind = h.kind) / 5;
    insert into public.usage_counters (user_id, period_start, kind) values (p_user, pl.period_start, 'video') on conflict do nothing;
    select uc.used into v_used from public.usage_counters uc
     where uc.user_id = p_user and uc.period_start = pl.period_start and uc.kind = 'video' for update;
    if v_used + units > pl.monthly_videos then return 'limit_reached'; end if;
    update public.usage_counters set used = used + units where user_id = p_user and period_start = pl.period_start and kind = 'video';
    update public.generation_holds
       set status = 'captured', settle_reason = 'delivered_late', settled_at = now(), period_start = pl.period_start,
           message_id = coalesce(p_message, message_id)
     where id = h.id;
    return 'captured';
  end if;
  return 'limit_reached';
end $$;

do $$ declare f text; begin
  foreach f in array array['billing_extend_hold(uuid,uuid)', 'billing_settle_video(uuid,uuid,uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
