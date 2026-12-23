-- Reversión de 0030. Las tarjetas bloqueadas pendientes ('locked', nunca generadas ni cobradas) pasan a 'failed' para
-- poder restaurar la restricción anterior. Saldos, cuotas, reservas y mensajes entregados no se tocan.
drop function if exists public.offer_settle(uuid, uuid, boolean);
drop function if exists public.offer_begin(uuid, uuid, boolean);
drop function if exists public.offer_create(uuid, uuid, uuid, text, text);
drop function if exists public.billing_reserve_voice_explicit(uuid, integer, text, uuid);
drop function if exists public.billing_reserve_explicit(uuid, text, text, boolean);
drop table if exists public.content_offers;
update public.messages set status = 'failed' where status = 'locked';
alter table public.messages drop constraint if exists messages_status_check;
alter table public.messages add constraint messages_status_check check (status in ('ready', 'pending', 'failed'));
