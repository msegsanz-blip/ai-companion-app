-- Reversión de 0028: restaura email_provider_event de 0026.
create or replace function public.email_provider_event(p_message_id text, p_event text)
returns text language plpgsql security definer set search_path = public as $$
begin
  if p_event not in ('delivered', 'bounced', 'complained') then raise exception 'invalid_event'; end if;
  update public.email_outbox
     set status = case when p_event = 'delivered' then 'delivered' else 'bounced' end,
         delivered_at = case when p_event = 'delivered' then coalesce(delivered_at, now()) else delivered_at end,
         last_error = case when p_event = 'delivered' then last_error else p_event end,
         updated_at = now()
   where provider_message_id = p_message_id
     and status in ('accepted', 'delivered', 'bounced')
     -- «entregado» no deshace un rebote o queja posterior ya registrado.
     and not (p_event = 'delivered' and status = 'bounced');
  return case when found then 'updated' else 'not_found' end;
end $$;
