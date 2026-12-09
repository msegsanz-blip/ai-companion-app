-- 0016 · Caducidad de las reservas de vídeo abandonadas (M-6).
--
-- Un vídeo se reserva (créditos o vídeo del plan) antes de encolarlo en Venice y se confirma o libera cuando el
-- navegador consulta su estado. Si nadie vuelve a consultarlo (pestaña cerrada, error de red), la reserva quedaba
-- 'reserved' para siempre y los créditos seguían retenidos.
--
-- Ahora cada reserva de vídeo tiene una caducidad (expires_at = creación + 'video.hold_expiry_minutes', 75 min).
-- El trabajo firmado que permite consultar o confirmar el vídeo caduca antes (60 min, src/lib/server/http.ts), y la
-- consulta más larga dura 120 s: cuando la reserva caduca ya nadie puede confirmarla, así que liberarla nunca
-- interrumpe una generación activa.
--
-- billing_expire_holds libera solo reservas 'reserved' ya caducadas, una a una, con los mismos bloqueos que
-- billing_capture/billing_release (cartera del usuario y luego la reserva). Es de un solo efecto: una reserva ya
-- cobrada o liberada no cambia; si compite con un cobro, gana el primero y el otro no hace nada (nunca cobro y
-- devolución a la vez, nunca dos devoluciones).
--
-- Estados registrados: generation_holds.settle_reason ('delivered' | 'failed' | 'expired') + settled_at, y el
-- movimiento del libro de la cartera («Reserva caducada: liberada»).

alter table public.generation_holds add column if not exists expires_at timestamptz;
alter table public.generation_holds add column if not exists settle_reason text;
do $$ begin
  alter table public.generation_holds add constraint generation_holds_settle_reason_check
    check (settle_reason in ('delivered', 'failed', 'expired'));
exception when duplicate_object then null; end $$;
create index if not exists generation_holds_expiring on public.generation_holds (expires_at) where status = 'reserved';

insert into public.app_settings (key, value, description) values
  ('video.hold_expiry_minutes', '75',
   'Minutos tras los que se libera una reserva de vídeo no confirmada. Debe superar la validez del trabajo de vídeo (60 min) más la consulta más larga (2 min).')
on conflict (key) do nothing;

-- Caducidad al crear la reserva (solo vídeos: fotos y audio se confirman o liberan en la misma petición).
create or replace function public.generation_holds_set_expiry() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind like 'video%' and new.expires_at is null then
    new.expires_at := new.created_at + make_interval(mins => coalesce(public.billing_setting_int('video.hold_expiry_minutes'), 75));
  end if;
  return new;
end $$;
drop trigger if exists generation_holds_expiry on public.generation_holds;
create trigger generation_holds_expiry before insert on public.generation_holds
  for each row execute function public.generation_holds_set_expiry();

-- Motivo de cierre al cobrar (billing_capture no cambia).
create or replace function public.generation_holds_settle_reason() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'reserved' and new.status = 'captured' then new.settle_reason := coalesce(new.settle_reason, 'delivered'); end if;
  if old.status = 'reserved' and new.status = 'released' then new.settle_reason := coalesce(new.settle_reason, 'failed'); end if;
  return new;
end $$;
drop trigger if exists generation_holds_settle on public.generation_holds;
create trigger generation_holds_settle before update of status on public.generation_holds
  for each row execute function public.generation_holds_settle_reason();

-- Reservas de vídeo abiertas antes de esta migración.
update public.generation_holds
   set expires_at = created_at + make_interval(mins => coalesce(public.billing_setting_int('video.hold_expiry_minutes'), 75))
 where kind like 'video%' and expires_at is null;

-- billing_release con motivo (misma lógica que 0008; p_reason por defecto 'failed').
drop function if exists public.billing_release(uuid, uuid);
create or replace function public.billing_release(p_user uuid, p_hold uuid, p_reason text default 'failed')
returns text language plpgsql security definer set search_path = public as $$
declare h public.generation_holds;
begin
  if p_reason not in ('failed', 'expired') then raise exception 'invalid_reason'; end if;
  perform 1 from public.wallets where user_id = p_user for update;
  select * into h from public.generation_holds where id = p_hold and user_id = p_user for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.status <> 'reserved' then return h.status; end if;
  update public.generation_holds set status = 'released', settled_at = now(), settle_reason = p_reason where id = h.id;
  if h.source = 'credits' then
    perform public.billing_log(p_user, 'release', 0, -h.credits,
      case when p_reason = 'expired' then 'Reserva caducada: liberada' else 'Generación fallida: reserva liberada' end, h.id);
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
 * Libera las reservas caducadas (de un usuario, o de todos si p_user es null), como mucho p_limit.
 * Cada reserva se vuelve a comprobar bajo bloqueo: solo se libera si sigue 'reserved' y ya ha caducado.
 * outcome por reserva: released (liberada ahora) | captured / released (ya cerrada por otro) | active (aún vigente)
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
    hold_id := c.id; user_id := c.user_id; outcome := public.billing_release(c.user_id, c.id, 'expired'); return next;
  end loop;
end $$;

do $$ declare f text; begin
  foreach f in array array['billing_release(uuid,uuid,text)', 'billing_expire_holds(uuid,integer)',
                           'generation_holds_set_expiry()', 'generation_holds_settle_reason()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
