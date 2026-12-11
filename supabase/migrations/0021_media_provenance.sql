-- 0021 · Procedencia de las imágenes que pueden animarse en vídeo.
--
-- Regla: un vídeo solo puede partir de una imagen generada y validada por Kascai (el retrato de la pareja o una foto que
-- la pareja envió en el chat). Nunca de una foto subida por el usuario. El servidor registra cada imagen autorizada en el
-- momento de generarla, con el SHA-256 de sus bytes exactos; antes de un vídeo recalcula el hash del archivo que va a
-- enviar y debe coincidir. La validación (edad y seguridad) va ligada a ese hash: si el archivo cambia, deja de valer.
--
-- Solo el servidor (clave de servicio) lee y escribe esta tabla. Es aditiva: no modifica ni borra datos existentes.

create table if not exists public.media_provenance (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  character_id uuid not null references public.characters(id) on delete cascade,
  source text not null check (source in ('portrait', 'chat_photo')),
  bucket text not null check (bucket in ('media', 'locked')),
  path text not null check (path like user_id::text || '/%'),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  mime text not null check (mime in ('image/webp', 'image/png', 'image/jpeg')),
  -- verified: superó los controles al generarse (o la comprobación única de una imagen anterior a 0021).
  -- pending: imagen anterior a 0021, aún sin comprobar. rejected: no superó la comprobación (no se puede animar).
  validation text not null check (validation in ('verified', 'pending', 'rejected')),
  validated_at timestamptz,
  checking_until timestamptz, -- comprobación única en curso (evita comprobaciones duplicadas simultáneas)
  message_id uuid references public.messages(id) on delete cascade,
  media_item_id uuid references public.media_items(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (bucket, path),
  check (source <> 'portrait' or (message_id is null and media_item_id is null and bucket = 'media')),
  check (source <> 'chat_photo' or (message_id is not null) <> (media_item_id is not null))
);
create unique index if not exists media_provenance_one_portrait on public.media_provenance (character_id) where source = 'portrait';
create index if not exists media_provenance_message on public.media_provenance (message_id) where message_id is not null;
create index if not exists media_provenance_item on public.media_provenance (media_item_id) where media_item_id is not null;

alter table public.media_provenance enable row level security; -- sin políticas: el navegador no lee ni escribe
revoke all on public.media_provenance from public, anon, authenticated;
grant select, insert, update, delete on public.media_provenance to service_role;

-- Imágenes candidatas para un vídeo, en UNA consulta: el retrato de la pareja y las fotos indicadas (por mensaje o por
-- foto protegida), solo del usuario y de esa pareja. item_locked: la foto protegida sigue bloqueada (no puede usarse).
create or replace function public.media_provenance_for_video(p_user uuid, p_character uuid, p_messages uuid[], p_items uuid[])
returns table (id uuid, source text, bucket text, path text, sha256 text, mime text, validation text,
               message_id uuid, media_item_id uuid, item_locked boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.source, p.bucket, p.path, p.sha256, p.mime, p.validation, p.message_id, p.media_item_id, mi.locked
    from public.media_provenance p
    left join public.media_items mi on mi.id = p.media_item_id and mi.user_id = p_user
   where p.user_id = p_user and p.character_id = p_character
     and (p.source = 'portrait'
          or p.message_id = any(coalesce(p_messages, '{}'::uuid[]))
          or p.media_item_id = any(coalesce(p_items, '{}'::uuid[])));
$$;

-- Comprobación única de una imagen anterior a 0021. outcome:
--   verified | rejected (ya decidida) · claimed (esta petición la comprueba) · busy (otra la está comprobando) · not_found
create or replace function public.media_provenance_claim(p_user uuid, p_id uuid, p_sha256 text)
returns text language plpgsql security definer set search_path = public as $$
declare r public.media_provenance;
begin
  select * into r from public.media_provenance where id = p_id and user_id = p_user and sha256 = p_sha256 for update;
  if not found then return 'not_found'; end if;
  if r.validation <> 'pending' then return r.validation; end if;
  if r.checking_until is not null and r.checking_until > now() then return 'busy'; end if;
  update public.media_provenance set checking_until = now() + interval '2 minutes' where id = p_id;
  return 'claimed';
end $$;

-- Resultado de la comprobación única, ligado al hash comprobado. p_outcome: verified | rejected | release (fallo técnico:
-- sigue pendiente). Devuelve el estado final.
create or replace function public.media_provenance_settle(p_user uuid, p_id uuid, p_sha256 text, p_outcome text)
returns text language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if p_outcome not in ('verified', 'rejected', 'release') then raise exception 'invalid outcome %', p_outcome; end if;
  update public.media_provenance
     set validation = case when p_outcome = 'release' then validation else p_outcome end,
         validated_at = case when p_outcome = 'release' then validated_at else now() end,
         checking_until = null
   where id = p_id and user_id = p_user and sha256 = p_sha256 and validation = 'pending'
  returning validation into v;
  if v is null then
    select validation into v from public.media_provenance where id = p_id and user_id = p_user and sha256 = p_sha256;
  end if;
  return coalesce(v, 'not_found');
end $$;

do $$
declare f text;
begin
  foreach f in array array['media_provenance_for_video(uuid, uuid, uuid[], uuid[])', 'media_provenance_claim(uuid, uuid, text)',
                           'media_provenance_settle(uuid, uuid, text, text)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- El borrado de cuenta comprueba también esta tabla (se borra en cascada con el usuario y sus parejas).
create or replace function public.account_residue(p_user uuid)
returns table (source text, n bigint) language plpgsql stable security definer set search_path = public as $$
begin
  return query
    select 'auth.users', count(*) from auth.users where id = p_user union all
    select 'profiles', count(*) from public.profiles where id = p_user union all
    select 'characters', count(*) from public.characters where user_id = p_user union all
    select 'conversations', count(*) from public.conversations where user_id = p_user union all
    select 'messages', count(*) from public.messages m join public.conversations c on c.id = m.conversation_id where c.user_id = p_user union all
    select 'memories', count(*) from public.memories m join public.conversations c on c.id = m.conversation_id where c.user_id = p_user union all
    select 'legal_acceptances', count(*) from public.legal_acceptances where user_id = p_user union all
    select 'wallets', count(*) from public.wallets where user_id = p_user union all
    select 'wallet_ledger', count(*) from public.wallet_ledger where user_id = p_user union all
    select 'generation_holds', count(*) from public.generation_holds where user_id = p_user union all
    select 'media_items', count(*) from public.media_items where user_id = p_user union all
    select 'media_provenance', count(*) from public.media_provenance where user_id = p_user union all
    select 'subscriptions', count(*) from public.subscriptions where user_id = p_user union all
    select 'trial_state', count(*) from public.trial_state where user_id = p_user union all
    select 'usage_counters', count(*) from public.usage_counters where user_id = p_user union all
    select 'payment_customers', count(*) from public.payment_customers where user_id = p_user union all
    select 'admins', count(*) from public.admins where user_id = p_user union all
    select 'payments', count(*) from public.payments where user_id = p_user union all
    select 'payment_events', count(*) from public.payment_events where user_id = p_user union all
    select 'moderation_events', count(*) from public.moderation_events where user_id = p_user union all
    select 'storage.objects', count(*) from storage.objects
      where bucket_id in ('media', 'locked') and name like p_user::text || '/%';
end $$;
revoke execute on function public.account_residue(uuid) from public, anon, authenticated;
grant execute on function public.account_residue(uuid) to service_role;
