-- Kascai: preparación de notas de voz (mensajes de tipo audio). Sin efecto hasta
-- que se configure un proveedor de audio (VOICE_PROVIDER).
alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages
  add constraint messages_kind_check check (kind in ('text', 'image', 'video', 'audio'));
