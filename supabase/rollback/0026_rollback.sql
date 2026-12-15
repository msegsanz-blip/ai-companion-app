-- REVERSIÓN de 0026 (NO es una migración: no se aplica automáticamente). Uso solo con autorización y DESPUÉS de
-- desactivar los correos (EMAIL_NOTIFICATIONS distinto de "on") o de desplegar un código anterior.
-- Elimina la cola de correos y sus funciones. Se pierde el registro de envíos (no contiene contenido de los correos);
-- ningún otro dato de Kascai depende de esta tabla.
begin;
drop function if exists public.email_provider_event(text, text);
drop function if exists public.email_complete(uuid, text, text, text, timestamptz, jsonb);
drop function if exists public.email_claim(integer, integer);
drop function if exists public.email_enqueue(text, uuid, text, jsonb, text);
drop table if exists public.email_outbox;
commit;
