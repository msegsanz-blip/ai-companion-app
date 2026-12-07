-- Kascai: perfiles para los usuarios que ya existían en auth.users antes de aplicar las migraciones
-- (el disparador on_auth_user_created solo actúa en altas nuevas). Conserva a los usuarios existentes.
-- No destructiva: solo inserta perfiles que faltan; no modifica ni borra nada.
insert into public.profiles (id, email, auth_providers)
select u.id,
       u.email,
       coalesce(array(select jsonb_array_elements_text(coalesce(u.raw_app_meta_data -> 'providers', '[]'::jsonb))), '{}')
  from auth.users u
 where not exists (select 1 from public.profiles p where p.id = u.id);
