-- REVERSIÓN SEGURA de 0024 (NO es una migración: no se aplica automáticamente).
-- Uso solo con autorización, en una transacción, y DESPUÉS de volver a desplegar un código anterior a la identidad
-- (el código nuevo llama a partner_create/partner_update con p_identity).
-- NO elimina datos: restaura tal cual las funciones partner_create/partner_update de 0019 (y sus permisos) y CONSERVA
-- la columna characters.identity con su restricción y todas las identidades elegidas. El código anterior no lee esa
-- columna, así que funciona igual; volver a aplicar 0024 después es seguro (idempotente) y recupera la funcionalidad
-- con las identidades intactas. Voz, retrato, conversaciones, créditos y demás datos no se tocan.
-- Antes de ejecutarla, guarda una copia de las identidades (solo id e identidad), por ejemplo:
--   select json_agg(json_build_object('id', id, 'identity', identity)) from public.characters where identity is not null;
begin;

drop function if exists public.partner_create(uuid, uuid, text, text, integer, text, text, text);
drop function if exists public.partner_update(uuid, uuid, text, text, text, text);

create or replace function public.partner_create(p_user uuid, p_id uuid, p_name text, p_appearance text, p_age integer,
  p_portrait_path text, p_voice_id text)
returns text language plpgsql security definer set search_path = public as $$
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
end $$;

create or replace function public.partner_update(p_user uuid, p_character uuid, p_name text, p_appearance text, p_voice_id text)
returns text language plpgsql security definer set search_path = public as $$
begin
  update public.characters
     set name = coalesce(p_name, name), appearance = coalesce(p_appearance, appearance),
         voice_id = coalesce(p_voice_id, voice_id), updated_at = now()
   where id = p_character and user_id = p_user;
  return case when found then 'ok' else 'not_found' end;
end $$;

revoke execute on function public.partner_create(uuid, uuid, text, text, integer, text, text) from public, anon, authenticated;
grant execute on function public.partner_create(uuid, uuid, text, text, integer, text, text) to service_role;
revoke execute on function public.partner_update(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.partner_update(uuid, uuid, text, text, text) to service_role;

commit;
