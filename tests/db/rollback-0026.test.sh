#!/usr/bin/env bash
# Reversión de 0026 (tras la de 0027) en una base aparte: deja la base sin la cola ni sus funciones y volver a aplicar 0026 es seguro.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DB=kascai_rollback_0026
"$ROOT/tests/db/run-migrations.sh" "$DB" >/dev/null
q() { psql -X -q -t -A -d "$DB" -c "$1"; }
q "insert into auth.users (id, email) values ('ed000000-0000-4000-8000-000000000001', 'rb@test.local')" >/dev/null
q "select public.email_enqueue('welcome', 'ed000000-0000-4000-8000-000000000001', 'welcome:rb')" >/dev/null
# Orden inverso: primero 0027 (planificador), después 0026.
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/supabase/rollback/0027_rollback.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/supabase/rollback/0026_rollback.sql" >/dev/null
[ "$(q "select count(*) from pg_proc where proname like 'email\_%'")" = 0 ] && [ "$(q "select to_regclass('public.email_outbox') is null")" = t ] \
  && echo "PASS: reversión de 0026: sin tabla ni funciones de correo" || { echo "FAIL: reversión de 0026 incompleta"; exit 1; }
[ "$(q "select count(*) from auth.users where id = 'ed000000-0000-4000-8000-000000000001'")" = 1 ] && echo "PASS: reversión de 0026: no toca otros datos" || { echo "FAIL: reversión borró otros datos"; exit 1; }
PGOPTIONS="-c client_min_messages=warning" psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/supabase/migrations/0026_email_outbox.sql" >/dev/null
[ "$(q "select public.email_enqueue('welcome', 'ed000000-0000-4000-8000-000000000001', 'welcome:rb')")" = queued ] && echo "PASS: volver a aplicar 0026 tras la reversión funciona" || { echo "FAIL: reaplicar 0026"; exit 1; }
psql -X -q -d postgres -c "drop database $DB" >/dev/null
