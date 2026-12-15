#!/usr/bin/env bash
# 0027: planificador de recuperación de correos (pg_cron + pg_net imitados; ver supabase-stub.sql). Comprueba que solo
# llama al endpoint cuando hay correos vencidos, con el secreto, sin solapes ni duplicados, respetando esperas e
# intentos; permisos; reaplicar sin duplicar la tarea; y la reversión.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DB=kascai_cron_0027
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
"$ROOT/tests/db/run-migrations.sh" "$DB" >/dev/null
q() { psql -X -q -t -A -d "$DB" -c "$1"; }
pass() { echo "PASS: $1"; }; fail() { echo "FAIL: $1"; exit 1; }
reqs() { q "select count(*) from net.http_request_queue"; }
reset() { q "update public.email_dispatch_state set last_fired_at = null"; }
U=ec270000-0000-4000-8000-000000000001
q "insert into auth.users (id, email) values ('$U', 'cron@test.local')" >/dev/null

[ "$(q "select count(*) from cron.job where jobname = 'kascai-email-dispatch' and schedule = '* * * * *' and command = 'select public.email_dispatch_tick()'")" = 1 ] \
  && pass "tarea pg_cron cada minuto registrada" || fail "tarea no registrada"
[ "$(q "select public.email_dispatch_tick()")" = idle ] && [ "$(reqs)" = 0 ] && pass "cola vacía → idle, sin petición HTTP" || fail "cola vacía"

q "select public.email_enqueue('welcome', '$U', 'welcome:$U')" >/dev/null
[ "$(q "select public.email_dispatch_tick()")" = not_configured ] && [ "$(reqs)" = 0 ] && pass "correo vencido sin secretos en Vault → not_configured, sin petición" || fail "sin configurar"

q "select vault.create_secret('https://evil.example.com/robar', 'kascai_email_dispatch_url')" >/dev/null
q "select vault.create_secret('s3cr3t-de-prueba', 'kascai_cron_secret')" >/dev/null
[ "$(q "select public.email_dispatch_tick()")" = bad_url ] && [ "$(reqs)" = 0 ] && pass "URL que no es /api/email/dispatch → bad_url, sin petición" || fail "url mala"
q "update vault.secrets set secret = 'https://kascai.com/api/email/dispatch' where name = 'kascai_email_dispatch_url'" >/dev/null

[ "$(q "select public.email_dispatch_tick()")" = fired ] && [ "$(reqs)" = 1 ] && pass "correo vencido → una petición" || fail "no disparó"
[ "$(q "select url || '|' || (headers ->> 'Authorization') || '|' || timeout_milliseconds || '|' || (headers ? 'x-vercel-protection-bypass') from net.http_request_queue")" = "https://kascai.com/api/email/dispatch|Bearer s3cr3t-de-prueba|55000|false" ] \
  && pass "GET al endpoint existente con Authorization: Bearer <CRON_SECRET> y 55 s de espera" || fail "petición incorrecta"
[ "$(q "select public.email_dispatch_tick()")" = throttled ] && [ "$(reqs)" = 1 ] && pass "segunda pasada en < 50 s → throttled (sin solapar despachos)" || fail "throttle"

reset; q "update public.email_outbox set next_attempt_at = now() + interval '40 seconds'" >/dev/null
[ "$(q "select public.email_dispatch_tick()")" = idle ] && [ "$(reqs)" = 1 ] && pass "reintento programado en el futuro (espera o Retry-After) → no adelanta nada" || fail "no respeta espera"
q "update public.email_outbox set status = 'processing', next_attempt_at = now(), locked_until = now() + interval '100 seconds'" >/dev/null
[ "$(q "select public.email_dispatch_tick()")" = idle ] && pass "correo en proceso con reserva vigente → no se toca" || fail "reserva vigente"
q "update public.email_outbox set locked_until = now() - interval '1 second'" >/dev/null
[ "$(q "select public.email_dispatch_tick()")" = fired ] && pass "reserva vencida (invocación cortada) → se recupera" || fail "reserva vencida"
for s in accepted delivered failed skipped bounced; do
  reset; q "update public.email_outbox set status = '$s', locked_until = null" >/dev/null
  [ "$(q "select public.email_dispatch_tick()")" = idle ] || fail "estado final $s"
done; pass "estados finales (aceptado, entregado, fallido por límite de intentos, descartado, rebotado) → nada"

reset; q "update public.email_outbox set status = 'pending', next_attempt_at = now()" >/dev/null
q "select vault.create_secret('bypass-de-prueba', 'kascai_vercel_bypass')" >/dev/null
q "select public.email_dispatch_tick()" >/dev/null
[ "$(q "select headers ->> 'x-vercel-protection-bypass' from net.http_request_queue order by id desc limit 1")" = bypass-de-prueba ] \
  && pass "Preview protegida: añade x-vercel-protection-bypass si existe en Vault" || fail "bypass"

# Concurrencia: 10 pasadas a la vez con trabajo vencido → una sola petición.
reset; N0=$(reqs)
for i in $(seq 1 10); do q "select public.email_dispatch_tick()" >"$T/t$i" & done; wait
F=$(cat "$T"/t* | grep -c '^fired$' || true)
[ "$F" = 1 ] && [ "$(( $(reqs) - N0 ))" = 1 ] && pass "10 pasadas simultáneas → 1 petición ($(cat "$T"/t* | sort | uniq -c | tr -s ' ' | tr '\n' ','))" || fail "concurrencia: $F disparos"

# Permisos y secretos.
for r in anon authenticated service_role; do
  out=$(psql -X -q -t -A -d "$DB" -c "set role $r; select public.email_dispatch_tick()" 2>&1 || true)
  echo "$out" | grep -q "permission denied" || fail "$r puede ejecutar el planificador"
done; pass "anon, authenticated y service_role no pueden ejecutar el planificador"
out=$(psql -X -q -t -A -d "$DB" -c "set role anon; select * from public.email_dispatch_state" 2>&1 || true)
echo "$out" | grep -q "permission denied" && pass "anon no lee el estado del planificador" || fail "estado legible por anon"
st=$(psql -X -q -t -A -d "$DB" -c "set role service_role; select public.email_dispatch_status()")
echo "$st" | grep -q '"configured": true' && ! echo "$st" | grep -q "s3cr3t" && ! echo "$st" | grep -q "bypass-de-prueba" \
  && pass "email_dispatch_status (service_role): estado sin secretos" || fail "estado: $st"

# Reaplicar 0027 no duplica la tarea ni pierde el estado.
PGOPTIONS="-c client_min_messages=warning" psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/supabase/migrations/0027_email_dispatch_cron.sql" >/dev/null
[ "$(q "select count(*) from cron.job where jobname = 'kascai-email-dispatch'")" = 1 ] && [ "$(q "select fired_count > 0 from public.email_dispatch_state")" = t ] \
  && pass "volver a aplicar 0027: una sola tarea y el estado se conserva" || fail "reaplicar"

# Reversión.
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/supabase/rollback/0027_rollback.sql" >/dev/null
[ "$(q "select count(*) from cron.job")" = 0 ] && [ "$(q "select count(*) from pg_proc where proname like 'email\_dispatch%'")" = 0 ] \
  && [ "$(q "select to_regclass('public.email_dispatch_state') is null")" = t ] && [ "$(q "select count(*) from public.email_outbox")" = 1 ] \
  && pass "reversión de 0027: sin tarea ni funciones; la cola (0026) intacta" || fail "reversión"
PGOPTIONS="-c client_min_messages=warning" psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/supabase/migrations/0027_email_dispatch_cron.sql" >/dev/null \
  && [ "$(q "select count(*) from cron.job")" = 1 ] && pass "volver a aplicar 0027 tras la reversión funciona" || fail "reaplicar tras reversión"
psql -X -q -d postgres -c "drop database $DB" >/dev/null
