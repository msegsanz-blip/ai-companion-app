-- Pruebas reales (PostgreSQL) de cuentas, RLS, prueba gratuita, monedero, prestaciones y desbloqueos.
-- Se ejecutan sobre una base recién migrada: tests/db/run-tests.sh
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise warning 'PASS: %', label;
end $$;
create or replace function pg_temp.denied(stmt text, label text) returns void language plpgsql as $$
declare n integer;
begin
  execute stmt;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: % (% filas modificadas)', label, n; end if;
  raise warning 'PASS: % (0 filas)', label;
exception when insufficient_privilege then raise warning 'PASS: % (sin permiso)', label;
end $$;
grant execute on function pg_temp.denied(text, text) to authenticated;

-- Usuarios de prueba (el disparador crea sus perfiles).
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'a@test.local', now(), '{"providers":["email"]}'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'b@test.local', now(), '{"providers":["google"]}'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'c@test.local', now(), '{"providers":["email"]}'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'admin@test.local', now(), '{"providers":["email"]}');
insert into public.admins (user_id) values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd');

/* ---------------------------------------------------------------- Cuentas */
select pg_temp.ok((select email = 'a@test.local' and auth_providers = '{email}' from public.profiles where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'perfil creado con correo y proveedor');
update auth.users set raw_app_meta_data = '{"providers":["email","google"]}' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
select pg_temp.ok((select auth_providers = '{email,google}' from public.profiles where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'vincular Google a la misma cuenta actualiza los proveedores (sin cuenta duplicada)');
select pg_temp.ok((select count(*) from public.profiles) = (select count(*) from auth.users), 'un perfil por usuario');

set role authenticated; set request.jwt.claim.sub = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
select pg_temp.ok((select count(*) = 1 from public.profiles), 'RLS: el usuario solo ve su perfil');
select pg_temp.denied($sql$update public.profiles set is_banned = false, age_verified_at = now()$sql$, 'RLS: el usuario no puede modificar campos sensibles de su perfil');
select public.record_age_verification('self_declaration');
reset role;
select pg_temp.ok((select age_verified_at is not null from public.profiles where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'verificación de edad ligada a la cuenta mediante función controlada');

set role authenticated; set request.jwt.claim.sub = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
do $$ begin
  perform public.billing_grant_purchase('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'x', 'hack', 'pack_50', 5000, 'EUR');
  raise exception 'FAIL: el navegador pudo ejecutar una función de cobro';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede ejecutar funciones de créditos (sin permiso)';
end $$;
do $$ begin
  insert into public.wallets (user_id, balance) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 9999);
  raise exception 'FAIL: el navegador pudo crearse saldo';
exception when insufficient_privilege then raise warning 'PASS: el navegador no puede escribir su saldo (RLS)';
end $$;
reset role;

/* --------------------------------------------------------- Prueba gratuita */
create temp table r (step text, outcome text, hold uuid, source text, credits int, locked boolean);
grant all on r to authenticated;
insert into r select 'A1', * from public.billing_reserve('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'photo', 'a-photo-0001');
select pg_temp.ok((select outcome = 'reserved' and source = 'trial_visible' and not locked from r where step = 'A1'), 'primera foto: gratuita y visible');
select public.billing_capture('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select hold from r where step = 'A1'));
insert into r select 'A2', * from public.billing_reserve('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'photo', 'a-photo-0002');
select pg_temp.ok((select outcome = 'reserved' and source = 'trial_blurred' and locked from r where step = 'A2'), 'segunda foto: generada difuminada (bloqueada)');
insert into r select 'A2b', * from public.billing_reserve('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'photo', 'a-photo-0002');
select pg_temp.ok((select r2.outcome = 'in_progress' and r2.hold = r1.hold from r r1, r r2 where r1.step = 'A2' and r2.step = 'A2b'), 'reintento con la misma clave en curso: misma reserva, sin consumir otra ni autorizar otra generación');
insert into r select 'A3', * from public.billing_reserve('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'photo', 'a-photo-0003');
insert into r select 'A4', * from public.billing_reserve('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'photo', 'a-photo-0004');
insert into r select 'A5', * from public.billing_reserve('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'photo', 'a-photo-0005');
select pg_temp.ok((select outcome = 'limit_reached' and hold is null from r where step = 'A5'), 'tras 1 visible + 3 difuminadas: límite alcanzado y no se genera más');
select public.billing_release('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select hold from r where step = 'A4'));
select pg_temp.ok((select blurred_photos_used = 2 from public.trial_state where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'generación fallida: se devuelve el uso de la prueba');
select pg_temp.ok((select public.billing_release('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select hold from r where step = 'A4')) = 'released'
                   and (select blurred_photos_used = 2 from public.trial_state where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')), 'liberar dos veces no devuelve dos veces');
delete from public.characters where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
select pg_temp.ok((select visible_photos_used = 1 from public.trial_state where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'la prueba es por cuenta: no se reinicia al borrar o crear pareja');
insert into r select 'A6', * from public.billing_reserve('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'video_5s', 'a-video-0001');
select pg_temp.ok((select outcome = 'insufficient_credits' and credits = 5 from r where step = 'A6'), 'vídeo sin plan ni créditos: no disponible y se informa del coste (5)');

/* -------------------------------------------------------------- Créditos */
select pg_temp.ok(public.billing_grant_purchase('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'sandbox', 'pay_001', 'pack_10', 1000, 'eur') = 'granted', 'compra de 50 créditos');
select pg_temp.ok(public.billing_grant_purchase('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'sandbox', 'pay_001', 'pack_10', 1000, 'eur') = 'duplicate', 'webhook repetido: no se abonan dos veces');
do $$ begin perform public.billing_grant_purchase('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'sandbox', 'pay_002', 'pack_50', 100, 'EUR'); raise exception 'FAIL: importe incorrecto aceptado';
exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise warning 'PASS: importe que no coincide con el pack: rechazado'; end $$;
select pg_temp.ok((select balance = 50 from public.wallets where user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 'saldo = 50');

-- B sin plan: su primera foto es gratuita; la segunda, con créditos, exige confirmación.
insert into r select 'B1', * from public.billing_reserve('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'photo', 'b-photo-0001');
select public.billing_capture('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', (select hold from r where step = 'B1'));
insert into r select 'B2', * from public.billing_reserve('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'photo', 'b-photo-0002');
select pg_temp.ok((select outcome = 'confirmation_required' and credits = 1 and hold is null from r where step = 'B2'), 'con créditos: se pide confirmar el coste antes de consumir');
insert into r select 'B3', * from public.billing_reserve('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'photo', 'b-photo-0002', true);
select pg_temp.ok((select outcome = 'reserved' and source = 'credits' and not locked from r where step = 'B3')
                  and (select balance = 50 and reserved = 1 from public.wallets where user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 'confirmado: 1 crédito reservado, aún no cobrado');
select public.billing_capture('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', (select hold from r where step = 'B3'));
select public.billing_capture('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', (select hold from r where step = 'B3'));
select pg_temp.ok((select balance = 49 and reserved = 0 from public.wallets where user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 'entregado: se cobra 1 crédito una sola vez (doble confirmación sin efecto)');
select pg_temp.ok(public.billing_release('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', (select hold from r where step = 'B3')) = 'captured', 'no se puede liberar lo ya entregado');
insert into r select 'B4', * from public.billing_reserve('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'video_5s', 'b-video-0001', true);
select public.billing_release('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', (select hold from r where step = 'B4'));
select pg_temp.ok((select balance = 49 and reserved = 0 from public.wallets where user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 'vídeo fallido: no se cobra (reserva de 5 liberada)');
insert into r select 'B5', * from public.billing_reserve('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'video_10s', 'b-video-0002', true);
select pg_temp.ok((select outcome = 'unavailable' from r where step = 'B5'), 'vídeo de 10 s inactivo: no se ofrece');
do $$ begin update public.wallets set balance = -1 where user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; raise exception 'FAIL: saldo negativo';
exception when check_violation then raise warning 'PASS: la base de datos impide el saldo negativo'; end $$;

/* --------------------------------------------------------------- Planes */
update public.plans set active = true;
insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'premium', 'active', now() - interval '1 day', now() + interval '29 days');
insert into r select 'P1', * from public.billing_reserve('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'audio', 'b-audio-0001');
select pg_temp.ok((select outcome = 'reserved' and source = 'plan' and credits = 0 from r where step = 'P1'), 'Premium: el audio consume primero la prestación del plan, no créditos');
do $$ declare i int; begin
  for i in 1..5 loop perform public.billing_reserve('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'video_5s', 'b-pv-000' || i); end loop;
end $$;
insert into r select 'P2', * from public.billing_reserve('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'video_5s', 'b-pv-0006');
select pg_temp.ok((select outcome = 'confirmation_required' and credits = 5 from r where step = 'P2'), 'Premium: agotados los 5 vídeos, se ofrecen créditos con confirmación');
select pg_temp.ok((select used = 5 from public.usage_counters where user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' and kind = 'video'), 'contador mensual de vídeos = 5');
select pg_temp.ok((select balance = 49 from public.wallets where user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 'los créditos comprados se conservan mientras hay prestación del plan');
update public.subscriptions set current_period_end = now() - interval '1 second' where user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
insert into r select 'P3', * from public.billing_reserve('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'audio', 'b-audio-0002');
select pg_temp.ok((select outcome = 'confirmation_required' from r where step = 'P3'), 'suscripción vencida: sin prestación, solo créditos');

/* -------------------------------------------------------------- Desbloqueos */
insert into public.media_items (id, user_id, kind, original_path, preview_path, locked)
values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'photo', 'a/x.webp', 'a/x.blur.webp', true);
select pg_temp.ok((select outcome = 'insufficient_credits' and credits = 1 from public.billing_unlock('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')), 'desbloquear sin saldo: se informa del coste');
select public.billing_grant_purchase('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'sandbox', 'pay_a1', 'pack_10', 1000, 'EUR');
select pg_temp.ok((select outcome = 'confirmation_required' from public.billing_unlock('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')), 'desbloquear: exige confirmar el coste');
select pg_temp.ok((select outcome = 'unlocked' and credits = 1 from public.billing_unlock('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', true)), 'desbloqueada con 1 crédito');
select pg_temp.ok((select outcome = 'already_unlocked' from public.billing_unlock('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', true))
                  and (select balance = 49 from public.wallets where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'desbloquear otra vez no vuelve a cobrar');
select pg_temp.ok((select original_path = 'a/x.webp' and not locked from public.media_items where id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'), 'se desbloquea el archivo original exacto (no se regenera)');
select pg_temp.ok((select outcome = 'not_found' from public.billing_unlock('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', true)), 'un usuario no puede desbloquear contenido de otro');

/* -------------------------------------------------------- Aislamiento y auditoría */
set role authenticated; set request.jwt.claim.sub = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
select pg_temp.ok((select count(*) = 1 from public.wallets), 'RLS: el usuario solo ve su monedero');
select pg_temp.ok((select count(*) = 0 from public.wallet_ledger where user_id <> 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'RLS: el usuario no ve movimientos ajenos');
do $$ declare n int; begin
  select count(*) into n from public.admins;
  if n <> 0 then raise exception 'FAIL: la lista de administradores es visible'; end if;
  raise warning 'PASS: la lista de administradores no es visible (0 filas)';
exception when insufficient_privilege then raise warning 'PASS: la lista de administradores no es visible (sin permiso)';
end $$;
select pg_temp.ok((select count(*) = 2 from public.plans), 'catálogo de planes visible para el usuario');
reset role;
set role anon;
select pg_temp.ok((select count(*) = 3 from public.credit_packs), 'catálogo de packs visible en la landing (anónimo)');
do $$ declare n int; begin
  select count(*) into n from public.wallets;
  if n <> 0 then raise exception 'FAIL: un anónimo ve monederos'; end if;
  raise warning 'PASS: anónimo: sin acceso a monederos (0 filas)';
exception when insufficient_privilege then raise warning 'PASS: anónimo: sin acceso a monederos (sin permiso)';
end $$;
reset role;
do $$ begin perform public.billing_admin_adjust('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 100, 'intento no autorizado');
  raise exception 'FAIL: ajuste por un no administrador';
exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise warning 'PASS: solo un administrador puede ajustar saldos'; end $$;
select pg_temp.ok(public.billing_admin_adjust('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 10, 'compensación por incidencia') = 'adjusted', 'ajuste de administrador aplicado');
select pg_temp.ok((select count(*) = 1 and bool_and(admin_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd') from public.admin_audit), 'ajuste registrado en auditoría con el administrador');
select pg_temp.ok(not exists (
  select 1 from public.wallets w
   where w.balance <> coalesce((select sum(balance_delta) from public.wallet_ledger l where l.user_id = w.user_id), 0)
      or w.reserved <> coalesce((select sum(reserved_delta) from public.wallet_ledger l where l.user_id = w.user_id), 0)),
  'conciliación: el saldo y lo reservado coinciden con la suma del libro de movimientos');
