-- REVERSIÓN de 0022 (NO es una migración: no se aplica automáticamente).
-- Uso solo con autorización, en una transacción, y DESPUÉS de volver a desplegar un código anterior al bloque C
-- (el código del bloque C llama a billing_reserve_voice y billing_bind_message).
-- Efecto en datos: se pierde la autorización de créditos para voz (wallets.voice_auto_credits) y la anotación de
-- mensajes pendientes. Las reservas de foto/audio conservan su caducidad (expires_at) y se cierran como en 0016.
-- Restaura generation_holds_set_expiry y billing_expire_holds de 0016. No toca precios, saldos ni movimientos.
begin;

drop function if exists public.billing_reserve_voice(uuid, integer, text, uuid);
drop function if exists public.billing_bind_message(uuid, uuid, uuid);
drop function if exists public.billing_set_voice_auto(uuid, boolean);
create or replace function public.generation_holds_set_expiry() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind like 'video%' and new.expires_at is null then
    new.expires_at := new.created_at + make_interval(mins => coalesce(public.billing_setting_int('video.hold_expiry_minutes'), 75));
  end if;
  return new;
end $$;

create or replace function public.billing_expire_holds(p_user uuid default null, p_limit integer default 50)
returns table (hold_id uuid, user_id uuid, outcome text)
language plpgsql security definer set search_path = public as $$
declare c record; h public.generation_holds;
begin
  for c in
    select g.id, g.user_id from public.generation_holds g
     where g.status = 'reserved' and g.expires_at is not null and g.expires_at <= now()
       and (p_user is null or g.user_id = p_user)
     order by g.expires_at
     limit greatest(1, least(coalesce(p_limit, 50), 500))
  loop
    perform 1 from public.wallets w where w.user_id = c.user_id for update;
    select * into h from public.generation_holds g where g.id = c.id for update;
    if h.status <> 'reserved' then
      hold_id := c.id; user_id := c.user_id; outcome := h.status; return next; continue;
    end if;
    if h.expires_at > now() then
      hold_id := c.id; user_id := c.user_id; outcome := 'active'; return next; continue;
    end if;
    hold_id := c.id; user_id := c.user_id; outcome := public.billing_release(c.user_id, c.id, 'expired'); return next;
  end loop;
end $$;

alter table public.generation_holds drop column if exists pending_message_id;
alter table public.wallets drop column if exists voice_auto_updated_at;
alter table public.wallets drop column if exists voice_auto_credits;
delete from public.app_settings where key in ('photo.hold_expiry_minutes', 'audio.hold_expiry_minutes');

do $$ declare f text; begin
  foreach f in array array['billing_expire_holds(uuid,integer)', 'generation_holds_set_expiry()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

commit;
