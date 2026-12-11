-- REVERSIÓN de 0021 y 0020 (NO es una migración: no se aplica automáticamente).
-- Uso solo con autorización, en una transacción, y DESPUÉS de volver a desplegar un código anterior a 275cc0a
-- (con 275cc0a desplegado y sin 0021, los vídeos fallan cerrados con 503).
-- Efecto en datos: borra los registros de procedencia (se regeneran con scripts/backfill-media-provenance.mjs).
-- No toca archivos de Storage ni otras tablas. Restaura las políticas de 0002 y account_residue de 0018.
begin;

-- 0021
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
revoke execute on function public.account_residue(uuid) from public, anon, authenticated;
grant execute on function public.account_residue(uuid) to service_role;
drop function if exists public.media_provenance_settle(uuid, uuid, text, text);
drop function if exists public.media_provenance_claim(uuid, uuid, text);
drop function if exists public.media_provenance_for_video(uuid, uuid, uuid[], uuid[]);
drop table if exists public.media_provenance;

-- 0020: vuelve a permitir que el usuario suba y borre en su carpeta (estado inseguro anterior).
drop policy if exists "media: insert own" on storage.objects;
drop policy if exists "media: delete own" on storage.objects;
create policy "media: insert own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "media: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

delete from supabase_migrations.schema_migrations where version in ('0020', '0021');
commit;
