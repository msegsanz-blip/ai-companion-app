-- Kascai: configuración completa de la base de datos (24 migraciones: 0001-0024).
-- GENERADO por scripts/build-supabase-setup.mjs a partir de supabase/migrations/. No editar a mano.
-- Una sola transacción: si algo falla, no se aplica nada. No borra datos.
begin;
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);
do $guard$ begin
  if exists (select 1 from supabase_migrations.schema_migrations where version in ('0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008', '0009', '0010', '0011', '0012', '0013', '0014', '0015', '0016', '0017', '0018', '0019', '0020', '0021', '0022', '0023', '0024')) then
    raise exception 'Kascai: estas migraciones ya están aplicadas en este proyecto; no se vuelven a ejecutar.';
  end if;
end $guard$;

-- ===================================================================== 0001_init.sql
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
insert into supabase_migrations.schema_migrations (version, name) values ('0001', 'init');

-- ===================================================================== 0002_venice_media.sql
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
insert into supabase_migrations.schema_migrations (version, name) values ('0002', 'venice_media');

-- ===================================================================== 0003_media_scene_notice.sql
-- Escena realmente generada de cada foto/vídeo (para peticiones encadenadas como
-- «ahora de perfil») y metadatos de los avisos de fallo (fase y referencia).
alter table public.messages
  add column if not exists scene text,
  add column if not exists notice jsonb;
insert into supabase_migrations.schema_migrations (version, name) values ('0003', 'media_scene_notice');

-- ===================================================================== 0004_voice_one_partner.sql
-- Kascai: voz asignada a cada pareja y una única pareja por usuario.
alter table public.characters
  add column if not exists voice_id text;

-- Una sola pareja por usuario (la app sustituye la anterior al crear una nueva).
create unique index if not exists characters_one_per_user on public.characters (user_id);
insert into supabase_migrations.schema_migrations (version, name) values ('0004', 'voice_one_partner');

-- ===================================================================== 0005_character_age.sql
-- Kascai: edad elegida al crear la pareja (18-80), atributo independiente del personaje.
alter table public.characters
  add column if not exists age smallint check (age between 18 and 80);
insert into supabase_migrations.schema_migrations (version, name) values ('0005', 'character_age');

-- ===================================================================== 0006_audio_messages.sql
-- Kascai: preparación de notas de voz (mensajes de tipo audio). Sin efecto hasta
-- que se configure un proveedor de audio (VOICE_PROVIDER).
alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages
  add constraint messages_kind_check check (kind in ('text', 'image', 'video', 'audio'));
insert into supabase_migrations.schema_migrations (version, name) values ('0006', 'audio_messages');

-- ===================================================================== 0007_accounts.sql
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
insert into supabase_migrations.schema_migrations (version, name) values ('0007', 'accounts');

-- ===================================================================== 0008_billing.sql
-- Kascai: prueba gratuita, planes Basic/Premium, Kascai Credits, monedero auditable y desbloqueo de contenido.
--
-- Principios:
-- - Toda la configuración comercial (precios, packs, tarifas, límites) está en tablas, no en el código.
--   Los valores iniciales son la PROPUESTA del documento de lanzamiento, pendiente de aprobación
--   (planes y packs se crean inactivos hasta que haya pasarela de pago).
-- - El saldo y las prestaciones solo cambian mediante funciones atómicas e idempotentes que únicamente
--   puede ejecutar el servidor (service_role). El navegador solo puede LEER sus propios datos (RLS).
-- - Reserva al empezar a generar, confirma al entregar, libera si falla: nunca se cobra lo no entregado.
-- No destructiva.

/* ------------------------------------------------------------------ Configuración */

create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  description text,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.app_settings (key, value, description) values
  ('trial.visible_photos', '1', 'Fotos del chat gratuitas y visibles por cuenta (prueba gratuita).'),
  ('trial.blurred_photos', '3', 'Fotos adicionales generadas y mostradas difuminadas por cuenta, en total.'),
  ('trial.chat_messages', '50', 'Mensajes de chat de la prueba gratuita por cuenta (aprobado provisionalmente 2026-12-03).'),
  ('portrait.max_generations', '5', 'Retratos que se pueden generar al crear la pareja, por cuenta (aprobado provisionalmente 2026-12-03).'),
  ('audio.long_threshold_chars', '600', 'Caracteres a partir de los cuales una nota de voz es «larga» (tarifa audio_long).')
on conflict (key) do nothing;

create table if not exists public.plans (
  id text primary key check (id in ('basic', 'premium')),
  name text not null,
  price_cents integer not null check (price_cents > 0),
  currency text not null default 'EUR',
  monthly_photos integer not null default 0 check (monthly_photos >= 0),
  monthly_audio integer not null default 0 check (monthly_audio >= 0),
  monthly_videos integer not null default 0 check (monthly_videos >= 0),
  chat_daily_fair_use integer check (chat_daily_fair_use is null or chat_daily_fair_use > 0),
  active boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.plans (id, name, price_cents, monthly_photos, monthly_audio, monthly_videos) values
  ('basic', 'Basic', 999, 30, 0, 0),
  ('premium', 'Premium', 1999, 60, 30, 5)
on conflict (id) do nothing;

create table if not exists public.credit_packs (
  id text primary key,
  price_cents integer not null check (price_cents >= 1000),
  currency text not null default 'EUR',
  credits integer not null check (credits > 0),
  active boolean not null default false,
  sort integer not null default 0
);
insert into public.credit_packs (id, price_cents, credits, sort) values
  ('pack_10', 1000, 50, 1), ('pack_20', 2000, 110, 2), ('pack_50', 5000, 300, 3)
on conflict (id) do nothing;

-- Tarifas en créditos. Los vídeos de 10 y 15 s quedan inactivos hasta confirmar que el proveedor los ofrece.
create table if not exists public.content_prices (
  kind text primary key check (kind in ('photo', 'audio', 'audio_long', 'video_5s', 'video_10s', 'video_15s')),
  credits integer not null check (credits > 0),
  active boolean not null default true
);
insert into public.content_prices (kind, credits, active) values
  ('photo', 1, true), ('audio', 1, true), ('audio_long', 2, true), ('video_5s', 5, true), ('video_10s', 10, false), ('video_15s', 15, false)
on conflict (kind) do nothing;

/* ------------------------------------------------------------- Estado por usuario */

create table if not exists public.wallets (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  balance integer not null default 0 check (balance >= 0),
  reserved integer not null default 0 check (reserved >= 0),
  updated_at timestamptz not null default now(),
  constraint reserved_within_balance check (reserved <= balance)
);

create table if not exists public.subscriptions (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  plan_id text not null references public.plans (id),
  status text not null check (status in ('active', 'past_due', 'canceled', 'expired')),
  current_period_start timestamptz not null,
  current_period_end timestamptz not null,
  cancel_at_period_end boolean not null default false,
  provider text,
  provider_ref text unique,
  updated_at timestamptz not null default now()
);

-- Prueba gratuita por CUENTA (no por pareja ni dispositivo): no se reinicia al crear otra pareja.
create table if not exists public.trial_state (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  visible_photos_used integer not null default 0 check (visible_photos_used >= 0),
  blurred_photos_used integer not null default 0 check (blurred_photos_used >= 0),
  chat_messages_used integer not null default 0 check (chat_messages_used >= 0)
);

-- Prestaciones mensuales consumidas por periodo (no se acumulan entre periodos).
create table if not exists public.usage_counters (
  user_id uuid not null references public.profiles (id) on delete cascade,
  period_start timestamptz not null,
  kind text not null check (kind in ('photo', 'audio', 'video')),
  used integer not null default 0 check (used >= 0),
  primary key (user_id, period_start, kind)
);

-- Contenido multimedia con control de acceso: el original solo se entrega si no está bloqueado.
create table if not exists public.media_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  message_id uuid,
  kind text not null check (kind in ('photo', 'video', 'audio')),
  original_path text not null,
  preview_path text,
  locked boolean not null default false,
  unlock_source text check (unlock_source in ('trial', 'plan', 'credits', 'included')),
  unlocked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists media_items_user on public.media_items (user_id, created_at);

-- Reservas de generación: una por petición (idempotente por clave).
create table if not exists public.generation_holds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('photo', 'audio', 'audio_long', 'video_5s', 'video_10s', 'video_15s')),
  source text not null check (source in ('trial_visible', 'trial_blurred', 'plan', 'credits')),
  credits integer not null default 0 check (credits >= 0),
  period_start timestamptz,
  status text not null default 'reserved' check (status in ('reserved', 'captured', 'released')),
  idempotency_key text not null,
  media_id uuid references public.media_items (id),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  unique (user_id, idempotency_key)
);

-- Pagos recibidos (idempotentes por referencia del proveedor).
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  provider text not null,
  provider_ref text not null unique,
  kind text not null check (kind in ('credit_pack', 'subscription')),
  pack_id text references public.credit_packs (id),
  amount_cents integer not null,
  currency text not null,
  credits integer not null default 0,
  status text not null check (status in ('succeeded', 'refunded', 'disputed')),
  created_at timestamptz not null default now()
);

-- Libro de movimientos: cada cambio de saldo o reserva queda registrado con su referencia.
create table if not exists public.wallet_ledger (
  id bigserial primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  entry_type text not null check (entry_type in ('purchase', 'reserve', 'capture', 'release', 'refund', 'adjustment', 'unlock')),
  balance_delta integer not null default 0,
  reserved_delta integer not null default 0,
  balance_after integer not null,
  reserved_after integer not null,
  hold_id uuid references public.generation_holds (id),
  media_id uuid references public.media_items (id),
  payment_id uuid references public.payments (id),
  description text not null,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists wallet_ledger_user on public.wallet_ledger (user_id, created_at);

/* -------------------------------------------------------------- Administración */

create table if not exists public.admins (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  role text not null default 'admin' check (role in ('admin', 'support')),
  created_at timestamptz not null default now()
);
create table if not exists public.admin_audit (
  id bigserial primary key,
  admin_id uuid not null,
  action text not null,
  target_user uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

/* ------------------------------------------------------------------- Seguridad */

do $$ declare t text; begin
  foreach t in array array['app_settings','plans','credit_packs','content_prices','wallets','subscriptions','trial_state',
                           'usage_counters','media_items','generation_holds','payments','wallet_ledger','admins','admin_audit'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Catálogo comercial público (landing incluida). Sin políticas de escritura: solo el servidor escribe.
drop policy if exists "public read settings" on public.app_settings;
create policy "public read settings" on public.app_settings for select to anon, authenticated using (true);
drop policy if exists "public read plans" on public.plans;
create policy "public read plans" on public.plans for select to anon, authenticated using (true);
drop policy if exists "public read packs" on public.credit_packs;
create policy "public read packs" on public.credit_packs for select to anon, authenticated using (true);
drop policy if exists "public read prices" on public.content_prices;
create policy "public read prices" on public.content_prices for select to anon, authenticated using (true);

-- Datos propios: solo lectura. admins y admin_audit: sin acceso desde el navegador.
do $$ declare t text; begin
  foreach t in array array['wallets','subscriptions','trial_state','usage_counters','media_items','generation_holds','payments','wallet_ledger'] loop
    execute format('drop policy if exists "read own" on public.%I', t);
    execute format('create policy "read own" on public.%I for select to authenticated using (user_id = auth.uid())', t);
  end loop;
end $$;

/* --------------------------------------------------------------- Funciones de negocio */

create or replace function public.billing_setting_int(p_key text) returns integer
language sql stable security definer set search_path = public as $$
  select nullif(value::text, 'null')::integer from public.app_settings where key = p_key
$$;

-- Plan activo y periodo actual (sin suscripción: mes natural, para no acumular prestaciones).
create or replace function public.billing_current_plan(p_user uuid)
returns table (plan_id text, period_start timestamptz, monthly_photos integer, monthly_audio integer, monthly_videos integer)
language sql stable security definer set search_path = public as $$
  select p.id, s.current_period_start, p.monthly_photos, p.monthly_audio, p.monthly_videos
    from public.subscriptions s join public.plans p on p.id = s.plan_id
   where s.user_id = p_user and s.status in ('active', 'past_due') and now() < s.current_period_end
$$;

create or replace function public.billing_ensure_user(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'unknown_user'; end if;
  insert into public.wallets (user_id) values (p_user) on conflict do nothing;
  insert into public.trial_state (user_id) values (p_user) on conflict do nothing;
end $$;

create or replace function public.billing_log(p_user uuid, p_type text, p_bal integer, p_res integer, p_desc text,
  p_hold uuid default null, p_media uuid default null, p_payment uuid default null, p_by uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare w public.wallets;
begin
  update public.wallets set balance = balance + p_bal, reserved = reserved + p_res, updated_at = now()
   where user_id = p_user returning * into w;
  insert into public.wallet_ledger (user_id, entry_type, balance_delta, reserved_delta, balance_after, reserved_after,
                                    hold_id, media_id, payment_id, description, created_by)
  values (p_user, p_type, p_bal, p_res, w.balance, w.reserved, p_hold, p_media, p_payment, p_desc, p_by);
end $$;

/*
 * Reserva antes de generar. Orden: prueba gratuita (solo fotos, sin plan) → prestación del plan →
 * créditos (solo con confirmación explícita del coste) → nada.
 * outcome: reserved | existing | confirmation_required | insufficient_credits | limit_reached | unavailable
 */
create or replace function public.billing_reserve(p_user uuid, p_kind text, p_idempotency_key text, p_confirm_credits boolean default false)
returns table (outcome text, hold_id uuid, source text, credits integer, locked boolean)
language plpgsql security definer set search_path = public as $$
declare
  h public.generation_holds;
  w public.wallets;
  t public.trial_state;
  pl record;
  price integer;
  allowance integer;
  v_used integer;
  counter_kind text := case when p_kind like 'video%' then 'video' when p_kind like 'audio%' then 'audio' else p_kind end;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) < 8 then raise exception 'invalid_idempotency_key'; end if;
  perform public.billing_ensure_user(p_user);
  -- Bloqueo por usuario: serializa reservas simultáneas del mismo usuario.
  select * into w from public.wallets where user_id = p_user for update;

  select * into h from public.generation_holds where user_id = p_user and idempotency_key = p_idempotency_key;
  if found then
    return query select 'existing'::text, h.id, h.source, h.credits, h.source = 'trial_blurred';
    return;
  end if;

  select cp.credits into price from public.content_prices cp where cp.kind = p_kind and cp.active;
  if price is null then return query select 'unavailable'::text, null::uuid, null::text, 0, false; return; end if;

  select * into pl from public.billing_current_plan(p_user);

  -- 1. Prueba gratuita (solo fotos y solo sin plan activo).
  if p_kind = 'photo' and pl.plan_id is null then
    select * into t from public.trial_state where user_id = p_user for update;
    if t.visible_photos_used < coalesce(public.billing_setting_int('trial.visible_photos'), 0) then
      update public.trial_state set visible_photos_used = visible_photos_used + 1 where user_id = p_user;
      insert into public.generation_holds (user_id, kind, source, idempotency_key) values (p_user, p_kind, 'trial_visible', p_idempotency_key) returning * into h;
      return query select 'reserved'::text, h.id, h.source, 0, false;
      return;
    end if;
  end if;

  -- 2. Prestación mensual del plan.
  if pl.plan_id is not null then
    allowance := case counter_kind when 'photo' then pl.monthly_photos when 'audio' then pl.monthly_audio else pl.monthly_videos end;
    -- Un vídeo de 10/15 s consume tantas unidades de vídeo como bloques de 5 s.
    insert into public.usage_counters (user_id, period_start, kind) values (p_user, pl.period_start, counter_kind) on conflict do nothing;
    select uc.used into v_used from public.usage_counters uc where uc.user_id = p_user and uc.period_start = pl.period_start and uc.kind = counter_kind for update;
    if v_used + (case when p_kind like 'video%' then price / 5 else 1 end) <= allowance then
      update public.usage_counters set used = used + (case when p_kind like 'video%' then price / 5 else 1 end)
       where user_id = p_user and period_start = pl.period_start and kind = counter_kind;
      insert into public.generation_holds (user_id, kind, source, period_start, idempotency_key)
      values (p_user, p_kind, 'plan', pl.period_start, p_idempotency_key) returning * into h;
      return query select 'reserved'::text, h.id, h.source, 0, false;
      return;
    end if;
  end if;

  -- 3. Créditos comprados (requiere confirmación explícita del coste).
  if w.balance - w.reserved >= price then
    if not p_confirm_credits then
      return query select 'confirmation_required'::text, null::uuid, 'credits'::text, price, false;
      return;
    end if;
    insert into public.generation_holds (user_id, kind, source, credits, idempotency_key)
    values (p_user, p_kind, 'credits', price, p_idempotency_key) returning * into h;
    perform public.billing_log(p_user, 'reserve', 0, price, 'Reserva: ' || p_kind, h.id);
    return query select 'reserved'::text, h.id, h.source, price, false;
    return;
  end if;

  -- 4. Foto de prueba difuminada (sin plan y sin créditos suficientes), dentro del límite por cuenta.
  if p_kind = 'photo' and pl.plan_id is null then
    if t.blurred_photos_used < coalesce(public.billing_setting_int('trial.blurred_photos'), 0) then
      update public.trial_state set blurred_photos_used = blurred_photos_used + 1 where user_id = p_user;
      insert into public.generation_holds (user_id, kind, source, idempotency_key) values (p_user, p_kind, 'trial_blurred', p_idempotency_key) returning * into h;
      return query select 'reserved'::text, h.id, h.source, 0, true;
      return;
    end if;
    return query select 'limit_reached'::text, null::uuid, null::text, price, false;
    return;
  end if;

  return query select 'insufficient_credits'::text, null::uuid, null::text, price, false;
end $$;

-- Confirmar al entregar el contenido. Idempotente.
create or replace function public.billing_capture(p_user uuid, p_hold uuid, p_media uuid default null)
returns text language plpgsql security definer set search_path = public as $$
declare h public.generation_holds;
begin
  perform 1 from public.wallets where user_id = p_user for update;
  select * into h from public.generation_holds where id = p_hold and user_id = p_user for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.status <> 'reserved' then return h.status; end if;
  update public.generation_holds set status = 'captured', settled_at = now(), media_id = coalesce(p_media, media_id) where id = h.id;
  if h.credits > 0 then
    perform public.billing_log(p_user, 'capture', -h.credits, -h.credits, 'Consumo: ' || h.kind, h.id, p_media);
  end if;
  return 'captured';
end $$;

-- Liberar si la generación falla: devuelve créditos, prestación o uso de prueba. Idempotente.
create or replace function public.billing_release(p_user uuid, p_hold uuid)
returns text language plpgsql security definer set search_path = public as $$
declare h public.generation_holds;
begin
  perform 1 from public.wallets where user_id = p_user for update;
  select * into h from public.generation_holds where id = p_hold and user_id = p_user for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.status <> 'reserved' then return h.status; end if;
  update public.generation_holds set status = 'released', settled_at = now() where id = h.id;
  if h.source = 'credits' then
    perform public.billing_log(p_user, 'release', 0, -h.credits, 'Generación fallida: reserva liberada', h.id);
  elsif h.source = 'plan' then
    update public.usage_counters
       set used = greatest(0, used - (case when h.kind like 'video%' then (select credits from public.content_prices where kind = h.kind) / 5 else 1 end))
     where user_id = p_user and period_start = h.period_start and kind = (case when h.kind like 'video%' then 'video' when h.kind like 'audio%' then 'audio' else h.kind end);
  elsif h.source = 'trial_visible' then
    update public.trial_state set visible_photos_used = greatest(0, visible_photos_used - 1) where user_id = p_user;
  elsif h.source = 'trial_blurred' then
    update public.trial_state set blurred_photos_used = greatest(0, blurred_photos_used - 1) where user_id = p_user;
  end if;
  return 'released';
end $$;

/*
 * Desbloquear una foto difuminada: prestación del plan → créditos (con confirmación) → nada.
 * La imagen desbloqueada es exactamente la original guardada: no se vuelve a generar. Idempotente.
 * outcome: unlocked | already_unlocked | confirmation_required | insufficient_credits | not_found
 */
create or replace function public.billing_unlock(p_user uuid, p_media uuid, p_confirm_credits boolean default false)
returns table (outcome text, credits integer)
language plpgsql security definer set search_path = public as $$
declare m public.media_items; w public.wallets; pl record; price integer; v_used integer;
begin
  perform public.billing_ensure_user(p_user);
  select * into w from public.wallets where user_id = p_user for update;
  select * into m from public.media_items where id = p_media and user_id = p_user for update;
  if not found then return query select 'not_found'::text, 0; return; end if;
  if not m.locked then return query select 'already_unlocked'::text, 0; return; end if;
  select cp.credits into price from public.content_prices cp where cp.kind = m.kind;

  select * into pl from public.billing_current_plan(p_user);
  if pl.plan_id is not null and m.kind = 'photo' then
    insert into public.usage_counters (user_id, period_start, kind) values (p_user, pl.period_start, 'photo') on conflict do nothing;
    select uc.used into v_used from public.usage_counters uc where uc.user_id = p_user and uc.period_start = pl.period_start and uc.kind = 'photo' for update;
    if v_used < pl.monthly_photos then
      update public.usage_counters set used = used + 1 where user_id = p_user and period_start = pl.period_start and kind = 'photo';
      update public.media_items set locked = false, unlock_source = 'plan', unlocked_at = now() where id = m.id;
      return query select 'unlocked'::text, 0; return;
    end if;
  end if;

  if w.balance - w.reserved < price then return query select 'insufficient_credits'::text, price; return; end if;
  if not p_confirm_credits then return query select 'confirmation_required'::text, price; return; end if;
  update public.media_items set locked = false, unlock_source = 'credits', unlocked_at = now() where id = m.id;
  perform public.billing_log(p_user, 'unlock', -price, 0, 'Desbloqueo de ' || m.kind, null, m.id);
  return query select 'unlocked'::text, price;
end $$;

-- Compra de créditos confirmada por el webhook del proveedor. Idempotente por referencia del proveedor.
create or replace function public.billing_grant_purchase(p_user uuid, p_provider text, p_ref text, p_pack text, p_amount_cents integer, p_currency text)
returns text language plpgsql security definer set search_path = public as $$
declare pk public.credit_packs; pay public.payments;
begin
  perform public.billing_ensure_user(p_user);
  perform 1 from public.wallets where user_id = p_user for update;
  select * into pk from public.credit_packs where id = p_pack;
  if not found then raise exception 'unknown_pack'; end if;
  if p_amount_cents <> pk.price_cents or upper(p_currency) <> pk.currency then raise exception 'amount_mismatch'; end if;
  insert into public.payments (user_id, provider, provider_ref, kind, pack_id, amount_cents, currency, credits, status)
  values (p_user, p_provider, p_ref, 'credit_pack', p_pack, p_amount_cents, upper(p_currency), pk.credits, 'succeeded')
  on conflict (provider_ref) do nothing returning * into pay;
  if pay.id is null then return 'duplicate'; end if;
  perform public.billing_log(p_user, 'purchase', pk.credits, 0, 'Compra de ' || pk.credits || ' créditos', null, null, pay.id);
  return 'granted';
end $$;

-- Ajuste manual auditado (solo administradores).
create or replace function public.billing_admin_adjust(p_admin uuid, p_user uuid, p_delta integer, p_reason text)
returns text language plpgsql security definer set search_path = public as $$
declare w public.wallets;
begin
  if not exists (select 1 from public.admins where user_id = p_admin and role = 'admin') then raise exception 'not_admin'; end if;
  if p_reason is null or char_length(trim(p_reason)) < 5 then raise exception 'reason_required'; end if;
  perform public.billing_ensure_user(p_user);
  select * into w from public.wallets where user_id = p_user for update;
  if w.balance + p_delta < w.reserved then raise exception 'would_go_negative'; end if;
  perform public.billing_log(p_user, 'adjustment', p_delta, 0, 'Ajuste: ' || p_reason, null, null, null, p_admin);
  insert into public.admin_audit (admin_id, action, target_user, details) values (p_admin, 'wallet_adjust', p_user, jsonb_build_object('delta', p_delta, 'reason', p_reason));
  return 'adjusted';
end $$;

-- Solo el servidor (service_role) ejecuta las funciones de negocio. Supabase concede EXECUTE a anon y
-- authenticated por defecto: se retira explícitamente.
do $$ declare f text; begin
  foreach f in array array[
    'billing_setting_int(text)', 'billing_current_plan(uuid)', 'billing_ensure_user(uuid)',
    'billing_log(uuid,text,integer,integer,text,uuid,uuid,uuid,uuid)', 'billing_reserve(uuid,text,text,boolean)',
    'billing_capture(uuid,uuid,uuid)', 'billing_release(uuid,uuid)', 'billing_unlock(uuid,uuid,boolean)',
    'billing_grant_purchase(uuid,text,text,text,integer,text)', 'billing_admin_adjust(uuid,uuid,integer,text)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
insert into supabase_migrations.schema_migrations (version, name) values ('0008', 'billing');

-- ===================================================================== 0009_server_writes.sql
-- Kascai: el navegador solo LEE sus parejas, conversaciones, mensajes y memoria. Todas las escrituras las hace el
-- servidor (service_role) después de verificar la sesión, la moderación y la firma del retrato.
-- Antes, las políticas "for all" permitían escribir directamente con la clave pública y saltarse esos controles.
-- No destructiva: solo cambia políticas.
drop policy if exists "own characters" on public.characters;
drop policy if exists "read own characters" on public.characters;
create policy "read own characters" on public.characters for select to authenticated using (auth.uid() = user_id);

drop policy if exists "own conversations" on public.conversations;
drop policy if exists "read own conversations" on public.conversations;
create policy "read own conversations" on public.conversations for select to authenticated using (auth.uid() = user_id);

drop policy if exists "own messages" on public.messages;
drop policy if exists "read own messages" on public.messages;
create policy "read own messages" on public.messages for select to authenticated
  using (exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid()));

drop policy if exists "own memories" on public.memories;
drop policy if exists "read own memories" on public.memories;
create policy "read own memories" on public.memories for select to authenticated
  using (exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid()));
insert into supabase_migrations.schema_migrations (version, name) values ('0009', 'server_writes');

-- ===================================================================== 0010_usage_limits.sql
-- Kascai: límites por cuenta aprobados provisionalmente (2026-12-03).
-- - Retratos al crear la pareja: máximo configurable (portrait.max_generations = 5), por CUENTA.
-- - Prueba gratuita: mensajes de chat (trial.chat_messages = 50) sin plan activo.
-- - Uso razonable del chat con plan: plans.chat_daily_fair_use (null = sin límite hasta medir costes reales).
-- Se cuenta al empezar y se devuelve si la operación falla. Solo el servidor ejecuta las funciones.
-- No destructiva.
alter table public.trial_state add column if not exists portrait_generations integer not null default 0 check (portrait_generations >= 0);
alter table public.usage_counters drop constraint if exists usage_counters_kind_check;
alter table public.usage_counters add constraint usage_counters_kind_check check (kind in ('photo', 'audio', 'video', 'chat'));

-- outcome: allowed | limit_reached
create or replace function public.billing_portrait_attempt(p_user uuid)
returns table (outcome text, used integer, max_allowed integer)
language plpgsql security definer set search_path = public as $$
declare t public.trial_state; lim integer := public.billing_setting_int('portrait.max_generations');
begin
  perform public.billing_ensure_user(p_user);
  select * into t from public.trial_state where user_id = p_user for update;
  if lim is not null and t.portrait_generations >= lim then
    return query select 'limit_reached'::text, t.portrait_generations, lim; return;
  end if;
  update public.trial_state set portrait_generations = portrait_generations + 1 where user_id = p_user;
  return query select 'allowed'::text, t.portrait_generations + 1, lim;
end $$;

create or replace function public.billing_portrait_refund(p_user uuid) returns void
language sql security definer set search_path = public as $$
  update public.trial_state set portrait_generations = greatest(0, portrait_generations - 1) where user_id = p_user
$$;

-- Un mensaje de chat del usuario. Sin plan: cuenta contra la prueba gratuita. Con plan: uso razonable diario.
-- outcome: allowed | trial_limit | fair_use_limit
create or replace function public.billing_chat_message(p_user uuid)
returns table (outcome text, used_count integer, max_allowed integer)
language plpgsql security definer set search_path = public as $$
declare t public.trial_state; pl record; day timestamptz := date_trunc('day', now()); lim integer; v_used integer;
begin
  perform public.billing_ensure_user(p_user);
  select * into pl from public.billing_current_plan(p_user);
  if pl.plan_id is null then
    lim := public.billing_setting_int('trial.chat_messages');
    select * into t from public.trial_state where user_id = p_user for update;
    if lim is not null and t.chat_messages_used >= lim then
      return query select 'trial_limit'::text, t.chat_messages_used, lim; return;
    end if;
    update public.trial_state set chat_messages_used = chat_messages_used + 1 where user_id = p_user;
    return query select 'allowed'::text, t.chat_messages_used + 1, lim; return;
  end if;
  select chat_daily_fair_use into lim from public.plans where id = pl.plan_id;
  insert into public.usage_counters (user_id, period_start, kind) values (p_user, day, 'chat') on conflict do nothing;
  select uc.used into v_used from public.usage_counters uc where uc.user_id = p_user and uc.period_start = day and uc.kind = 'chat' for update;
  if lim is not null and v_used >= lim then
    return query select 'fair_use_limit'::text, v_used, lim; return;
  end if;
  update public.usage_counters set used = used + 1 where user_id = p_user and period_start = day and kind = 'chat';
  return query select 'allowed'::text, v_used + 1, lim;
end $$;

-- Devuelve el mensaje si la respuesta no se pudo generar.
create or replace function public.billing_chat_refund(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pl record;
begin
  select * into pl from public.billing_current_plan(p_user);
  if pl.plan_id is null then
    update public.trial_state set chat_messages_used = greatest(0, chat_messages_used - 1) where user_id = p_user;
  else
    update public.usage_counters set used = greatest(0, used - 1)
     where user_id = p_user and period_start = date_trunc('day', now()) and kind = 'chat';
  end if;
end $$;

do $$ declare f text; begin
  foreach f in array array['billing_portrait_attempt(uuid)', 'billing_portrait_refund(uuid)', 'billing_chat_message(uuid)', 'billing_chat_refund(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
insert into supabase_migrations.schema_migrations (version, name) values ('0010', 'usage_limits');

-- ===================================================================== 0011_locked_media.sql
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
insert into supabase_migrations.schema_migrations (version, name) values ('0011', 'locked_media');

-- ===================================================================== 0012_backfill_profiles.sql
-- Kascai: perfiles para los usuarios que ya existían en auth.users antes de aplicar las migraciones
-- (el disparador on_auth_user_created solo actúa en altas nuevas). Conserva a los usuarios existentes.
-- No destructiva: solo inserta perfiles que faltan; no modifica ni borra nada.
insert into public.profiles (id, email, auth_providers)
select u.id,
       u.email,
       coalesce(array(select jsonb_array_elements_text(coalesce(u.raw_app_meta_data -> 'providers', '[]'::jsonb))), '{}')
  from auth.users u
 where not exists (select 1 from public.profiles p where p.id = u.id);
insert into supabase_migrations.schema_migrations (version, name) values ('0012', 'backfill_profiles');

-- ===================================================================== 0013_api_grants.sql
-- Kascai: permisos explícitos para la API de datos (PostgREST).
-- Los proyectos Supabase recientes ya no conceden permisos por defecto sobre las tablas creadas con SQL. Se conceden
-- con mínimo privilegio; RLS sigue decidiendo qué filas ve cada usuario (y sigue activado en todas las tablas).
-- No destructiva.

-- Servidor (service_role): acceso completo; solo se usa en rutas de servidor tras verificar la sesión.
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Usuario autenticado: solo LECTURA de sus datos (filtrados por RLS).
grant select on public.profiles, public.characters, public.conversations, public.messages, public.memories,
  public.legal_acceptances, public.app_settings, public.plans, public.credit_packs, public.content_prices,
  public.wallets, public.subscriptions, public.trial_state, public.usage_counters, public.media_items,
  public.generation_holds, public.payments, public.wallet_ledger
  to authenticated;
-- Únicas escrituras directas del usuario (con políticas que exigen user_id = auth.uid()).
grant insert on public.legal_acceptances, public.moderation_events to authenticated;

-- Visitantes (landing): solo el catálogo comercial público.
grant select on public.app_settings, public.plans, public.credit_packs, public.content_prices to anon;
insert into supabase_migrations.schema_migrations (version, name) values ('0013', 'api_grants');

-- ===================================================================== 0014_payments_stripe.sql
-- Kascai: pasarela de pagos (Stripe). Reutiliza payments, subscriptions, wallet_ledger y billing_grant_purchase (0008).
-- Añade solo lo que faltaba:
-- - payment_customers: cliente del proveedor por usuario y modo (TEST y LIVE nunca se mezclan).
-- - payment_events: cada evento del webhook se procesa una sola vez (reintentos y duplicados del proveedor).
-- - Sincronización de suscripciones (alta, cambio de plan, cancelación, impago) y registro de pagos de suscripción.
-- Solo el servidor (service_role) escribe o ejecuta estas funciones. No destructiva.

create table if not exists public.payment_customers (
  user_id uuid not null references public.profiles (id) on delete cascade,
  provider text not null,
  livemode boolean not null default false,
  customer_ref text not null unique,
  created_at timestamptz not null default now(),
  primary key (user_id, provider, livemode)
);

create table if not exists public.payment_events (
  provider text not null,
  event_ref text not null,
  event_type text not null,
  livemode boolean not null,
  user_id uuid references public.profiles (id) on delete set null,
  status text not null default 'processing' check (status in ('processing', 'processed', 'ignored', 'failed')),
  detail text,
  attempts integer not null default 1,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  primary key (provider, event_ref)
);

alter table public.payments add column if not exists plan_id text references public.plans (id);
alter table public.subscriptions add column if not exists canceled_at timestamptz;

alter table public.payment_customers enable row level security;
alter table public.payment_events enable row level security;
-- Sin políticas: el navegador no puede leer ni escribir clientes ni eventos del proveedor.
grant all on public.payment_customers, public.payment_events to service_role;

/*
 * Reclamar un evento del webhook antes de procesarlo (idempotencia).
 * new: procesarlo · duplicate: ya procesado o descartado · in_progress: otra entrega lo está procesando ahora.
 * Un evento que falló, o que lleva más de 5 minutos «procesándose», se puede reintentar.
 */
create or replace function public.billing_claim_event(p_provider text, p_ref text, p_type text, p_livemode boolean)
returns text language plpgsql security definer set search_path = public as $$
declare e public.payment_events;
begin
  insert into public.payment_events (provider, event_ref, event_type, livemode) values (p_provider, p_ref, p_type, p_livemode)
  on conflict (provider, event_ref) do nothing returning * into e;
  if e.event_ref is not null then return 'new'; end if;
  select * into e from public.payment_events where provider = p_provider and event_ref = p_ref for update;
  if e.status in ('processed', 'ignored') then return 'duplicate'; end if;
  if e.status = 'processing' and e.received_at > now() - interval '5 minutes' then return 'in_progress'; end if;
  update public.payment_events set status = 'processing', attempts = attempts + 1, received_at = now(), detail = null
   where provider = p_provider and event_ref = p_ref;
  return 'new';
end $$;

create or replace function public.billing_finish_event(p_provider text, p_ref text, p_status text, p_detail text, p_user uuid default null)
returns void language sql security definer set search_path = public as $$
  update public.payment_events
     set status = p_status, detail = left(p_detail, 500), user_id = coalesce(p_user, user_id), processed_at = now()
   where provider = p_provider and event_ref = p_ref
$$;

/*
 * Estado de la suscripción según el proveedor (siempre el estado actual consultado al proveedor, no el del evento,
 * para que los eventos fuera de orden no reviertan el estado). Una suscripción por usuario.
 * El cambio de plan conserva el periodo: lo ya consumido del mes sigue contando.
 */
create or replace function public.billing_sync_subscription(p_user uuid, p_provider text, p_ref text, p_plan text, p_status text,
  p_start timestamptz, p_end timestamptz, p_cancel_at_period_end boolean)
returns text language plpgsql security definer set search_path = public as $$
declare s public.subscriptions;
begin
  if p_status not in ('active', 'past_due', 'canceled', 'expired') then raise exception 'invalid_status'; end if;
  if not exists (select 1 from public.plans where id = p_plan) then raise exception 'unknown_plan'; end if;
  if p_end <= p_start then raise exception 'invalid_period'; end if;
  perform public.billing_ensure_user(p_user);
  select * into s from public.subscriptions where user_id = p_user for update;
  -- Una suscripción antigua que termina no debe anular otra distinta que sigue vigente.
  if found and s.provider_ref is distinct from p_ref and s.status in ('active', 'past_due') and s.current_period_end > now()
     and p_status in ('canceled', 'expired') then
    return 'ignored_other_subscription';
  end if;
  insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end,
                                    provider, provider_ref, canceled_at, updated_at)
  values (p_user, p_plan, p_status, p_start, p_end, p_cancel_at_period_end, p_provider, p_ref,
          case when p_status in ('canceled', 'expired') then now() end, now())
  on conflict (user_id) do update set
    plan_id = excluded.plan_id, status = excluded.status, current_period_start = excluded.current_period_start,
    current_period_end = excluded.current_period_end, cancel_at_period_end = excluded.cancel_at_period_end,
    provider = excluded.provider, provider_ref = excluded.provider_ref,
    canceled_at = case when excluded.status in ('canceled', 'expired') then coalesce(public.subscriptions.canceled_at, now()) else null end,
    updated_at = now();
  return 'synced';
end $$;

-- Pago de una suscripción (alta, renovación o prorrateo por cambio de plan). Idempotente por referencia del proveedor.
create or replace function public.billing_record_subscription_payment(p_user uuid, p_provider text, p_ref text, p_plan text,
  p_amount_cents integer, p_currency text)
returns text language plpgsql security definer set search_path = public as $$
declare pay public.payments;
begin
  perform public.billing_ensure_user(p_user);
  insert into public.payments (user_id, provider, provider_ref, kind, plan_id, amount_cents, currency, credits, status)
  values (p_user, p_provider, p_ref, 'subscription', p_plan, p_amount_cents, upper(p_currency), 0, 'succeeded')
  on conflict (provider_ref) do nothing returning * into pay;
  return case when pay.id is null then 'duplicate' else 'recorded' end;
end $$;

-- Reembolso o disputa: se registra en el pago. La retirada de créditos ya concedidos queda pendiente de decisión comercial.
create or replace function public.billing_mark_payment(p_provider text, p_ref text, p_status text)
returns text language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('refunded', 'disputed') then raise exception 'invalid_status'; end if;
  update public.payments set status = p_status where provider = p_provider and provider_ref = p_ref;
  return case when found then 'marked' else 'not_found' end;
end $$;

do $$ declare f text; begin
  foreach f in array array[
    'billing_claim_event(text,text,text,boolean)', 'billing_finish_event(text,text,text,text,uuid)',
    'billing_sync_subscription(uuid,text,text,text,text,timestamptz,timestamptz,boolean)',
    'billing_record_subscription_payment(uuid,text,text,text,integer,text)', 'billing_mark_payment(text,text,text)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
insert into supabase_migrations.schema_migrations (version, name) values ('0014', 'payments_stripe');

-- ===================================================================== 0015_single_use_keys.sql
-- 0015 · Claves de petición de un solo uso (M-4) y vídeos con cobro (M-5).
--
-- Antes, una clave ya usada devolvía 'existing' en cualquier estado y la app volvía a generar: una clave
-- cobrada o liberada permitía otra generación gratis, y un doble clic generaba dos veces con un solo cobro.
-- Ahora billing_reserve distingue el estado y solo una reserva NUEVA ('reserved') autoriza a generar:
--   in_progress  · la misma petición se está generando (no se genera otra vez)
--   completed    · ya se generó y se cobró: el servidor la recupera de la conversación (generation_holds.message_id)
--   released     · terminó con error y se devolvió: hay que pedirla de nuevo con otra clave
--   key_conflict · la clave pertenece a otro tipo de contenido
-- La idempotencia del cobro no cambia: billing_capture y billing_release siguen siendo de un solo efecto.

alter table public.generation_holds add column if not exists message_id uuid references public.messages (id) on delete set null;

create or replace function public.billing_reserve(p_user uuid, p_kind text, p_idempotency_key text, p_confirm_credits boolean default false)
returns table (outcome text, hold_id uuid, source text, credits integer, locked boolean)
language plpgsql security definer set search_path = public as $$
declare
  h public.generation_holds;
  w public.wallets;
  t public.trial_state;
  pl record;
  price integer;
  allowance integer;
  v_used integer;
  counter_kind text := case when p_kind like 'video%' then 'video' when p_kind like 'audio%' then 'audio' else p_kind end;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) < 8 then raise exception 'invalid_idempotency_key'; end if;
  perform public.billing_ensure_user(p_user);
  -- Bloqueo por usuario: serializa reservas simultáneas del mismo usuario.
  select * into w from public.wallets where user_id = p_user for update;

  -- Clave ya usada: NUNCA da derecho a otra generación. Solo informa del estado de su reserva.
  select * into h from public.generation_holds where user_id = p_user and idempotency_key = p_idempotency_key;
  if found then
    return query select
      (case when h.kind <> p_kind then 'key_conflict'
            when h.status = 'reserved' then 'in_progress'
            when h.status = 'captured' then 'completed'
            else 'released' end)::text,
      h.id, h.source, h.credits, h.source = 'trial_blurred';
    return;
  end if;

  select cp.credits into price from public.content_prices cp where cp.kind = p_kind and cp.active;
  if price is null then return query select 'unavailable'::text, null::uuid, null::text, 0, false; return; end if;

  select * into pl from public.billing_current_plan(p_user);

  -- 1. Prueba gratuita (solo fotos y solo sin plan activo).
  if p_kind = 'photo' and pl.plan_id is null then
    select * into t from public.trial_state where user_id = p_user for update;
    if t.visible_photos_used < coalesce(public.billing_setting_int('trial.visible_photos'), 0) then
      update public.trial_state set visible_photos_used = visible_photos_used + 1 where user_id = p_user;
      insert into public.generation_holds (user_id, kind, source, idempotency_key) values (p_user, p_kind, 'trial_visible', p_idempotency_key) returning * into h;
      return query select 'reserved'::text, h.id, h.source, 0, false;
      return;
    end if;
  end if;

  -- 2. Prestación mensual del plan.
  if pl.plan_id is not null then
    allowance := case counter_kind when 'photo' then pl.monthly_photos when 'audio' then pl.monthly_audio else pl.monthly_videos end;
    -- Un vídeo de 10/15 s consume tantas unidades de vídeo como bloques de 5 s.
    insert into public.usage_counters (user_id, period_start, kind) values (p_user, pl.period_start, counter_kind) on conflict do nothing;
    select uc.used into v_used from public.usage_counters uc where uc.user_id = p_user and uc.period_start = pl.period_start and uc.kind = counter_kind for update;
    if v_used + (case when p_kind like 'video%' then price / 5 else 1 end) <= allowance then
      update public.usage_counters set used = used + (case when p_kind like 'video%' then price / 5 else 1 end)
       where user_id = p_user and period_start = pl.period_start and kind = counter_kind;
      insert into public.generation_holds (user_id, kind, source, period_start, idempotency_key)
      values (p_user, p_kind, 'plan', pl.period_start, p_idempotency_key) returning * into h;
      return query select 'reserved'::text, h.id, h.source, 0, false;
      return;
    end if;
  end if;

  -- 3. Créditos comprados (requiere confirmación explícita del coste).
  if w.balance - w.reserved >= price then
    if not p_confirm_credits then
      return query select 'confirmation_required'::text, null::uuid, 'credits'::text, price, false;
      return;
    end if;
    insert into public.generation_holds (user_id, kind, source, credits, idempotency_key)
    values (p_user, p_kind, 'credits', price, p_idempotency_key) returning * into h;
    perform public.billing_log(p_user, 'reserve', 0, price, 'Reserva: ' || p_kind, h.id);
    return query select 'reserved'::text, h.id, h.source, price, false;
    return;
  end if;

  -- 4. Foto de prueba difuminada (sin plan y sin créditos suficientes), dentro del límite por cuenta.
  if p_kind = 'photo' and pl.plan_id is null then
    if t.blurred_photos_used < coalesce(public.billing_setting_int('trial.blurred_photos'), 0) then
      update public.trial_state set blurred_photos_used = blurred_photos_used + 1 where user_id = p_user;
      insert into public.generation_holds (user_id, kind, source, idempotency_key) values (p_user, p_kind, 'trial_blurred', p_idempotency_key) returning * into h;
      return query select 'reserved'::text, h.id, h.source, 0, true;
      return;
    end if;
    return query select 'limit_reached'::text, null::uuid, null::text, price, false;
    return;
  end if;

  return query select 'insufficient_credits'::text, null::uuid, null::text, price, false;
end $$;

-- billing_capture con el mensaje entregado (para recuperar el contenido si se repite la clave).
drop function if exists public.billing_capture(uuid, uuid, uuid);
create or replace function public.billing_capture(p_user uuid, p_hold uuid, p_media uuid default null, p_message uuid default null)
returns text language plpgsql security definer set search_path = public as $$
declare h public.generation_holds;
begin
  perform 1 from public.wallets where user_id = p_user for update;
  select * into h from public.generation_holds where id = p_hold and user_id = p_user for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.status <> 'reserved' then return h.status; end if;
  update public.generation_holds
     set status = 'captured', settled_at = now(), media_id = coalesce(p_media, media_id), message_id = coalesce(p_message, message_id)
   where id = h.id;
  if h.credits > 0 then
    perform public.billing_log(p_user, 'capture', -h.credits, -h.credits, 'Consumo: ' || h.kind, h.id, p_media);
  end if;
  return 'captured';
end $$;

do $$ declare f text; begin
  foreach f in array array['billing_reserve(uuid,text,text,boolean)', 'billing_capture(uuid,uuid,uuid,uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
insert into supabase_migrations.schema_migrations (version, name) values ('0015', 'single_use_keys');

-- ===================================================================== 0016_hold_expiry.sql
-- 0016 · Caducidad de las reservas de vídeo abandonadas (M-6).
--
-- Un vídeo se reserva (créditos o vídeo del plan) antes de encolarlo en Venice y se confirma o libera cuando el
-- navegador consulta su estado. Si nadie vuelve a consultarlo (pestaña cerrada, error de red), la reserva quedaba
-- 'reserved' para siempre y los créditos seguían retenidos.
--
-- Ahora cada reserva de vídeo tiene una caducidad (expires_at = creación + 'video.hold_expiry_minutes', 75 min).
-- El trabajo firmado que permite consultar o confirmar el vídeo caduca antes (60 min, src/lib/server/http.ts), y la
-- consulta más larga dura 120 s: cuando la reserva caduca ya nadie puede confirmarla, así que liberarla nunca
-- interrumpe una generación activa.
--
-- billing_expire_holds libera solo reservas 'reserved' ya caducadas, una a una, con los mismos bloqueos que
-- billing_capture/billing_release (cartera del usuario y luego la reserva). Es de un solo efecto: una reserva ya
-- cobrada o liberada no cambia; si compite con un cobro, gana el primero y el otro no hace nada (nunca cobro y
-- devolución a la vez, nunca dos devoluciones).
--
-- Estados registrados: generation_holds.settle_reason ('delivered' | 'failed' | 'expired') + settled_at, y el
-- movimiento del libro de la cartera («Reserva caducada: liberada»).

alter table public.generation_holds add column if not exists expires_at timestamptz;
alter table public.generation_holds add column if not exists settle_reason text;
do $$ begin
  alter table public.generation_holds add constraint generation_holds_settle_reason_check
    check (settle_reason in ('delivered', 'failed', 'expired'));
exception when duplicate_object then null; end $$;
create index if not exists generation_holds_expiring on public.generation_holds (expires_at) where status = 'reserved';

insert into public.app_settings (key, value, description) values
  ('video.hold_expiry_minutes', '75',
   'Minutos tras los que se libera una reserva de vídeo no confirmada. Debe superar la validez del trabajo de vídeo (60 min) más la consulta más larga (2 min).')
on conflict (key) do nothing;

-- Caducidad al crear la reserva (solo vídeos: fotos y audio se confirman o liberan en la misma petición).
create or replace function public.generation_holds_set_expiry() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind like 'video%' and new.expires_at is null then
    new.expires_at := new.created_at + make_interval(mins => coalesce(public.billing_setting_int('video.hold_expiry_minutes'), 75));
  end if;
  return new;
end $$;
drop trigger if exists generation_holds_expiry on public.generation_holds;
create trigger generation_holds_expiry before insert on public.generation_holds
  for each row execute function public.generation_holds_set_expiry();

-- Motivo de cierre al cobrar (billing_capture no cambia).
create or replace function public.generation_holds_settle_reason() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'reserved' and new.status = 'captured' then new.settle_reason := coalesce(new.settle_reason, 'delivered'); end if;
  if old.status = 'reserved' and new.status = 'released' then new.settle_reason := coalesce(new.settle_reason, 'failed'); end if;
  return new;
end $$;
drop trigger if exists generation_holds_settle on public.generation_holds;
create trigger generation_holds_settle before update of status on public.generation_holds
  for each row execute function public.generation_holds_settle_reason();

-- Reservas de vídeo abiertas antes de esta migración.
update public.generation_holds
   set expires_at = created_at + make_interval(mins => coalesce(public.billing_setting_int('video.hold_expiry_minutes'), 75))
 where kind like 'video%' and expires_at is null;

-- billing_release con motivo (misma lógica que 0008; p_reason por defecto 'failed').
drop function if exists public.billing_release(uuid, uuid);
create or replace function public.billing_release(p_user uuid, p_hold uuid, p_reason text default 'failed')
returns text language plpgsql security definer set search_path = public as $$
declare h public.generation_holds;
begin
  if p_reason not in ('failed', 'expired') then raise exception 'invalid_reason'; end if;
  perform 1 from public.wallets where user_id = p_user for update;
  select * into h from public.generation_holds where id = p_hold and user_id = p_user for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.status <> 'reserved' then return h.status; end if;
  update public.generation_holds set status = 'released', settled_at = now(), settle_reason = p_reason where id = h.id;
  if h.source = 'credits' then
    perform public.billing_log(p_user, 'release', 0, -h.credits,
      case when p_reason = 'expired' then 'Reserva caducada: liberada' else 'Generación fallida: reserva liberada' end, h.id);
  elsif h.source = 'plan' then
    update public.usage_counters
       set used = greatest(0, used - (case when h.kind like 'video%' then (select credits from public.content_prices where kind = h.kind) / 5 else 1 end))
     where user_id = p_user and period_start = h.period_start and kind = (case when h.kind like 'video%' then 'video' when h.kind like 'audio%' then 'audio' else h.kind end);
  elsif h.source = 'trial_visible' then
    update public.trial_state set visible_photos_used = greatest(0, visible_photos_used - 1) where user_id = p_user;
  elsif h.source = 'trial_blurred' then
    update public.trial_state set blurred_photos_used = greatest(0, blurred_photos_used - 1) where user_id = p_user;
  end if;
  return 'released';
end $$;

/*
 * Libera las reservas caducadas (de un usuario, o de todos si p_user es null), como mucho p_limit.
 * Cada reserva se vuelve a comprobar bajo bloqueo: solo se libera si sigue 'reserved' y ya ha caducado.
 * outcome por reserva: released (liberada ahora) | captured / released (ya cerrada por otro) | active (aún vigente)
 */
create or replace function public.billing_expire_holds(p_user uuid default null, p_limit integer default 50)
returns table (hold_id uuid, user_id uuid, outcome text)
language plpgsql security definer set search_path = public as $$
declare c record; h public.generation_holds;
begin
  for c in
    select g.id, g.user_id from public.generation_holds g
     where g.status = 'reserved' and g.expires_at is not null and g.expires_at <= now()
       and (p_user is null or g.user_id = p_user)
     order by g.expires_at
     limit greatest(1, least(coalesce(p_limit, 50), 500))
  loop
    perform 1 from public.wallets w where w.user_id = c.user_id for update;
    select * into h from public.generation_holds g where g.id = c.id for update;
    if h.status <> 'reserved' then
      hold_id := c.id; user_id := c.user_id; outcome := h.status; return next; continue;
    end if;
    if h.expires_at > now() then
      hold_id := c.id; user_id := c.user_id; outcome := 'active'; return next; continue;
    end if;
    hold_id := c.id; user_id := c.user_id; outcome := public.billing_release(c.user_id, c.id, 'expired'); return next;
  end loop;
end $$;

do $$ declare f text; begin
  foreach f in array array['billing_release(uuid,uuid,text)', 'billing_expire_holds(uuid,integer)',
                           'generation_holds_set_expiry()', 'generation_holds_settle_reason()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
insert into supabase_migrations.schema_migrations (version, name) values ('0016', 'hold_expiry');

-- ===================================================================== 0017_video_late_settlement.sql
-- 0017 · Vídeos que terminan después de caducar su reserva.
--
-- Antes (0016): si la reserva de un vídeo ya se había liberado por caducidad y el vídeo llegaba después, se entregaba
-- sin cobrar; y la limpieza liberaba a los 75 min aunque el vídeo se siguiera procesando y consultando.
--
-- Ahora:
-- · billing_extend_hold: mientras el vídeo se sigue procesando y alguien lo consulta, su reserva no caduca
--   (se amplía a now() + 30 min), con un tope duro de 3 h desde que se creó. Solo caducan las reservas abandonadas.
-- · billing_settle_video: el ÚNICO paso que autoriza entregar un vídeo terminado. Bajo el bloqueo de la cartera:
--     reserved                 → se cobra (como billing_capture)                                → 'captured'
--     captured                 → ya cobrado, no se cobra otra vez                               → 'captured'
--     released por caducidad   → nuevo cobro con la MISMA fuente:
--                                  créditos: los mismos créditos que el usuario confirmó, si los tiene disponibles
--                                  plan: un vídeo incluido del periodo ACTUAL, si queda (nunca créditos sin confirmar)
--                                → 'captured' (settle_reason 'delivered_late') | 'insufficient_credits' | 'limit_reached'
--     released por fallo       → nunca se cobra ni se entrega                                   → 'released'
--   Si no devuelve 'captured', el vídeo NO se entrega.

alter table public.generation_holds drop constraint if exists generation_holds_settle_reason_check;
alter table public.generation_holds add constraint generation_holds_settle_reason_check
  check (settle_reason in ('delivered', 'delivered_late', 'failed', 'expired'));

insert into public.app_settings (key, value, description) values
  ('video.hold_max_minutes', '180', 'Tope de una reserva de vídeo que se sigue consultando mientras se procesa (minutos desde su creación).'),
  ('video.hold_extend_minutes', '30', 'Al consultar un vídeo que se sigue procesando, su reserva no caduca antes de este margen (minutos).')
on conflict (key) do nothing;

-- Vídeo en proceso y consultado: la reserva sigue vigente (no se libera una generación activa).
create or replace function public.billing_extend_hold(p_user uuid, p_hold uuid)
returns text language plpgsql security definer set search_path = public as $$
declare h public.generation_holds; v_until timestamptz;
begin
  select * into h from public.generation_holds where id = p_hold and user_id = p_user for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.status <> 'reserved' then return h.status; end if;
  if h.kind not like 'video%' then return 'reserved'; end if;
  v_until := least(h.created_at + make_interval(mins => coalesce(public.billing_setting_int('video.hold_max_minutes'), 180)),
                   now() + make_interval(mins => coalesce(public.billing_setting_int('video.hold_extend_minutes'), 30)));
  if h.expires_at is null or h.expires_at < v_until then
    update public.generation_holds set expires_at = v_until where id = h.id;
  end if;
  return 'reserved';
end $$;

create or replace function public.billing_settle_video(p_user uuid, p_hold uuid, p_message uuid default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  h public.generation_holds;
  w public.wallets;
  pl record;
  units integer;
  v_used integer;
begin
  select * into w from public.wallets where user_id = p_user for update;
  select * into h from public.generation_holds where id = p_hold and user_id = p_user for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.kind not like 'video%' then raise exception 'not_a_video_hold'; end if;

  if h.status = 'captured' then return 'captured'; end if;
  if h.status = 'reserved' then return public.billing_capture(p_user, p_hold, null, p_message); end if;
  -- Liberada por un fallo (Venice la rechazó, la cola falló…): nunca se entrega.
  if h.settle_reason is distinct from 'expired' then return 'released'; end if;

  -- Liberada por caducidad y el vídeo ha terminado: nuevo cobro con la misma fuente, o no se entrega.
  if h.source = 'credits' then
    if w.balance - w.reserved < h.credits then return 'insufficient_credits'; end if;
    update public.generation_holds
       set status = 'captured', settle_reason = 'delivered_late', settled_at = now(), message_id = coalesce(p_message, message_id)
     where id = h.id;
    perform public.billing_log(p_user, 'capture', -h.credits, 0, 'Consumo: ' || h.kind || ' (entregado tras caducar la reserva)', h.id);
    return 'captured';
  elsif h.source = 'plan' then
    select * into pl from public.billing_current_plan(p_user);
    if pl.plan_id is null then return 'limit_reached'; end if;
    units := (select cp.credits from public.content_prices cp where cp.kind = h.kind) / 5;
    insert into public.usage_counters (user_id, period_start, kind) values (p_user, pl.period_start, 'video') on conflict do nothing;
    select uc.used into v_used from public.usage_counters uc
     where uc.user_id = p_user and uc.period_start = pl.period_start and uc.kind = 'video' for update;
    if v_used + units > pl.monthly_videos then return 'limit_reached'; end if;
    update public.usage_counters set used = used + units where user_id = p_user and period_start = pl.period_start and kind = 'video';
    update public.generation_holds
       set status = 'captured', settle_reason = 'delivered_late', settled_at = now(), period_start = pl.period_start,
           message_id = coalesce(p_message, message_id)
     where id = h.id;
    return 'captured';
  end if;
  return 'limit_reached';
end $$;

do $$ declare f text; begin
  foreach f in array array['billing_extend_hold(uuid,uuid)', 'billing_settle_video(uuid,uuid,uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
insert into supabase_migrations.schema_migrations (version, name) values ('0017', 'video_late_settlement');

-- ===================================================================== 0018_account_deletion.sql
-- 0018: Eliminación definitiva de cuenta.
--
-- Al borrar el usuario de Supabase Auth, la base de datos borra en cascada su perfil y todo lo que cuelga de él
-- (pareja, conversaciones, mensajes, memoria, multimedia, monedero, reservas, suscripción, contadores, aceptaciones).
-- Esta migración ajusta lo que NO debe desaparecer o NO debe conservar datos personales:
--   1. payments: registro contable obligatorio. Deja de borrarse en cascada; se conserva SIN vínculo con la persona
--      (user_id a NULL). Solo guarda importe, moneda, tipo, plan/paquete, estado, fecha y la referencia del proveedor.
--   2. moderation_events: se conserva la estadística (categoría, origen, fecha) sin usuario y SIN el extracto de texto.
--   3. account_deletions: registro mínimo del proceso (sin correo ni contenido) para reanudar borrados interrumpidos y
--      poder acreditar que se completaron. Solo accesible con la clave de servicio.
--   4. account_residue(): comprobación de que no queda ningún dato del usuario (base de datos, Auth y Storage).

/* ------------------------------------------------------------------ 1. Pagos: conservar, sin persona */

alter table public.payments alter column user_id drop not null;
do $$ declare c text; begin
  for c in select conname from pg_constraint
           where conrelid = 'public.payments'::regclass and contype = 'f'
             and conkey = array[(select attnum from pg_attribute where attrelid = 'public.payments'::regclass and attname = 'user_id')]
  loop
    execute format('alter table public.payments drop constraint %I', c);
  end loop;
end $$;
alter table public.payments add constraint payments_user_id_fkey
  foreign key (user_id) references public.profiles (id) on delete set null;

/* ------------------------------------------------- 2. Moderación: sin extracto tras borrar la cuenta */

create or replace function public.profiles_minimize_on_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.moderation_events set excerpt = null where user_id = old.id;
  return old;
end $$;
drop trigger if exists profiles_minimize_on_delete on public.profiles;
create trigger profiles_minimize_on_delete before delete on public.profiles
  for each row execute function public.profiles_minimize_on_delete();

/* ------------------------------------------------------- 3. Registro del proceso de borrado */

create table if not exists public.account_deletions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,                       -- sin clave foránea: debe sobrevivir al borrado (identificador seudónimo)
  status text not null default 'in_progress' check (status in ('in_progress', 'completed')),
  step text not null default 'started',
  stripe_customers text[] not null default '{}', -- referencias de cliente de Stripe a cancelar/borrar (para reanudar)
  attempts integer not null default 1,
  lease_until timestamptz,                     -- una sola ejecución a la vez; caduca si el proceso se interrumpe
  last_error text,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
create unique index if not exists account_deletions_open on public.account_deletions (user_id) where status = 'in_progress';
alter table public.account_deletions enable row level security; -- sin políticas: el navegador no tiene acceso
revoke all on public.account_deletions from public, anon, authenticated;
grant select, insert, update on public.account_deletions to service_role;

-- Inicia o reanuda el borrado del usuario. Devuelve la fila, o nada si otra ejecución lo tiene en curso.
create or replace function public.account_deletion_begin(p_user uuid, p_lease_seconds integer default 300)
returns setof public.account_deletions language plpgsql security definer set search_path = public as $$
declare d public.account_deletions;
begin
  if p_user is null then raise exception 'user_required'; end if;
  perform pg_advisory_xact_lock(hashtext('account_deletion:' || p_user::text));
  select * into d from public.account_deletions where user_id = p_user and status = 'in_progress' for update;
  if d.id is null then
    insert into public.account_deletions (user_id, lease_until) values (p_user, now() + make_interval(secs => p_lease_seconds))
    returning * into d;
    return next d; return;
  end if;
  if d.lease_until is not null and d.lease_until > now() then return; end if; -- otra ejecución activa
  update public.account_deletions
     set attempts = attempts + 1, lease_until = now() + make_interval(secs => p_lease_seconds), updated_at = now()
   where id = d.id returning * into d;
  return next d;
end $$;

-- Anota el paso alcanzado (y el error, si lo hubo). Un error libera la ejecución para poder reintentar.
create or replace function public.account_deletion_step(p_id uuid, p_step text, p_error text default null,
  p_customers text[] default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.account_deletions
     set step = p_step,
         last_error = left(p_error, 300),
         stripe_customers = case when p_customers is null then stripe_customers
                                 else array(select distinct unnest(stripe_customers || p_customers)) end,
         lease_until = case when p_error is null then lease_until else null end,
         updated_at = now()
   where id = p_id and status = 'in_progress';
end $$;

/* ------------------------------------------------------- 4. Comprobación de datos huérfanos */

-- Filas que siguen asociadas al usuario. Una cuenta bien borrada devuelve 0 en todas.
-- payments no aparece: se conserva sin user_id (contabilidad) y se comprueba que ninguna fila lo mantenga.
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

-- Cierra el borrado solo si no queda nada del usuario.
create or replace function public.account_deletion_finish(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare d public.account_deletions; left_over text;
begin
  select * into d from public.account_deletions where id = p_id for update;
  if d.id is null then raise exception 'not_found'; end if;
  if d.status = 'completed' then return 'completed'; end if;
  select string_agg(r.source || '=' || r.n, ', ') into left_over from public.account_residue(d.user_id) r where r.n > 0;
  if left_over is not null then
    update public.account_deletions set last_error = left('residue: ' || left_over, 300), lease_until = null, updated_at = now()
     where id = p_id;
    return 'residue: ' || left_over;
  end if;
  update public.account_deletions
     set status = 'completed', step = 'completed', last_error = null, lease_until = null, completed_at = now(), updated_at = now()
   where id = p_id;
  return 'completed';
end $$;

-- Borrados interrumpidos (sin ejecución activa) para reanudarlos desde una tarea programada.
create or replace function public.account_deletion_pending(p_limit integer default 20)
returns setof public.account_deletions language sql stable security definer set search_path = public as $$
  select * from public.account_deletions
   where status = 'in_progress' and (lease_until is null or lease_until < now())
   order by updated_at limit p_limit
$$;

do $$ declare f text; begin
  foreach f in array array['account_deletion_begin(uuid,integer)', 'account_deletion_step(uuid,text,text,text[])',
                           'account_residue(uuid)', 'account_deletion_finish(uuid)', 'account_deletion_pending(integer)',
                           'profiles_minimize_on_delete()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
insert into supabase_migrations.schema_migrations (version, name) values ('0018', 'account_deletion');

-- ===================================================================== 0019_multi_partner.sql
-- Kascai: varias parejas por cuenta según el plan (aprobado 2026-12-10).
--
-- - Parejas ACTIVAS (se puede chatear y generar contenido): prueba gratuita 1, Basic 2, Premium 3.
-- - Parejas CONSERVADAS por cuenta (activas + bloqueadas): máximo 3. Para crear otra hay que eliminar una.
-- - Al bajar de plan o cancelar NUNCA se borra nada: las parejas que sobran quedan bloqueadas (sin chat ni costes).
--   Se conservan activas las usadas más recientemente y el usuario puede cambiar cuáles. Al subir de plan se
--   recuperan solas mientras haya huecos.
-- - El estado activo se recalcula en la base de datos en cada acceso (partners_reconcile), de modo que no depende
--   de cuándo llegue el webhook de Stripe: el plan vigente (billing_current_plan) manda.
-- - Retratos: hasta portrait.max_generations (5) por pareja que se crea; el contador vuelve a 0 al crearla.
-- - Cupos de fotos, vídeos, audio, mensajes y créditos: siguen siendo por CUENTA (sin cambios).
-- - Solo el servidor (service_role) ejecuta las funciones. RLS sin cambios: el navegador solo lee lo suyo.
-- No destructiva: no borra ni mueve datos. Cada pareja existente queda activa con su conversación y archivos.

/* ------------------------------------------------------------------------------------- Esquema */

-- Ya no hay una sola pareja por usuario: el límite lo aplican las funciones de abajo (atómicas).
drop index if exists public.characters_one_per_user;

alter table public.characters add column if not exists active boolean not null default true;
alter table public.characters add column if not exists last_used_at timestamptz;
alter table public.characters add column if not exists updated_at timestamptz not null default now();
update public.characters c
   set last_used_at = coalesce((select max(v.updated_at) from public.conversations v where v.character_id = c.id), c.created_at)
 where c.last_used_at is null;
alter table public.characters alter column last_used_at set default now();
alter table public.characters alter column last_used_at set not null;
create index if not exists characters_user_active on public.characters (user_id, active, last_used_at desc);

alter table public.plans add column if not exists max_partners integer not null default 1 check (max_partners between 1 and 3);
update public.plans set max_partners = 2 where id = 'basic';
update public.plans set max_partners = 3 where id = 'premium';

insert into public.app_settings (key, value, description) values
  ('partners.trial_max', '1', 'Parejas activas sin plan (prueba gratuita o suscripción cancelada) (aprobado 2026-12-10).'),
  ('partners.max_per_account', '3', 'Parejas conservadas por cuenta, activas o bloqueadas (aprobado 2026-12-10).')
on conflict (key) do nothing;
update public.app_settings
   set description = 'Retratos que se pueden generar para cada pareja nueva; vuelve a 0 al crearla (aprobado 2026-12-10).'
 where key = 'portrait.max_generations';

-- Multimedia con control de acceso: a qué pareja pertenece (para borrarla con ella). Se rellena desde el mensaje.
alter table public.media_items add column if not exists character_id uuid references public.characters (id) on delete cascade;
update public.media_items mi
   set character_id = v.character_id
  from public.messages m join public.conversations v on v.id = m.conversation_id
 where mi.character_id is null and (m.media_item_id = mi.id or m.id = mi.message_id) and v.user_id = mi.user_id;
create index if not exists media_items_character on public.media_items (character_id);

-- Borrar una pareja borra su multimedia; las reservas y el libro de movimientos se conservan sin el enlace.
do $$ declare r record; begin
  for r in select conrelid::regclass as tbl, conname from pg_constraint
            where contype = 'f' and confrelid = 'public.media_items'::regclass
              and conrelid in ('public.generation_holds'::regclass, 'public.wallet_ledger'::regclass) loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;
alter table public.generation_holds add constraint generation_holds_media_id_fkey
  foreign key (media_id) references public.media_items (id) on delete set null;
alter table public.wallet_ledger add constraint wallet_ledger_media_id_fkey
  foreign key (media_id) references public.media_items (id) on delete set null;

-- Usuarios que ya crearon su pareja: los retratos que generaron se usaron en ella (ahora el límite es por pareja).
update public.trial_state t set portrait_generations = 0
 where portrait_generations > 0 and exists (select 1 from public.characters c where c.user_id = t.user_id);

/* ----------------------------------------------------------------------------------- Funciones */

-- Parejas activas permitidas por el plan vigente (sin plan: prueba gratuita / cancelada).
create or replace function public.partners_limit(p_user uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select p.max_partners from public.billing_current_plan(p_user) cp join public.plans p on p.id = cp.plan_id limit 1),
    public.billing_setting_int('partners.trial_max'), 1)
$$;

create or replace function public.partners_max_per_account() returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(public.billing_setting_int('partners.max_per_account'), 3)
$$;

-- Serializa los cambios de parejas de un usuario (creación, activación, borrado) dentro de la transacción.
create or replace function public.partners_lock(p_user uuid) returns void
language sql security definer set search_path = public as $$
  select pg_advisory_xact_lock(hashtextextended('kascai.partners:' || p_user::text, 0))
$$;

-- Ajusta el estado activo al plan: bloquea las menos usadas que sobren y recupera las bloqueadas si hay hueco.
-- Nunca borra. Devuelve el límite aplicado.
create or replace function public.partners_reconcile(p_user uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare lim integer := public.partners_limit(p_user); n integer;
begin
  perform public.partners_lock(p_user);
  select count(*) into n from public.characters where user_id = p_user and active;
  if n > lim then
    update public.characters set active = false, updated_at = now()
     where id in (select id from public.characters where user_id = p_user and active
                   order by last_used_at desc, created_at desc offset lim);
  elsif n < lim then
    update public.characters set active = true, updated_at = now()
     where id in (select id from public.characters where user_id = p_user and not active
                   order by last_used_at desc, created_at desc limit lim - n);
  end if;
  return lim;
end $$;

-- Estado de las parejas del usuario (tras ajustar al plan).
create or replace function public.partners_state(p_user uuid)
returns table (plan_limit integer, account_max integer, held integer, active_count integer)
language plpgsql security definer set search_path = public as $$
declare lim integer := public.partners_reconcile(p_user);
begin
  return query select lim, public.partners_max_per_account(),
    (select count(*)::integer from public.characters where user_id = p_user),
    (select count(*)::integer from public.characters where user_id = p_user and active);
end $$;

-- Acceso a una pareja antes de chatear o generar. outcome: active | inactive | not_found.
-- p_touch: marca la pareja como usada (decide cuáles siguen activas si se baja de plan).
create or replace function public.partner_access(p_user uuid, p_character uuid, p_touch boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare c public.characters;
begin
  perform public.partners_reconcile(p_user);
  select * into c from public.characters where id = p_character and user_id = p_user;
  if not found then return 'not_found'; end if;
  if not c.active then return 'inactive'; end if;
  if p_touch then update public.characters set last_used_at = now() where id = c.id; end if;
  return 'active';
end $$;

-- Se puede crear una pareja nueva? outcome: allowed | account_limit | plan_limit
create or replace function public.partner_can_create(p_user uuid) returns text
language plpgsql security definer set search_path = public as $$
declare s record;
begin
  select * into s from public.partners_state(p_user);
  if s.held >= s.account_max then return 'account_limit'; end if;
  if s.active_count >= s.plan_limit then return 'plan_limit'; end if;
  return 'allowed';
end $$;

-- Crea la pareja y su conversación de forma atómica respetando los límites (también con peticiones simultáneas).
-- outcome: created | account_limit | plan_limit
create or replace function public.partner_create(p_user uuid, p_id uuid, p_name text, p_appearance text, p_age integer,
  p_portrait_path text, p_voice_id text)
returns text language plpgsql security definer set search_path = public as $$
declare verdict text;
begin
  perform public.billing_ensure_user(p_user);
  verdict := public.partner_can_create(p_user); -- toma el cerrojo del usuario hasta el final de la transacción
  if verdict <> 'allowed' then return verdict; end if;
  insert into public.characters (id, user_id, name, appearance, age, portrait_path, voice_id, active, last_used_at)
  values (p_id, p_user, p_name, p_appearance, p_age, p_portrait_path, p_voice_id, true, now());
  insert into public.conversations (user_id, character_id) values (p_user, p_id);
  -- Los retratos de la pareja nueva empiezan de cero.
  update public.trial_state set portrait_generations = 0 where user_id = p_user;
  return 'created';
end $$;

-- Elige qué parejas quedan activas (dentro del límite). outcome: ok | too_many | not_found
create or replace function public.partners_set_active(p_user uuid, p_ids uuid[])
returns text language plpgsql security definer set search_path = public as $$
declare lim integer; ids uuid[] := array(select distinct unnest(coalesce(p_ids, '{}'::uuid[])));
begin
  lim := public.partners_reconcile(p_user);
  if cardinality(ids) = 0 then return 'not_found'; end if;
  if cardinality(ids) > lim then return 'too_many'; end if;
  if (select count(*) from public.characters where user_id = p_user and id = any(ids)) <> cardinality(ids) then
    return 'not_found';
  end if;
  update public.characters set active = (id = any(ids)), updated_at = now() where user_id = p_user;
  -- Las elegidas pasan a ser las más recientes: si luego se baja de plan, se conservan ellas.
  update public.characters set last_used_at = now() where user_id = p_user and id = any(ids);
  return 'ok';
end $$;

-- Datos editables de una pareja (nombre, descripción, voz). outcome: ok | not_found
create or replace function public.partner_update(p_user uuid, p_character uuid, p_name text, p_appearance text, p_voice_id text)
returns text language plpgsql security definer set search_path = public as $$
begin
  update public.characters
     set name = coalesce(p_name, name), appearance = coalesce(p_appearance, appearance),
         voice_id = coalesce(p_voice_id, voice_id), updated_at = now()
   where id = p_character and user_id = p_user;
  return case when found then 'ok' else 'not_found' end;
end $$;

-- Borra UNA pareja: conversación, mensajes, memoria y multimedia en cascada. Otras parejas y la cuenta no se tocan.
-- Los archivos de Storage los borra antes el servidor. outcome: deleted | not_found
create or replace function public.partner_delete(p_user uuid, p_character uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  perform public.partners_lock(p_user);
  delete from public.characters where id = p_character and user_id = p_user;
  if not found then return 'not_found'; end if;
  perform public.partners_reconcile(p_user); -- libera el hueco: una bloqueada puede volver a estar activa
  return 'deleted';
end $$;

-- Retratos: ahora por pareja nueva. Sin hueco para crear la pareja no se genera (ni se cobra) ningún retrato.
-- outcome: allowed | limit_reached | account_limit | plan_limit
drop function if exists public.billing_portrait_attempt(uuid);
create function public.billing_portrait_attempt(p_user uuid)
returns table (outcome text, used integer, max_allowed integer)
language plpgsql security definer set search_path = public as $$
declare t public.trial_state; lim integer := public.billing_setting_int('portrait.max_generations'); slot text;
begin
  perform public.billing_ensure_user(p_user);
  slot := public.partner_can_create(p_user);
  select * into t from public.trial_state where user_id = p_user for update;
  if slot <> 'allowed' then
    return query select slot, t.portrait_generations, lim; return;
  end if;
  if lim is not null and t.portrait_generations >= lim then
    return query select 'limit_reached'::text, t.portrait_generations, lim; return;
  end if;
  update public.trial_state set portrait_generations = portrait_generations + 1 where user_id = p_user;
  return query select 'allowed'::text, t.portrait_generations + 1, lim;
end $$;

-- Nombres de las funciones nuevas a la API solo para el servidor.
do $$ declare f text; begin
  foreach f in array array['partners_limit(uuid)', 'partners_max_per_account()', 'partners_lock(uuid)', 'partners_reconcile(uuid)',
    'partners_state(uuid)', 'partner_access(uuid, uuid, boolean)', 'partner_can_create(uuid)',
    'partner_create(uuid, uuid, text, text, integer, text, text)', 'partners_set_active(uuid, uuid[])',
    'partner_update(uuid, uuid, text, text, text)', 'partner_delete(uuid, uuid)', 'billing_portrait_attempt(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
insert into supabase_migrations.schema_migrations (version, name) values ('0019', 'multi_partner');

-- ===================================================================== 0020_storage_server_writes.sql
-- 0020 · Storage: solo el servidor escribe en el bucket `media`.
--
-- Hasta ahora (0002) cada usuario podía subir y borrar archivos en su carpeta `media/<user_id>/...` con su propia
-- sesión y la clave pública. Eso permitía sustituir el retrato de una pareja (ruta predecible) por cualquier imagen
-- sin pasar por la generación firmada, la moderación ni el control de edad, y después usarlo como referencia de fotos
-- y vídeos. Todas las subidas legítimas ya se hacen desde el servidor, que ahora usa la clave de servicio (que no
-- depende de estas políticas). Los borrados ya se hacían con la clave de servicio.
--
-- Se conserva la lectura de los propios archivos ("media: read own"): el servidor firma URLs y descarga con la sesión
-- del usuario. No se borra ni se mueve ningún archivo ni dato.

drop policy if exists "media: insert own" on storage.objects;
drop policy if exists "media: delete own" on storage.objects;
-- Nunca existió una política de actualización (sobrescritura); se asegura que tampoco la haya.
drop policy if exists "media: update own" on storage.objects;
insert into supabase_migrations.schema_migrations (version, name) values ('0020', 'storage_server_writes');

-- ===================================================================== 0021_media_provenance.sql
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
insert into supabase_migrations.schema_migrations (version, name) values ('0021', 'media_provenance');

-- ===================================================================== 0022_voice_billing.sql
-- 0022 · Bloque C: notas de voz con cuota y créditos, reservas de foto y audio que no quedan retenidas para siempre y
-- contenido entregado que nunca queda sin cobrar.
--
-- Reglas comerciales (ya aprobadas; esta migración no cambia ningún precio ni límite):
--   · Premium incluye plans.monthly_audio (30) notas de voz al mes. Basic y la prueba gratuita no incluyen ninguna.
--   · Sin cuota (o agotada), la nota se paga con créditos: content_prices 'audio' (1) o 'audio_long' (2) a partir de
--     app_settings 'audio.long_threshold_chars' (600 caracteres).
--   · Los créditos solo se usan para voz si el usuario lo ha autorizado una vez (wallets.voice_auto_credits), y puede
--     desactivarlo cuando quiera. Con la autorización no se pide confirmación por cada nota.
--   · Si falla la generación o la entrega del audio, la reserva se libera: no se descuenta cuota ni créditos.
--
-- Cambios:
--   1. wallets.voice_auto_credits (+ fecha) y billing_set_voice_auto (solo service_role).
--   2. billing_reserve_voice: elige 'audio' o 'audio_long' por la longitud del texto que se va a decir, usa la
--      autorización guardada como confirmación de créditos y deja anotado el mensaje que se va a entregar.
--      Reutiliza billing_reserve (0015) sin cambiarla: misma prioridad cuota → créditos, mismo bloqueo por usuario y
--      la misma clave de un solo uso.
--   3. generation_holds.pending_message_id (sin clave foránea: el mensaje aún no existe al reservar) y
--      billing_bind_message para las fotos.
--   4. Caducidad también para las reservas de foto (10 min) y audio (5 min). Antes solo caducaban las de vídeo: si la
--      función de Vercel se cortaba entre reservar y cobrar, los créditos o la cuota quedaban retenidos para siempre.
--   5. billing_expire_holds: una reserva de foto o audio caducada cuyo mensaje SÍ se guardó (se entregó, pero el cobro
--      falló) se cobra en lugar de liberarse. Las de vídeo no cambian (0016/0017).

alter table public.wallets add column if not exists voice_auto_credits boolean not null default false;
alter table public.wallets add column if not exists voice_auto_updated_at timestamptz;
alter table public.generation_holds add column if not exists pending_message_id uuid;

insert into public.app_settings (key, value, description) values
  ('photo.hold_expiry_minutes', '10', 'Minutos tras los que se cierra una reserva de foto no confirmada (la generación dura como mucho 2 min).'),
  ('audio.hold_expiry_minutes', '5', 'Minutos tras los que se cierra una reserva de nota de voz no confirmada (la petición dura como mucho 1 min).')
on conflict (key) do nothing;

-- Caducidad al crear la reserva: vídeo como en 0016; ahora también foto y audio.
create or replace function public.generation_holds_set_expiry() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.expires_at is null then
    if new.kind like 'video%' then
      new.expires_at := new.created_at + make_interval(mins => coalesce(public.billing_setting_int('video.hold_expiry_minutes'), 75));
    elsif new.kind = 'photo' then
      new.expires_at := new.created_at + make_interval(mins => coalesce(public.billing_setting_int('photo.hold_expiry_minutes'), 10));
    elsif new.kind like 'audio%' then
      new.expires_at := new.created_at + make_interval(mins => coalesce(public.billing_setting_int('audio.hold_expiry_minutes'), 5));
    end if;
  end if;
  return new;
end $$;

-- Reservas de foto abiertas antes de esta migración (no hay de audio): caducan como las nuevas. Si su foto llegó a
-- guardarse, billing_expire_holds no puede saberlo (no tienen pending_message_id) y la libera, como hacía 0016 con vídeo.
update public.generation_holds
   set expires_at = created_at + make_interval(mins => coalesce(public.billing_setting_int('photo.hold_expiry_minutes'), 10))
 where status = 'reserved' and kind = 'photo' and expires_at is null;

-- Autorización (o retirada) del uso automático de créditos para notas de voz. Devuelve el valor guardado.
create or replace function public.billing_set_voice_auto(p_user uuid, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_enabled is null then raise exception 'invalid_value'; end if;
  perform public.billing_ensure_user(p_user);
  update public.wallets
     set voice_auto_credits = p_enabled,
         voice_auto_updated_at = case when voice_auto_credits is distinct from p_enabled then now() else voice_auto_updated_at end
   where user_id = p_user;
  return p_enabled;
end $$;

-- Reserva de una nota de voz de la pareja.
-- outcome (de billing_reserve): reserved | in_progress | completed | released | key_conflict | confirmation_required
--   (tiene créditos pero no ha autorizado su uso para voz) | insufficient_credits | unavailable
create or replace function public.billing_reserve_voice(p_user uuid, p_chars integer, p_idempotency_key text, p_message uuid default null)
returns table (outcome text, hold_id uuid, source text, credits integer, kind text, auto_enabled boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_kind text;
  v_auto boolean;
  r record;
begin
  if p_chars is null or p_chars < 1 then raise exception 'invalid_length'; end if;
  v_kind := case when p_chars >= coalesce(public.billing_setting_int('audio.long_threshold_chars'), 600) then 'audio_long' else 'audio' end;
  perform public.billing_ensure_user(p_user);
  -- Reservas caducadas del usuario (como reserve() en la app), en la misma llamada.
  perform public.billing_expire_holds(p_user, 20);
  select w.voice_auto_credits into v_auto from public.wallets w where w.user_id = p_user;
  select * into r from public.billing_reserve(p_user, v_kind, p_idempotency_key, coalesce(v_auto, false));
  if r.outcome = 'reserved' and p_message is not null then
    update public.generation_holds set pending_message_id = p_message where id = r.hold_id;
  end if;
  return query select r.outcome, r.hold_id, r.source, r.credits, v_kind, coalesce(v_auto, false);
end $$;

-- Anota el mensaje que va a entregar una reserva de foto (antes de guardarlo). Solo reservas vigentes del usuario.
create or replace function public.billing_bind_message(p_user uuid, p_hold uuid, p_message uuid)
returns text language plpgsql security definer set search_path = public as $$
declare h public.generation_holds;
begin
  select * into h from public.generation_holds where id = p_hold and user_id = p_user for update;
  if not found then raise exception 'hold_not_found'; end if;
  if h.status <> 'reserved' then return h.status; end if;
  if h.kind like 'video%' then raise exception 'not_supported'; end if;
  update public.generation_holds set pending_message_id = p_message where id = h.id;
  return 'bound';
end $$;

/*
 * Como 0016, con una diferencia para foto y audio: si la reserva caducada tiene un mensaje anotado y ese mensaje
 * existe (de la pareja, en una conversación del mismo usuario), el contenido se entregó y lo que falló fue el cobro, así que se cobra (una sola vez) en lugar de liberarse.
 * outcome por reserva: released | captured (cobrada ahora o ya cerrada) | active (aún vigente)
 */
create or replace function public.billing_expire_holds(p_user uuid default null, p_limit integer default 50)
returns table (hold_id uuid, user_id uuid, outcome text)
language plpgsql security definer set search_path = public as $$
declare c record; h public.generation_holds;
begin
  for c in
    select g.id, g.user_id from public.generation_holds g
     where g.status = 'reserved' and g.expires_at is not null and g.expires_at <= now()
       and (p_user is null or g.user_id = p_user)
     order by g.expires_at
     limit greatest(1, least(coalesce(p_limit, 50), 500))
  loop
    perform 1 from public.wallets w where w.user_id = c.user_id for update;
    select * into h from public.generation_holds g where g.id = c.id for update;
    if h.status <> 'reserved' then
      hold_id := c.id; user_id := c.user_id; outcome := h.status; return next; continue;
    end if;
    if h.expires_at > now() then
      hold_id := c.id; user_id := c.user_id; outcome := 'active'; return next; continue;
    end if;
    hold_id := c.id; user_id := c.user_id;
    -- Evidencia de entrega: el mensaje anotado existe, es de la pareja y está en una conversación de ESTE usuario.
    if h.kind not like 'video%' and h.pending_message_id is not null
       and exists (select 1 from public.messages m join public.conversations cv on cv.id = m.conversation_id
                    where m.id = h.pending_message_id and m.role = 'assistant' and cv.user_id = h.user_id) then
      outcome := public.billing_capture(c.user_id, c.id, null, h.pending_message_id);
    else
      outcome := public.billing_release(c.user_id, c.id, 'expired');
    end if;
    return next;
  end loop;
end $$;

do $$ declare f text; begin
  foreach f in array array['billing_set_voice_auto(uuid,boolean)', 'billing_reserve_voice(uuid,integer,text,uuid)',
                           'billing_bind_message(uuid,uuid,uuid)', 'billing_expire_holds(uuid,integer)',
                           'generation_holds_set_expiry()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
insert into supabase_migrations.schema_migrations (version, name) values ('0022', 'voice_billing');

-- ===================================================================== 0023_memory_d1.sql
-- 0023 · Bloque D1: memoria conversacional fiable.
--
-- Problema (auditoría D, hallazgo D-1): la memoria se actualizaba cuando el número de mensajes del usuario en la ventana
-- de historial (60 mensajes) era múltiplo de 4. Con la ventana llena ese número deja de cambiar y la memoria no vuelve a
-- actualizarse nunca. Los fallos eran silenciosos y dos peticiones simultáneas podían pisarse la memoria.
--
-- Cambios (no destructivos; no tocan precios, límites, planes ni datos existentes):
--   1. conversations: cursor de memoria (fecha del último mensaje ya incorporado), versión, fecha de actualización,
--      fallos consecutivos, momento del siguiente reintento y una reserva temporal (lease) para que solo una petición
--      actualice la memoria de una conversación a la vez.
--   2. memory_claim: reserva la actualización (o dice por qué no: otra en curso, en espera tras un fallo, no existe).
--   3. memory_save: guarda la memoria nueva SOLO si la reserva sigue siendo suya y la versión no ha cambiado (protege
--      también las futuras correcciones del usuario, fase D2), valida el formato y nunca hace retroceder el cursor.
--   4. memory_fail: anota el fallo y programa el reintento con espera creciente (1, 2, 4… minutos, máximo 60).
--   5. memory_release: libera la reserva sin cambios (no había nada pendiente).
-- Cada pareja tiene su propia conversación: la memoria es de la conversación (usuario + pareja) y todas las funciones
-- exigen que la conversación sea del usuario indicado. Solo el servidor (service_role) puede ejecutarlas; el navegador
-- sigue teniendo solo lectura (0009/0013).

alter table public.conversations add column if not exists memory_version integer not null default 0;
alter table public.conversations add column if not exists memory_cursor timestamptz;
alter table public.conversations add column if not exists memory_updated_at timestamptz;
alter table public.conversations add column if not exists memory_failures integer not null default 0;
alter table public.conversations add column if not exists memory_retry_at timestamptz;
alter table public.conversations add column if not exists memory_lease uuid;
alter table public.conversations add column if not exists memory_lease_until timestamptz;

-- Formato de la memoria (D1): lista de textos breves. El servidor limita a 25 de 200 caracteres; la base admite algo
-- más de margen para la fase D2 sin aceptar contenidos desmesurados.
create or replace function public.memory_is_valid(p_memory jsonb) returns boolean
language sql immutable set search_path = public as $$
  select jsonb_typeof(p_memory) = 'array'
     and jsonb_array_length(p_memory) <= 50
     and not exists (
       select 1 from jsonb_array_elements(p_memory) e
        where jsonb_typeof(e) <> 'string' or length(e #>> '{}') not between 1 and 300
     )
$$;

create or replace function public.memory_claim(p_user uuid, p_conversation uuid, p_lease_seconds integer default 90)
returns table (outcome text, lease uuid, memory jsonb, version integer, memory_cursor timestamptz, failures integer, retry_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare c public.conversations;
begin
  select * into c from public.conversations v where v.id = p_conversation and v.user_id = p_user for update;
  if not found then
    return query select 'not_found'::text, null::uuid, null::jsonb, null::integer, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;
  if c.memory_lease is not null and c.memory_lease_until > now() then
    return query select 'busy'::text, null::uuid, c.memory, c.memory_version, c.memory_cursor, c.memory_failures, c.memory_retry_at;
    return;
  end if;
  if c.memory_retry_at is not null and c.memory_retry_at > now() then
    return query select 'backoff'::text, null::uuid, c.memory, c.memory_version, c.memory_cursor, c.memory_failures, c.memory_retry_at;
    return;
  end if;
  update public.conversations v
     set memory_lease = gen_random_uuid(),
         memory_lease_until = now() + make_interval(secs => greatest(10, least(coalesce(p_lease_seconds, 90), 300)))
   where v.id = c.id
   returning v.memory_lease into c.memory_lease;
  return query select 'claimed'::text, c.memory_lease, c.memory, c.memory_version, c.memory_cursor, c.memory_failures, c.memory_retry_at;
end $$;

create or replace function public.memory_save(
  p_user uuid, p_conversation uuid, p_lease uuid, p_expected_version integer, p_memory jsonb, p_cursor timestamptz)
returns text
language plpgsql security definer set search_path = public as $$
declare c public.conversations;
begin
  if p_memory is null or not public.memory_is_valid(p_memory) or p_cursor is null then return 'invalid'; end if;
  select * into c from public.conversations v where v.id = p_conversation and v.user_id = p_user for update;
  if not found then return 'not_found'; end if;
  if p_lease is null or c.memory_lease is distinct from p_lease or c.memory_version <> p_expected_version then
    return 'conflict';
  end if;
  update public.conversations v
     set memory = p_memory,
         memory_version = c.memory_version + 1,
         memory_cursor = greatest(coalesce(c.memory_cursor, p_cursor), p_cursor),
         memory_updated_at = now(),
         memory_failures = 0,
         memory_retry_at = null,
         memory_lease = null,
         memory_lease_until = null
   where v.id = c.id;
  return 'saved';
end $$;

create or replace function public.memory_fail(p_user uuid, p_conversation uuid, p_lease uuid)
returns table (outcome text, failures integer, retry_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare c public.conversations; n integer; r timestamptz;
begin
  select * into c from public.conversations v where v.id = p_conversation and v.user_id = p_user for update;
  if not found then
    return query select 'not_found'::text, null::integer, null::timestamptz;
    return;
  end if;
  if p_lease is null or c.memory_lease is distinct from p_lease then
    return query select 'conflict'::text, c.memory_failures, c.memory_retry_at;
    return;
  end if;
  n := c.memory_failures + 1;
  r := now() + make_interval(mins => least(60, power(2, least(n - 1, 10))::integer));
  update public.conversations v
     set memory_failures = n, memory_retry_at = r, memory_lease = null, memory_lease_until = null
   where v.id = c.id;
  return query select 'recorded'::text, n, r;
end $$;

create or replace function public.memory_release(p_user uuid, p_conversation uuid, p_lease uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.conversations v
     set memory_lease = null, memory_lease_until = null
   where v.id = p_conversation and v.user_id = p_user and v.memory_lease = p_lease;
  return found;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'memory_is_valid(jsonb)',
    'memory_claim(uuid, uuid, integer)',
    'memory_save(uuid, uuid, uuid, integer, jsonb, timestamptz)',
    'memory_fail(uuid, uuid, uuid)',
    'memory_release(uuid, uuid, uuid)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
insert into supabase_migrations.schema_migrations (version, name) values ('0023', 'memory_d1');

-- ===================================================================== 0024_partner_identity.sql
-- 0024 · Identidad de la pareja (Mujer, Hombre, No binario).
--
-- La identidad la elige SIEMPRE el usuario al crear la pareja o al editarla; nunca se deduce del nombre, la descripción
-- ni el retrato. Con ella se muestran las cuatro voces que le corresponden.
--
-- Cambios (no destructivos; no tocan precios, planes, créditos ni datos existentes):
--   1. characters.identity: 'woman' | 'man' | 'nonbinary', o null = sin indicar (todas las parejas anteriores). Las
--      parejas existentes conservan su voz, retrato, conversación y demás datos; el usuario puede completar la
--      identidad desde «Editar pareja» y el chat funciona igual mientras tanto.
--   2. partner_create y partner_update con p_identity. Las firmas anteriores se mantienen y llaman a las nuevas con
--      identidad null, para que el código ya desplegado siga funcionando hasta publicar el nuevo.
-- Solo el servidor (service_role) puede ejecutar las funciones; el navegador sigue teniendo solo lectura.

alter table public.characters add column if not exists identity text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'characters_identity_check') then
    alter table public.characters add constraint characters_identity_check check (identity in ('woman', 'man', 'nonbinary'));
  end if;
end $$;

-- Crea la pareja con su identidad (misma lógica atómica que 0019). outcome: created | account_limit | plan_limit | invalid_identity
create or replace function public.partner_create(p_user uuid, p_id uuid, p_name text, p_appearance text, p_age integer,
  p_portrait_path text, p_voice_id text, p_identity text)
returns text language plpgsql security definer set search_path = public as $$
declare verdict text;
begin
  if p_identity is not null and p_identity not in ('woman', 'man', 'nonbinary') then return 'invalid_identity'; end if;
  perform public.billing_ensure_user(p_user);
  verdict := public.partner_can_create(p_user); -- toma el cerrojo del usuario hasta el final de la transacción
  if verdict <> 'allowed' then return verdict; end if;
  insert into public.characters (id, user_id, name, appearance, age, portrait_path, voice_id, identity, active, last_used_at)
  values (p_id, p_user, p_name, p_appearance, p_age, p_portrait_path, p_voice_id, p_identity, true, now());
  insert into public.conversations (user_id, character_id) values (p_user, p_id);
  -- Los retratos de la pareja nueva empiezan de cero.
  update public.trial_state set portrait_generations = 0 where user_id = p_user;
  return 'created';
end $$;

-- Firma anterior (código desplegado antes de 0024): crea la pareja sin identidad.
create or replace function public.partner_create(p_user uuid, p_id uuid, p_name text, p_appearance text, p_age integer,
  p_portrait_path text, p_voice_id text)
returns text language sql security definer set search_path = public as $$
  select public.partner_create(p_user, p_id, p_name, p_appearance, p_age, p_portrait_path, p_voice_id, null::text)
$$;

-- Datos editables (nombre, descripción, voz, identidad); null = sin cambios. outcome: ok | not_found | invalid_identity
create or replace function public.partner_update(p_user uuid, p_character uuid, p_name text, p_appearance text,
  p_voice_id text, p_identity text)
returns text language plpgsql security definer set search_path = public as $$
begin
  if p_identity is not null and p_identity not in ('woman', 'man', 'nonbinary') then return 'invalid_identity'; end if;
  update public.characters
     set name = coalesce(p_name, name), appearance = coalesce(p_appearance, appearance),
         voice_id = coalesce(p_voice_id, voice_id), identity = coalesce(p_identity, identity), updated_at = now()
   where id = p_character and user_id = p_user;
  return case when found then 'ok' else 'not_found' end;
end $$;

-- Firma anterior: no toca la identidad.
create or replace function public.partner_update(p_user uuid, p_character uuid, p_name text, p_appearance text, p_voice_id text)
returns text language sql security definer set search_path = public as $$
  select public.partner_update(p_user, p_character, p_name, p_appearance, p_voice_id, null::text)
$$;

do $$ declare f text; begin
  foreach f in array array[
    'partner_create(uuid, uuid, text, text, integer, text, text, text)',
    'partner_create(uuid, uuid, text, text, integer, text, text)',
    'partner_update(uuid, uuid, text, text, text, text)',
    'partner_update(uuid, uuid, text, text, text)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
insert into supabase_migrations.schema_migrations (version, name) values ('0024', 'partner_identity');

commit;
