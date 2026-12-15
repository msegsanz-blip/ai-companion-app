-- REVERSIÓN de 0027 (NO es una migración: no se aplica automáticamente). Uso solo con autorización.
-- Quita la tarea programada y sus funciones. No toca la cola (0026) ni desactiva las extensiones pg_cron/pg_net (otras
-- tareas podrían usarlas). Los correos siguen saliendo en el momento del evento; solo deja de haber recuperación
-- automática de pendientes. Los secretos de Vault se borran aparte (ver docs/CORREOS_TRANSACCIONALES.md).
begin;
select cron.unschedule('kascai-email-dispatch') where exists (select 1 from cron.job where jobname = 'kascai-email-dispatch');
drop function if exists public.email_dispatch_status();
drop function if exists public.email_dispatch_tick(integer);
drop table if exists public.email_dispatch_state;
commit;
