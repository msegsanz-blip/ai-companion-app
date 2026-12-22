-- 0029: «Usar mis créditos automáticamente», autorización general para fotos, vídeos y notas de voz.
--
-- Antes (0022): wallets.voice_auto_credits autoriza usar créditos SOLO en notas de voz, sin confirmar cada nota.
-- Ahora: wallets.media_auto_credits autoriza además fotos y vídeos (cuando se agota lo incluido en el plan).
--
-- Permisos existentes (no se amplían):
--   * Nueva columna con valor por defecto FALSE para todos, también para quien ya tenía la voz autorizada: su permiso
--     sigue siendo exclusivamente de voz (voice_auto_credits = true, media_auto_credits = false) hasta que active
--     expresamente la autorización general. No hay ninguna actualización de datos en esta migración.
--   * Activar la autorización general (consentimiento expreso) activa media y voz; desactivarla retira ambas.
--   * La autorización solo de voz se puede seguir retirando (billing_set_voice_auto(false), de 0022, sin cambios).
--
-- Ámbito: solo reservas de 'photo' y 'video_*'. No se aplica a horas de conversación (billing_buy_chat_hour), ni al
-- desbloqueo de fotos difuminadas (billing_unlock), ni a ningún otro consumo. Precios, planes, cuotas y orden de
-- consumo (prueba → plan → créditos) no cambian: se reutiliza billing_reserve (0025) tal cual; esta función solo
-- decide, EN EL SERVIDOR, si el uso de créditos está autorizado sin confirmación.
--
-- Compatible con el código desplegado antes de esta migración (no lee la columna nueva ni llama a las funciones
-- nuevas; billing_reserve, billing_reserve_voice y billing_set_voice_auto quedan idénticas).
-- Reversión: drop function billing_reserve_media, billing_set_auto_credits; alter table wallets drop column
-- media_auto_credits, media_auto_updated_at (solo se pierde la preferencia general; la de voz se conserva).

alter table public.wallets add column if not exists media_auto_credits boolean not null default false;
alter table public.wallets add column if not exists media_auto_updated_at timestamptz;

-- Activa o retira la autorización general. Devuelve el estado guardado de las dos autorizaciones.
create or replace function public.billing_set_auto_credits(p_user uuid, p_enabled boolean)
returns table (media_enabled boolean, voice_enabled boolean)
language plpgsql security definer set search_path = public as $$
declare w public.wallets;
begin
  if p_enabled is null then raise exception 'invalid_value'; end if;
  perform public.billing_ensure_user(p_user);
  update public.wallets
     set media_auto_credits = p_enabled,
         media_auto_updated_at = case when media_auto_credits is distinct from p_enabled then now() else media_auto_updated_at end,
         voice_auto_credits = p_enabled,
         voice_auto_updated_at = case when voice_auto_credits is distinct from p_enabled then now() else voice_auto_updated_at end
   where user_id = p_user
  returning * into w;
  return query select w.media_auto_credits, w.voice_auto_credits;
end $$;

-- Reserva de una foto o un vídeo: igual que billing_reserve, pero los créditos también quedan autorizados si el usuario
-- activó la autorización general. outcome/hold_id/source/credits/locked como billing_reserve; auto_enabled informa.
create or replace function public.billing_reserve_media(p_user uuid, p_kind text, p_idempotency_key text, p_confirm_credits boolean default false)
returns table (outcome text, hold_id uuid, source text, credits integer, locked boolean, auto_enabled boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_auto boolean;
  r record;
begin
  if p_kind is null or not (p_kind = 'photo' or p_kind like 'video\_%') then raise exception 'invalid_kind'; end if;
  perform public.billing_ensure_user(p_user);
  select coalesce(w.media_auto_credits, false) into v_auto from public.wallets w where w.user_id = p_user;
  select * into r from public.billing_reserve(p_user, p_kind, p_idempotency_key, coalesce(p_confirm_credits, false) or coalesce(v_auto, false));
  return query select r.outcome, r.hold_id, r.source, r.credits, r.locked, coalesce(v_auto, false);
end $$;

do $$
declare f text;
begin
  foreach f in array array['billing_set_auto_credits(uuid,boolean)', 'billing_reserve_media(uuid,text,text,boolean)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
