-- Kascai: edad elegida al crear la pareja (18-80), atributo independiente del personaje.
alter table public.characters
  add column if not exists age smallint check (age between 18 and 80);
