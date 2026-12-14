-- COPIA DE SEGURIDAD (2026-12-13) de las definiciones del Supabase REAL que 0024 sustituye, exportadas con
-- pg_get_functiondef antes de aplicar 0024. Permisos en el real: EXECUTE solo para postgres y service_role.
-- Verificación: el md5 de cada definición (indicado encima) debe coincidir con
--   select md5(pg_get_functiondef('public.<firma>'::regprocedure));
-- Restaurarlas equivale a supabase/rollback/0024_rollback.sql (reversión segura, conserva characters.identity).

-- partner_create(uuid,uuid,text,text,integer,text,text) · md5 65afcdd9f4b9191b7ed9bb608ff765d4
CREATE OR REPLACE FUNCTION public.partner_create(p_user uuid, p_id uuid, p_name text, p_appearance text, p_age integer, p_portrait_path text, p_voice_id text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare verdict text;
begin
  perform public.billing_ensure_user(p_user);
  verdict := public.partner_can_create(p_user); -- toma el cerrojo del usuario hasta el final de la transacción
  if verdict <> 'allowed' then return verdict; end if;
  insert into public.characters (id, user_id, name, appearance, age, portrait_path, voice_id, active, last_used_at)
  values (p_id, p_user, p_name, p_appearance, p_age, p_portrait_path, p_voice_id, true, now());
  insert into public.conversations (user_id, character_id) values (p_user, p_id);
  -- Los retratos de la pareja nueva empiezan de cero.
  update public.trial_state set portrait_generations = 0 where user_id = p_user;
  return 'created';
end $function$;

-- partner_update(uuid,uuid,text,text,text) · md5 2a0f841a8ab82a182cccd32f49735aca
CREATE OR REPLACE FUNCTION public.partner_update(p_user uuid, p_character uuid, p_name text, p_appearance text, p_voice_id text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  update public.characters
     set name = coalesce(p_name, name), appearance = coalesce(p_appearance, appearance),
         voice_id = coalesce(p_voice_id, voice_id), updated_at = now()
   where id = p_character and user_id = p_user;
  return case when found then 'ok' else 'not_found' end;
end $function$;
