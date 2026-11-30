-- Escena realmente generada de cada foto/vídeo (para peticiones encadenadas como
-- «ahora de perfil») y metadatos de los avisos de fallo (fase y referencia).
alter table public.messages
  add column if not exists scene text,
  add column if not exists notice jsonb;
