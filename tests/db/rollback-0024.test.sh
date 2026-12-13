#!/usr/bin/env bash
# Migración 0024 sobre datos existentes y su reversión (supabase/rollback/0024_rollback.sql): esquema hasta 0023 con
# parejas y conversaciones → 0024 (todo se conserva, identidad null = sin indicar, firmas anteriores en uso) → reversión.
# El esquema debe quedar idéntico al de 0023 y los datos (voz, retrato, mensajes) intactos.
set -euo pipefail
DB=kascai_rollback24
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PGOPTIONS="-c client_min_messages=warning"
T=$(mktemp -d); trap 'rm -rf $T; psql -q -d postgres -c "drop database if exists $DB" >/dev/null 2>&1 || true' EXIT
sql() { psql -X -t -A -v ON_ERROR_STOP=1 -d $DB -c "$1"; }
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/tests/db/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do case "$(basename "$f")" in 0024_*) continue ;; esac; psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f"; done
U=a4a4a4a4-7b00-4a4a-8a4a-a4a4a4a4a4a4
C=a4a4a4a4-c000-4a4a-8a4a-a4a4a4a4a4a4
sql "insert into auth.users (id, email) values ('$U', 'rb24@test.local'); select public.billing_ensure_user('$U')" >/dev/null
[ "$(sql "select public.partner_create('$U', '$C', 'Nora', 'Mujer morena de pelo largo', 35, 'n.webp', 'f-serena')")" = "created" ] || { echo "FAIL: alta previa"; exit 1; }
sql "insert into public.messages (conversation_id, role, kind, content) select v.id, 'user', 'text', 'mensaje ' || i from public.conversations v, generate_series(1, 50) i where v.character_id = '$C'" >/dev/null
pg_dump -s -d $DB | grep -v '^--' | grep -Ev '^.(un)?restrict ' | sed '/^$/d' > $T/before.schema
ROW="select name || '|' || appearance || '|' || age || '|' || portrait_path || '|' || voice_id || '|' || active from public.characters where id = '$C'"
BEFORE=$(sql "$ROW")
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/migrations/0024_partner_identity.sql"
[ "$(sql "$ROW")" = "$BEFORE" ] && [ "$(sql "select identity is null from public.characters where id = '$C'")" = "t" ] \
  && echo "PASS: 0024 sobre parejas existentes: voz, retrato y datos intactos; identidad sin indicar (null), sin deducir" \
  || { echo "FAIL: 0024 alteró una pareja existente"; exit 1; }
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/migrations/0024_partner_identity.sql"
echo "PASS: 0024 es idempotente (aplicarla dos veces no falla)"
[ "$(sql "select public.partner_update('$U', '$C', null, null, null, 'woman')")" = "ok" ] || { echo "FAIL: edición con identidad"; exit 1; }
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/rollback/0024_rollback.sql"
pg_dump -s -d $DB | grep -v '^--' | grep -Ev '^.(un)?restrict ' | sed '/^$/d' > $T/after.schema
diff -q $T/before.schema $T/after.schema >/dev/null && echo "PASS: reversión de 0024: esquema idéntico al de 0023" \
  || { diff $T/before.schema $T/after.schema | head -20; echo "FAIL: reversión de 0024: el esquema difiere"; exit 1; }
[ "$(sql "$ROW")" = "$BEFORE" ] && [ "$(sql "select count(*) from public.messages")" = "50" ] \
  && echo "PASS: reversión de 0024: pareja (voz, retrato) y sus 50 mensajes se conservan" \
  || { echo "FAIL: reversión de 0024: datos alterados"; exit 1; }
