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
