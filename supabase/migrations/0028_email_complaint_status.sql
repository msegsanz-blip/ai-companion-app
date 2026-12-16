-- 0028 · Correos: una queja (email.complained de Resend) ya no se registra como rebote.
--
-- Antes, «complained» ponía status = 'bounced' (y pisaba un 'delivered'). Una queja significa que el correo SÍ se
-- entregó y el destinatario lo marcó como spam: el estado de entrega se conserva y la queja queda en last_error.
-- Solo cambia email_provider_event; sin cambios de tablas ni de datos.
create or replace function public.email_provider_event(p_message_id text, p_event text)
returns text language plpgsql security definer set search_path = public as $$
begin
  if p_event not in ('delivered', 'bounced', 'complained') then raise exception 'invalid_event'; end if;
  update public.email_outbox
     set status = case
                    when p_event = 'bounced' then 'bounced'
                    when p_event = 'delivered' then 'delivered'
                    else status  -- complained: se conserva accepted / delivered
                  end,
         delivered_at = case when p_event = 'delivered' then coalesce(delivered_at, now()) else delivered_at end,
         last_error = case when p_event = 'delivered' then last_error else p_event end,
         updated_at = now()
   where provider_message_id = p_message_id
     and status in ('accepted', 'delivered', 'bounced')
     -- «entregado» no deshace un rebote ya registrado; una queja no cambia un rebote.
     and not (p_event = 'delivered' and status = 'bounced')
     and not (p_event = 'complained' and status = 'bounced');
  return case when found then 'updated' else 'not_found' end;
end $$;

revoke execute on function public.email_provider_event(text, text) from public, anon, authenticated;
grant execute on function public.email_provider_event(text, text) to service_role;
