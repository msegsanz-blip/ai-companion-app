-- Kascai: fotos bloqueadas (prueba gratuita) con original protegido.
-- - Bucket privado `locked` SIN políticas para usuarios: ni siquiera el dueño puede listar o descargar el original
--   con su sesión. Solo el servidor (service_role) lo lee tras comprobar el derecho de acceso (media_items.locked).
-- - La vista previa difuminada (generada en el servidor) va al bucket `media` del usuario.
-- - Cada mensaje puede apuntar a su contenido protegido (media_item_id).
-- No destructiva.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('locked', 'locked', false, 52428800, array['image/webp', 'image/png', 'image/jpeg'])
on conflict (id) do nothing;

alter table public.media_items add column if not exists original_bucket text not null default 'locked'
  check (original_bucket in ('locked', 'media'));
alter table public.messages add column if not exists media_item_id uuid references public.media_items (id) on delete set null;
create index if not exists messages_media_item on public.messages (media_item_id);
