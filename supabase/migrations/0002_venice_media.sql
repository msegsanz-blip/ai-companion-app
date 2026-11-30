-- Persistencia real para la integración con Venice: imágenes/vídeos en Storage,
-- estado de vídeos en cola y memoria a largo plazo.
-- Requisitos en el panel de Supabase: Authentication → Sign In / Providers →
-- activar "Allow anonymous sign-ins".

alter table public.characters
  drop column if exists portrait_url,
  drop column if exists portrait_seed,
  add column portrait_path text not null default '';

alter table public.conversations
  add column if not exists memory jsonb not null default '[]'::jsonb;

alter table public.messages
  drop column if exists media_url,
  add column media_path text,
  add column status text not null default 'ready' check (status in ('ready', 'pending', 'failed')),
  add column job text;

-- Bucket privado para retratos, fotos y vídeos (máx. 50 MB por archivo)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', false, 52428800, array['image/webp', 'image/png', 'image/jpeg', 'video/mp4'])
on conflict (id) do nothing;

-- Cada usuario solo accede a su carpeta: media/<user_id>/...
create policy "media: read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "media: insert own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "media: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

-- Registro de bloqueos: permitir que el propio usuario inserte sus eventos
create policy "insert own moderation events" on public.moderation_events
  for insert to authenticated
  with check (user_id = auth.uid());
