#!/usr/bin/env bash
# Migración 0023 sobre datos existentes y su reversión (supabase/rollback/0023_rollback.sql): esquema hasta 0022 con
# conversaciones y memoria → 0023 (la memoria se conserva, columnas nuevas con valores iniciales, funciones en uso)
# → reversión. El esquema debe quedar idéntico al de 0022 y la memoria guardada intacta.
set -euo pipefail
DB=kascai_rollback23
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PGOPTIONS="-c client_min_messages=warning"
T=$(mktemp -d); trap 'rm -rf $T; psql -q -d postgres -c "drop database if exists $DB" >/dev/null 2>&1 || true' EXIT
sql() { psql -X -t -A -v ON_ERROR_STOP=1 -d $DB -c "$1"; }
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/tests/db/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do case "$(basename "$f")" in 0023_*) continue ;; esac; [ "$((10#$(basename "$f" | cut -c1-4)))" -le 23 ] || continue; psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f"; done
U=a3a3a3a3-7b00-4a3a-8a3a-a3a3a3a3a3a3
C=a3a3a3a3-c000-4a3a-8a3a-a3a3a3a3a3a3
V=a3a3a3a3-a000-4a3a-8a3a-a3a3a3a3a3a3
sql "insert into auth.users (id, email) values ('$U', 'rb23@test.local'); select public.billing_ensure_user('$U')" >/dev/null
sql "insert into public.characters (id, user_id, name, appearance, age, portrait_path) values ('$C', '$U', 'Nora', 'Mujer morena', 35, 'n.webp')" >/dev/null
sql "insert into public.conversations (id, user_id, character_id, memory) values ('$V', '$U', '$C', '[\"Se llama Leo\", \"Vive en Sevilla\"]')" >/dev/null
sql "insert into public.messages (conversation_id, role, kind, content) select '$V', case when i % 2 = 0 then 'user' else 'assistant' end, 'text', 'mensaje ' || i from generate_series(1, 300) i" >/dev/null
pg_dump -s -d $DB | grep -v '^--' | grep -Ev '^.(un)?restrict ' | sed '/^$/d' > $T/before.schema
MSGS=$(sql "select count(*) from public.messages where conversation_id = '$V'")
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/migrations/0023_memory_d1.sql"
[ "$(sql "select memory::text || '|' || memory_version || '|' || coalesce(memory_cursor::text, 'null') || '|' || memory_failures from public.conversations where id = '$V'")" = '["Se llama Leo", "Vive en Sevilla"]|0|null|0' ] \
  && echo "PASS: 0023 sobre datos existentes: memoria conservada, versión 0, sin cursor (la primera actualización usa la ventana reciente)" \
  || { echo "FAIL: 0023 alteró la memoria existente"; exit 1; }
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/migrations/0023_memory_d1.sql"
[ "$(sql "select count(*) from public.conversations where id = '$V' and memory_version = 0")" = "1" ] && echo "PASS: 0023 es idempotente (aplicarla dos veces no cambia nada)" || { echo "FAIL: 0023 no idempotente"; exit 1; }
L=$(sql "select lease from public.memory_claim('$U', '$V')")
[ "$(sql "select public.memory_save('$U', '$V', '$L', 0, '[\"Se llama Leo\", \"Vive en Sevilla\", \"Tiene un perro\"]', now())")" = "saved" ] || { echo "FAIL: 0023 no guarda"; exit 1; }
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/rollback/0023_rollback.sql"
pg_dump -s -d $DB | grep -v '^--' | grep -Ev '^.(un)?restrict ' | sed '/^$/d' > $T/after.schema
diff -q $T/before.schema $T/after.schema >/dev/null && echo "PASS: reversión de 0023: esquema idéntico al de 0022" \
  || { diff $T/before.schema $T/after.schema | head -20; echo "FAIL: reversión de 0023: el esquema difiere"; exit 1; }
[ "$(sql "select memory::text from public.conversations where id = '$V'")" = '["Se llama Leo", "Vive en Sevilla", "Tiene un perro"]' ] \
  && [ "$(sql "select count(*) from public.messages where conversation_id = '$V'")" = "$MSGS" ] \
  && echo "PASS: reversión de 0023: la memoria guardada y los $MSGS mensajes se conservan" \
  || { echo "FAIL: reversión de 0023: datos alterados"; exit 1; }
