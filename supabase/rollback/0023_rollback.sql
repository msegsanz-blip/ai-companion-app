-- REVERSIÓN de 0023 (NO es una migración: no se aplica automáticamente).
-- Uso solo con autorización, en una transacción, y DESPUÉS de volver a desplegar un código anterior al bloque D1
-- (el código de D1 llama a memory_claim/memory_save/memory_fail/memory_release).
-- Efecto en datos: se conserva la memoria (conversations.memory). Se pierden el cursor, la versión, el contador de
-- fallos y la reserva temporal; el código anterior vuelve a su disparador por múltiplos de 4 mensajes.
begin;

drop function if exists public.memory_claim(uuid, uuid, integer);
drop function if exists public.memory_save(uuid, uuid, uuid, integer, jsonb, timestamptz);
drop function if exists public.memory_fail(uuid, uuid, uuid);
drop function if exists public.memory_release(uuid, uuid, uuid);
drop function if exists public.memory_is_valid(jsonb);

alter table public.conversations drop column if exists memory_lease_until;
alter table public.conversations drop column if exists memory_lease;
alter table public.conversations drop column if exists memory_retry_at;
alter table public.conversations drop column if exists memory_failures;
alter table public.conversations drop column if exists memory_updated_at;
alter table public.conversations drop column if exists memory_cursor;
alter table public.conversations drop column if exists memory_version;

commit;
