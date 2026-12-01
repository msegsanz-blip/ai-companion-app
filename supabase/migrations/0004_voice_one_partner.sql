-- Kascai: voz asignada a cada pareja y una única pareja por usuario.
alter table public.characters
  add column if not exists voice_id text;

-- Una sola pareja por usuario (la app sustituye la anterior al crear una nueva).
create unique index if not exists characters_one_per_user on public.characters (user_id);
