-- Reversión de 0029: retira la autorización general. La autorización solo de voz (voice_auto_credits, 0022) se conserva
-- tal como esté (quien activó la general la mantiene activada para voz; puede retirarla con billing_set_voice_auto).
drop function if exists public.billing_reserve_media(uuid, text, text, boolean);
drop function if exists public.billing_set_auto_credits(uuid, boolean);
alter table public.wallets drop column if exists media_auto_updated_at;
alter table public.wallets drop column if exists media_auto_credits;
