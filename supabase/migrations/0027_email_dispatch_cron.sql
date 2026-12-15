-- 0027: planificador de RECUPERACIÓN de la cola de correos (pg_cron + pg_net). NO es un segundo sistema de envío.
--
-- Cada correo sigue haciendo su primer intento en el momento del evento (after() en la app). Este planificador solo
-- recoge lo que quedó pendiente (reintentos tras un error temporal de Resend, o una invocación cortada):
--   pg_cron, cada minuto → public.email_dispatch_tick()
--     · si NO hay correos vencidos en email_outbox (mismo criterio que email_claim) → no hace nada ('idle'): ni HTTP
--       ni invocación de Vercel;
--     · si los hay → una sola petición GET a /api/email/dispatch (el endpoint seguro existente, con
--       Authorization: Bearer <CRON_SECRET>) mediante pg_net, como mucho una cada 50 s.
--   El endpoint respeta next_attempt_at (esperas, Retry-After), el límite de intentos y la reserva con
--   FOR UPDATE SKIP LOCKED; Resend recibe la misma Idempotency-Key. Dos despachos a la vez nunca envían dos veces.
--
-- Secretos (NUNCA en esta migración ni en el repositorio): se guardan en Supabase Vault al activar:
--   kascai_email_dispatch_url    URL completa del endpoint (https://<dominio>/api/email/dispatch)
--   kascai_cron_secret           el mismo valor que CRON_SECRET en Vercel
--   kascai_vercel_bypass         (opcional, solo Preview protegida) secreto de «Protection Bypass for Automation»
-- Sin URL o secreto, el planificador no llama a nada ('not_configured').
--
-- Requisitos en Supabase: extensiones pg_cron y pg_net (Database → Extensions) y Vault (activo por defecto).

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
  end if;
  if to_regprocedure('cron.schedule(text,text,text)') is null then
    raise exception '0027: pg_cron no está disponible (actívalo en Database → Extensions)';
  end if;
  if to_regprocedure('net.http_get(text,jsonb,jsonb,integer)') is null then
    raise exception '0027: pg_net no está disponible (actívalo en Database → Extensions)';
  end if;
  if to_regclass('vault.decrypted_secrets') is null then
    raise exception '0027: Supabase Vault no está disponible';
  end if;
  if to_regclass('public.email_outbox') is null then
    raise exception '0027 requiere 0026 (email_outbox)';
  end if;
end $$;

-- Estado del planificador (una sola fila): última llamada, resultado y petición de pg_net. Sin datos personales.
create table if not exists public.email_dispatch_state (
  id boolean primary key default true check (id),
  last_checked_at timestamptz,
  last_outcome text,
  last_fired_at timestamptz,
  last_request_id bigint,
  fired_count bigint not null default 0
);
insert into public.email_dispatch_state (id) values (true) on conflict (id) do nothing;
alter table public.email_dispatch_state enable row level security;
revoke all on public.email_dispatch_state from public, anon, authenticated;
grant select on public.email_dispatch_state to service_role;

/*
 * Una pasada del planificador. Resultados: 'idle' (nada vencido), 'fired' (petición enviada), 'throttled' (ya se
 * llamó hace menos de p_min_interval_seconds), 'busy' (otra pasada en curso), 'not_configured', 'bad_url'.
 * Nunca lanza por la configuración: así una pasada fallida no deja errores repetidos en cron.job_run_details.
 */
create or replace function public.email_dispatch_tick(p_min_interval_seconds integer default 50)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_last timestamptz;
  v_due boolean;
  v_url text;
  v_secret text;
  v_bypass text;
  v_headers jsonb;
  v_id bigint;
  v_outcome text;
begin
  -- Una sola pasada a la vez (pg_cron no solapa la misma tarea, pero así también se cubre una llamada manual).
  if not pg_try_advisory_xact_lock(hashtext('kascai.email_dispatch_tick')) then return 'busy'; end if;

  select last_fired_at into v_last from public.email_dispatch_state where id for update;

  select exists (
    select 1 from public.email_outbox x
     where (x.status = 'pending' and x.next_attempt_at <= now())
        or (x.status = 'processing' and x.locked_until < now())
  ) into v_due;

  if not v_due then
    v_outcome := 'idle';
  elsif v_last is not null and v_last > now() - make_interval(secs => greatest(p_min_interval_seconds, 0)) then
    v_outcome := 'throttled';
  else
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'kascai_email_dispatch_url';
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'kascai_cron_secret';
    select decrypted_secret into v_bypass from vault.decrypted_secrets where name = 'kascai_vercel_bypass';
    if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
      v_outcome := 'not_configured';
    elsif v_url !~ '^https://[A-Za-z0-9.-]+/api/email/dispatch$'
          and v_url !~ '^http://(localhost|127\.0\.0\.1)(:[0-9]+)?/api/email/dispatch$' then
      v_outcome := 'bad_url';
    else
      v_headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret);
      if coalesce(v_bypass, '') <> '' then
        v_headers := v_headers || jsonb_build_object('x-vercel-protection-bypass', v_bypass);
      end if;
      -- Asíncrono: pg_net hace la petición tras confirmar la transacción. 55 s: menos que maxDuration (60 s) del endpoint.
      v_id := net.http_get(url := v_url, headers := v_headers, timeout_milliseconds := 55000);
      update public.email_dispatch_state
         set last_fired_at = now(), last_request_id = v_id, fired_count = fired_count + 1
       where id;
      v_outcome := 'fired';
    end if;
  end if;

  update public.email_dispatch_state set last_checked_at = now(), last_outcome = v_outcome where id;
  return v_outcome;
end $$;

/*
 * Estado para supervisión (sin secretos): última pasada, última llamada y su respuesta HTTP si pg_net la conserva
 * (net._http_response se limpia sola pasadas unas horas), y cuántos correos hay vencidos o pendientes.
 */
create or replace function public.email_dispatch_status()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s public.email_dispatch_state;
  v_http jsonb;
begin
  select * into s from public.email_dispatch_state where id;
  if s.last_request_id is not null and to_regclass('net._http_response') is not null then
    execute 'select jsonb_build_object(''status_code'', status_code, ''timed_out'', timed_out, ''error'', left(error_msg, 120))
               from net._http_response where id = $1' into v_http using s.last_request_id;
  end if;
  return jsonb_build_object(
    'last_checked_at', s.last_checked_at, 'last_outcome', s.last_outcome, 'last_fired_at', s.last_fired_at,
    'fired_count', s.fired_count, 'last_http', v_http,
    'due', (select count(*) from public.email_outbox x where (x.status = 'pending' and x.next_attempt_at <= now())
                                                       or (x.status = 'processing' and x.locked_until < now())),
    'pending', (select count(*) from public.email_outbox x where x.status in ('pending', 'processing')),
    'configured', exists (select 1 from vault.decrypted_secrets where name = 'kascai_email_dispatch_url')
              and exists (select 1 from vault.decrypted_secrets where name = 'kascai_cron_secret'));
end $$;

revoke execute on function public.email_dispatch_tick(integer) from public, anon, authenticated, service_role;
revoke execute on function public.email_dispatch_status() from public, anon, authenticated;
grant execute on function public.email_dispatch_status() to service_role;

-- La tarea: cada minuto. cron.schedule con el mismo nombre la actualiza (volver a aplicar no la duplica).
select cron.schedule('kascai-email-dispatch', '* * * * *', 'select public.email_dispatch_tick()');
