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
