-- 0024 · Identidad de la pareja (Mujer, Hombre, No binario).
--
-- La identidad la elige SIEMPRE el usuario al crear la pareja o al editarla; nunca se deduce del nombre, la descripción
-- ni el retrato. Con ella se muestran las cuatro voces que le corresponden.
--
-- Cambios (no destructivos; no tocan precios, planes, créditos ni datos existentes):
--   1. characters.identity: 'woman' | 'man' | 'nonbinary', o null = sin indicar (todas las parejas anteriores). Las
--      parejas existentes conservan su voz, retrato, conversación y demás datos; el usuario puede completar la
--      identidad desde «Editar pareja» y el chat funciona igual mientras tanto.
--   2. partner_create y partner_update con p_identity. Las firmas anteriores se mantienen y llaman a las nuevas con
--      identidad null, para que el código ya desplegado siga funcionando hasta publicar el nuevo.
-- Solo el servidor (service_role) puede ejecutar las funciones; el navegador sigue teniendo solo lectura.

alter table public.characters add column if not exists identity text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'characters_identity_check') then
    alter table public.characters add constraint characters_identity_check check (identity in ('woman', 'man', 'nonbinary'));
  end if;
end $$;

-- Crea la pareja con su identidad (misma lógica atómica que 0019). outcome: created | account_limit | plan_limit | invalid_identity
create or replace function public.partner_create(p_user uuid, p_id uuid, p_name text, p_appearance text, p_age integer,
  p_portrait_path text, p_voice_id text, p_identity text)
returns text language plpgsql security definer set search_path = public as $$
declare verdict text;
begin
  if p_identity is not null and p_identity not in ('woman', 'man', 'nonbinary') then return 'invalid_identity'; end if;
  perform public.billing_ensure_user(p_user);
  verdict := public.partner_can_create(p_user); -- toma el cerrojo del usuario hasta el final de la transacción
  if verdict <> 'allowed' then return verdict; end if;
  insert into public.characters (id, user_id, name, appearance, age, portrait_path, voice_id, identity, active, last_used_at)
  values (p_id, p_user, p_name, p_appearance, p_age, p_portrait_path, p_voice_id, p_identity, true, now());
  insert into public.conversations (user_id, character_id) values (p_user, p_id);
  -- Los retratos de la pareja nueva empiezan de cero.
  update public.trial_state set portrait_generations = 0 where user_id = p_user;
  return 'created';
end $$;

-- Firma anterior (código desplegado antes de 0024): crea la pareja sin identidad.
create or replace function public.partner_create(p_user uuid, p_id uuid, p_name text, p_appearance text, p_age integer,
  p_portrait_path text, p_voice_id text)
returns text language sql security definer set search_path = public as $$
  select public.partner_create(p_user, p_id, p_name, p_appearance, p_age, p_portrait_path, p_voice_id, null::text)
$$;

-- Datos editables (nombre, descripción, voz, identidad); null = sin cambios. outcome: ok | not_found | invalid_identity
create or replace function public.partner_update(p_user uuid, p_character uuid, p_name text, p_appearance text,
  p_voice_id text, p_identity text)
returns text language plpgsql security definer set search_path = public as $$
begin
  if p_identity is not null and p_identity not in ('woman', 'man', 'nonbinary') then return 'invalid_identity'; end if;
  update public.characters
     set name = coalesce(p_name, name), appearance = coalesce(p_appearance, appearance),
         voice_id = coalesce(p_voice_id, voice_id), identity = coalesce(p_identity, identity), updated_at = now()
   where id = p_character and user_id = p_user;
  return case when found then 'ok' else 'not_found' end;
end $$;

-- Firma anterior: no toca la identidad.
create or replace function public.partner_update(p_user uuid, p_character uuid, p_name text, p_appearance text, p_voice_id text)
returns text language sql security definer set search_path = public as $$
  select public.partner_update(p_user, p_character, p_name, p_appearance, p_voice_id, null::text)
$$;

do $$ declare f text; begin
  foreach f in array array[
    'partner_create(uuid, uuid, text, text, integer, text, text, text)',
    'partner_create(uuid, uuid, text, text, integer, text, text)',
    'partner_update(uuid, uuid, text, text, text, text)',
    'partner_update(uuid, uuid, text, text, text)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
