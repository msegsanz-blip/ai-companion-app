#!/usr/bin/env bash
# Prueba real de la reversión supabase/rollback/0022_rollback.sql: esquema hasta 0021 → 0022 (con datos de voz)
# → reversión. El esquema debe quedar idéntico al de 0021, los saldos intactos y la caducidad de 0016 funcionando.
set -euo pipefail
DB=kascai_rollback22
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PGOPTIONS="-c client_min_messages=warning"
T=$(mktemp -d); trap 'rm -rf $T; psql -q -d postgres -c "drop database if exists $DB" >/dev/null 2>&1 || true' EXIT
sql() { psql -X -t -A -v ON_ERROR_STOP=1 -d $DB -c "$1"; }
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/tests/db/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do case "$(basename "$f")" in 0022_*) continue ;; esac; [ "$((10#$(basename "$f" | cut -c1-4)))" -le 22 ] || continue; psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f"; done
U=a2a2a2a2-7b00-4a2a-8a2a-a2a2a2a2a2a2
sql "insert into auth.users (id, email) values ('$U', 'rb22@test.local'); select public.billing_ensure_user('$U'); select public.billing_log('$U', 'purchase', 7, 0, 'saldo')" >/dev/null
pg_dump -s -d $DB | grep -v '^--' | grep -Ev '^.(un)?restrict ' | sed '/^$/d' > $T/before.schema
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/migrations/0022_voice_billing.sql"
sql "select public.billing_set_voice_auto('$U', true)" >/dev/null
H=$(sql "select hold_id from public.billing_reserve_voice('$U', 100, 'rb22-voice-1')")
[ -n "$H" ] || { echo "FAIL: 0022 no reservó la nota"; exit 1; }
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/rollback/0022_rollback.sql"
pg_dump -s -d $DB | grep -v '^--' | grep -Ev '^.(un)?restrict ' | sed '/^$/d' > $T/after.schema
diff -q $T/before.schema $T/after.schema >/dev/null && echo "PASS: reversión de 0022: esquema idéntico al de 0021" \
  || { diff $T/before.schema $T/after.schema | head -20; echo "FAIL: reversión de 0022: el esquema difiere"; exit 1; }
[ "$(sql "select balance || '/' || reserved from public.wallets where user_id = '$U'")" = "7/1" ] && echo "PASS: reversión de 0022: saldo y reserva abiertos intactos (7/1)" \
  || { echo "FAIL: reversión de 0022: saldo alterado"; exit 1; }
sql "update public.generation_holds set expires_at = now() - interval '1 min' where id = '$H'" >/dev/null
[ "$(sql "select outcome from public.billing_expire_holds('$U', 10)")" = "released" ] && [ "$(sql "select balance || '/' || reserved from public.wallets where user_id = '$U'")" = "7/0" ] \
  && echo "PASS: tras la reversión, la reserva de audio abierta se cierra con la caducidad de 0016 (7/0)" \
  || { echo "FAIL: tras la reversión la reserva no se cierra"; exit 1; }
