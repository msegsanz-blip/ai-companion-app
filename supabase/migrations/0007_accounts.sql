-- Kascai: cuentas reales (Supabase Auth), consentimientos y endurecimiento de permisos.
-- No destructiva: añade columnas, tablas, índices y políticas; no borra datos.

-- 1. Perfil: correo y proveedores vinculados (sincronizados desde auth.users) y versión de textos aceptados.
alter table public.profiles
  add column if not exists email text,
  add column if not exists auth_providers text[] not null default '{}',
  add column if not exists terms_version text,
  add column if not exists privacy_version text;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, auth_providers)
  values (
    new.id,
    new.email,
    coalesce(array(select jsonb_array_elements_text(coalesce(new.raw_app_meta_data -> 'providers', '[]'::jsonb))), '{}')
  )
  on conflict (id) do update set email = excluded.email, auth_providers = excluded.auth_providers;
  return new;
end $$;

-- Al vincular Google/Apple/correo a la misma cuenta, Supabase actualiza raw_app_meta_data.providers.
drop trigger if exists on_auth_user_updated on auth.users;
create trigger on_auth_user_updated
  after update of email, raw_app_meta_data on auth.users
  for each row execute function public.handle_new_user();

-- 2. El usuario puede LEER su perfil, pero no modificar campos sensibles (baneo, edad, proveedores)
--    desde el navegador. Los cambios pasan por funciones controladas o por el servidor.
drop policy if exists "own profile" on public.profiles;
create policy "read own profile" on public.profiles for select to authenticated using (auth.uid() = id);

-- Verificación de edad ligada a la cuenta (la registra el propio usuario autenticado; método controlado).
create or replace function public.record_age_verification(p_method text default 'self_declaration')
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if p_method not in ('self_declaration') then raise exception 'invalid_method'; end if;
  update public.profiles
     set age_verified_at = coalesce(age_verified_at, now()),
         age_verification_method = coalesce(age_verification_method, p_method)
   where id = auth.uid();
end $$;
revoke execute on function public.record_age_verification(text) from public, anon;
grant execute on function public.record_age_verification(text) to authenticated;

-- 3. Aceptación de textos legales con versión (sin IP ni datos innecesarios).
create table if not exists public.legal_acceptances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  document text not null check (document in ('terms', 'privacy', 'cookies', 'adult_policy', 'contract', 'credits')),
  version text not null check (char_length(version) between 1 and 40),
  accepted_at timestamptz not null default now(),
  unique (user_id, document, version)
);
alter table public.legal_acceptances enable row level security;
drop policy if exists "read own acceptances" on public.legal_acceptances;
create policy "read own acceptances" on public.legal_acceptances for select to authenticated using (user_id = auth.uid());
drop policy if exists "insert own acceptances" on public.legal_acceptances;
create policy "insert own acceptances" on public.legal_acceptances for insert to authenticated with check (user_id = auth.uid());

-- 4. Una conversación por pareja (evita duplicados por reintentos o condiciones de carrera).
create unique index if not exists conversations_one_per_character on public.conversations (character_id);

-- 5. Notas de voz en el bucket privado (antes solo admitía imágenes y vídeo).
update storage.buckets
   set allowed_mime_types = array['image/webp', 'image/png', 'image/jpeg', 'video/mp4',
                                  'audio/webm', 'audio/mp4', 'audio/mpeg', 'audio/ogg', 'audio/wav']
 where id = 'media';
