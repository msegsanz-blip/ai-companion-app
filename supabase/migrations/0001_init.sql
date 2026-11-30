-- Esquema inicial: usuarios (perfiles), personajes, conversaciones, mensajes y memoria.
-- Ejecutar en Supabase: SQL Editor → pegar y ejecutar, o `supabase db push`.

create extension if not exists "pgcrypto";

-- Perfil 1:1 con auth.users
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  birthdate date,
  age_verified_at timestamptz,
  age_verification_method text check (age_verification_method in ('self_declaration', 'provider')),
  accepted_terms_at timestamptz,
  is_banned boolean not null default false,
  created_at timestamptz not null default now(),
  constraint adult_only check (birthdate is null or birthdate <= (current_date - interval '18 years'))
);

create table public.characters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  appearance text not null check (char_length(appearance) between 10 and 600),
  portrait_url text,
  portrait_seed bigint,
  created_at timestamptz not null default now()
);
create index on public.characters (user_id);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  character_id uuid not null references public.characters (id) on delete cascade,
  summary text,                       -- resumen acumulado para memoria a largo plazo
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.conversations (user_id, character_id);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  kind text not null default 'text' check (kind in ('text', 'image', 'video')),
  content text not null,
  media_url text,
  created_at timestamptz not null default now()
);
create index on public.messages (conversation_id, created_at);

create table public.memories (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  fact text not null,
  created_at timestamptz not null default now(),
  unique (conversation_id, fact)
);

-- Registro de solicitudes bloqueadas por moderación (auditoría y detección de abuso)
create table public.moderation_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete set null,
  category text not null check (category in ('minors', 'non_consent', 'real_person', 'illegal')),
  source text not null check (source in ('appearance', 'chat', 'image', 'video', 'model_output')),
  excerpt text,
  created_at timestamptz not null default now()
);

-- Row Level Security: cada usuario solo ve sus datos
alter table public.profiles enable row level security;
alter table public.characters enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.memories enable row level security;
alter table public.moderation_events enable row level security;

create policy "own profile" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

create policy "own characters" on public.characters
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own conversations" on public.conversations
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own messages" on public.messages
  for all using (exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid()))
  with check (exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid()));

create policy "own memories" on public.memories
  for all using (exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid()))
  with check (exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid()));

-- moderation_events: solo escritura desde el servidor (service role); sin políticas para clientes.

-- Crear perfil automáticamente al registrarse
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
