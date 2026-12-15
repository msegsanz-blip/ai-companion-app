-- Imitación mínima de Supabase para probar las migraciones en un PostgreSQL local.
-- SOLO PARA PRUEBAS. Reproduce: roles, auth.uid(), auth.users, storage y los privilegios por defecto.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;
-- Como en los proyectos Supabase actuales: SIN permisos por defecto sobre tablas ni secuencias (la migración 0013
-- los concede explícitamente). Las funciones sí tienen EXECUTE para PUBLIC por defecto (comportamiento de Postgres).
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  email_confirmed_at timestamptz,
  is_anonymous boolean not null default false,
  raw_app_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), current_user) $$;
grant execute on function auth.uid(), auth.role() to anon, authenticated, service_role;

create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
grant all on storage.objects to authenticated, service_role;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant execute on function storage.foldername(text) to anon, authenticated, service_role;

-- Imitación de pg_cron, pg_net y Supabase Vault (0027). Firmas como las reales; nada se ejecuta solo:
-- cron.job guarda la tarea (las pruebas ejecutan su comando para simular cada minuto) y net.http_get registra la
-- petición en net.http_request_queue. Solo si la base tiene kascai.http_stub_exec = 'on' (prueba de integración) la
-- petición se hace de verdad con curl contra la app local.
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text not null, command text not null, active boolean not null default true);
create function cron.schedule(job_name text, schedule text, command text) returns bigint language plpgsql as $$
declare v bigint;
begin
  insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid into v;
  return v;
end $$;
create function cron.unschedule(job_name text) returns boolean language plpgsql as $$
begin
  delete from cron.job where jobname = job_name;
  if not found then raise exception 'could not find valid entry for job ''%''', job_name; end if;
  return true;
end $$;

create schema net;
create table net.http_request_queue (id bigserial primary key, method text, url text, headers jsonb, timeout_milliseconds integer, created_at timestamptz default now());
create table net._http_response (id bigint primary key, status_code integer, content text, timed_out boolean, error_msg text, created timestamptz default now());
create function net.http_get(url text, params jsonb default '{}'::jsonb, headers jsonb default '{}'::jsonb,
  timeout_milliseconds integer default 5000) returns bigint language plpgsql as $$
declare v bigint; h text := ''; k text;
begin
  insert into net.http_request_queue (method, url, headers, timeout_milliseconds) values ('GET', url, headers, timeout_milliseconds) returning id into v;
  if current_setting('kascai.http_stub_exec', true) = 'on' then
    for k in select jsonb_object_keys(headers) loop h := h || format(' -H %L', k || ': ' || (headers ->> k)); end loop;
    execute format('copy (select 1) to program %L', format('curl -s --noproxy ''*'' -o /dev/null -m %s %s %s &', greatest(timeout_milliseconds / 1000, 1), h, quote_literal(url)));
  end if;
  return v;
end $$;

create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text not null, description text);
create view vault.decrypted_secrets as select id, name, secret as decrypted_secret, description from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '') returns uuid
  language sql as $$ insert into vault.secrets (name, secret, description) values (new_name, new_secret, new_description) returning id $$;
create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null) returns void
  language sql as $$ update vault.secrets set secret = coalesce(new_secret, secret), name = coalesce(new_name, name), description = coalesce(new_description, description) where id = secret_id $$;
revoke all on schema vault, net, cron from public;
