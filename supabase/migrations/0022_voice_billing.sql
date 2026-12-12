-- 0022 · Bloque C: notas de voz con cuota y créditos, reservas de foto y audio que no quedan retenidas para siempre y
-- contenido entregado que nunca queda sin cobrar.
--
-- Reglas comerciales (ya aprobadas; esta migración no cambia ningún precio ni límite):
--   · Premium incluye plans.monthly_audio (30) notas de voz al mes. Basic y la prueba gratuita no incluyen ninguna.
--   · Sin cuota (o agotada), la nota se paga con créditos: content_prices 'audio' (1) o 'audio_long' (2) a partir de
--     app_settings 'audio.long_threshold_chars' (600 caracteres).
--   · Los créditos solo se usan para voz si el usuario lo ha autorizado una vez (wallets.voice_auto_credits), y puede
--     desactivarlo cuando quiera. Con la autorización no se pide confirmación por cada nota.
--   · Si falla la generación o la entrega del audio, la reserva se libera: no se descuenta cuota ni créditos.
--
-- Cambios:
--   1. wallets.voice_auto_credits (+ fecha) y billing_set_voice_auto (solo service_role).
--   2. billing_reserve_voice: elige 'audio' o 'audio_long' por la longitud del texto que se va a decir, usa la
--      autorización guardada como confirmación de créditos y deja anotado el mensaje que se va a entregar.
--      Reutiliza billing_reserve (0015) sin cambiarla: misma prioridad cuota → créditos, mismo bloqueo por usuario y
--      la misma clave de un solo uso.
--   3. generation_holds.pending_message_id (sin clave foránea: el mensaje aún no existe al reservar) y
--      billing_bind_message para las fotos.
--   4. Caducidad también para las reservas de foto (10 min) y audio (5 min). Antes solo caducaban las de vídeo: si la
--      función de Vercel se cortaba entre reservar y cobrar, los créditos o la cuota quedaban retenidos para siempre.
--   5. billing_expire_holds: una reserva de foto o audio caducada cuyo mensaje SÍ se guardó (se entregó, pero el cobro
--      falló) se cobra en lugar de liberarse. Las de vídeo no cambian (0016/0017).

alter table public.wallets add column if not exists voice_auto_credits boolean not null default false;
alter table public.wallets add column if not exists voice_auto_updated_at timestamptz;
alter table public.generation_holds add column if not exists pending_message_id uuid;

insert into public.app_settings (key, value, description) values
  ('photo.hold_expiry_minutes', '10', 'Minutos tras los que se cierra una reserva de foto no confirmada (la generación dura como mucho 2 min).'),
  ('audio.hold_expiry_minutes', '5', 'Minutos tras los que se cierra una reserva de nota de voz no confirmada (la petición dura como mucho 1 min).')
on conflict (key) do nothing;

-- Caducidad al crear la reserva: vídeo como en 0016; ahora también foto y audio.
create or replace function public.generation_holds_set_expiry() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.expires_at is null then
    if new.kind like 'video%' then
      new.expires_at := new.created_at + make_interval(mins => coalesce(public.billing_setting_int('video.hold_expiry_minutes'), 75));
    elsif new.kind = 'photo' then
      new.expires_at := new.created_at + make_interval(mins => coalesce(public.billing_setting_int('photo.hold_expiry_minutes'), 10));
    elsif new.kind like 'audio%' then
      new.expires_at := new.created_at + make_interval(mins => coalesce(public.billing_setting_int('audio.hold_expiry_minutes'), 5));
    end if;
  end if;
  return new;
end $$;

-- Reservas de foto abiertas antes de esta migración (no hay de audio): caducan como las nuevas. Si su foto llegó a
-- guardarse, billing_expire_holds no puede saberlo (no tienen pending_message_id) y la libera, como hacía 0016 con vídeo.
update public.generation_holds
   set expires_at = created_at + make_interval(mins => coalesce(public.billing_setting_int('photo.hold_expiry_minutes'), 10))
 where status = 'reserved' and kind = 'photo' and expires_at is null;

-- Autorización (o retirada) del uso automático de créditos para notas de voz. Devuelve el valor guardado.
create or replace function public.billing_set_voice_auto(p_user uuid, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_enabled is null then raise exception 'invalid_value'; end if;
  perform public.billing_ensure_user(p_user);
  update public.wallets
     set voice_auto_credits = p_enabled,
         voice_auto_updated_at = case when voice_auto_credits is distinct from p_enabled then now() else voice_auto_updated_at end
   where user_id = p_user;
  return p_enabled;
end $$;

-- Reserva de una nota de voz de la pareja.
-- outcome (de billing_reserve): reserved | in_progress | completed | released | key_conflict | confirmation_required
--   (tiene créditos pero no ha autorizado su uso para voz) | insufficient_credits | unavailable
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

-- Anota el mensaje que va a entregar una reserva de foto (antes de guardarlo). Solo reservas vigentes del usuario.
create or replace function public.billing_bind_message(p_user uuid, p_hold uuid, p_message uuid)
returns text language plpgsql security definer set search_path = public as $$
declare h public.generation_holds;
begin
  select * into h from public.generation_holds where id = p_hold and user_id = p_user for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.status <> 'reserved' then return h.status; end if;
  if h.kind like 'video%' then raise exception 'not_supported'; end if;
  update public.generation_holds set pending_message_id = p_message where id = h.id;
  return 'bound';
end $$;

/*
 * Como 0016, con una diferencia para foto y audio: si la reserva caducada tiene un mensaje anotado y ese mensaje
 * existe (de la pareja, en una conversación del mismo usuario), el contenido se entregó y lo que falló fue el cobro, así que se cobra (una sola vez) en lugar de liberarse.
 * outcome por reserva: released | captured (cobrada ahora o ya cerrada) | active (aún vigente)
 */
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
    hold_id := c.id; user_id := c.user_id;
    -- Evidencia de entrega: el mensaje anotado existe, es de la pareja y está en una conversación de ESTE usuario.
    if h.kind not like 'video%' and h.pending_message_id is not null
       and exists (select 1 from public.messages m join public.conversations cv on cv.id = m.conversation_id
                    where m.id = h.pending_message_id and m.role = 'assistant' and cv.user_id = h.user_id) then
      outcome := public.billing_capture(c.user_id, c.id, null, h.pending_message_id);
    else
      outcome := public.billing_release(c.user_id, c.id, 'expired');
    end if;
    return next;
  end loop;
end $$;

do $$ declare f text; begin
  foreach f in array array['billing_set_voice_auto(uuid,boolean)', 'billing_reserve_voice(uuid,integer,text,uuid)',
                           'billing_bind_message(uuid,uuid,uuid)', 'billing_expire_holds(uuid,integer)',
                           'generation_holds_set_expiry()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
