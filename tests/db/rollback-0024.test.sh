#!/usr/bin/env bash
# Migración 0024 sobre datos existentes y su reversión SEGURA (supabase/rollback/0024_rollback.sql): esquema hasta 0023
# con parejas y conversaciones → 0024 (todo se conserva, identidad null = sin indicar, firmas anteriores en uso) →
# reversión. Las funciones vuelven a ser idénticas a las de 0023, la columna identity y sus datos se CONSERVAN, el resto
# de datos (voz, retrato, mensajes) queda intacto y volver a aplicar 0024 recupera todo.
set -euo pipefail
DB=kascai_rollback24
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PGOPTIONS="-c client_min_messages=warning"
T=$(mktemp -d); trap 'rm -rf $T; psql -q -d postgres -c "drop database if exists $DB" >/dev/null 2>&1 || true' EXIT
sql() { psql -X -t -A -v ON_ERROR_STOP=1 -d $DB -c "$1"; }
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/tests/db/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do case "$(basename "$f")" in 0024_*) continue ;; esac; [ "$((10#$(basename "$f" | cut -c1-4)))" -le 24 ] || continue; psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f"; done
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
# Diferencias permitidas: solo la columna identity y su restricción (se conservan a propósito).
EXTRA=$(diff $T/before.schema $T/after.schema | grep '^[<>]' | grep -v 'identity' || true)
[ -z "$EXTRA" ] && [ "$(diff $T/before.schema $T/after.schema | grep -c '^<' || true)" = "0" ] \
  && echo "PASS: reversión segura de 0024: esquema igual al de 0023 salvo la columna identity conservada" \
  || { diff $T/before.schema $T/after.schema | head -20; echo "FAIL: reversión de 0024: el esquema difiere"; exit 1; }
[ "$(sql "select identity from public.characters where id = '$C'")" = "woman" ] \
  && echo "PASS: reversión segura de 0024: la identidad elegida se conserva (no se borra ningún dato)" \
  || { echo "FAIL: reversión de 0024: se perdió la identidad"; exit 1; }
[ "$(sql "select public.partner_create('$U', 'a4a4a4a4-c001-4a4a-8a4a-a4a4a4a4a4a4', 'Ana', 'Mujer rubia de pelo corto', 30, 'a.webp', 'f-calida')")" != "" ] \
  && [ "$(sql "select public.partner_update('$U', '$C', 'Nora B', null, null)")" = "ok" ] \
  && [ "$(sql "select identity from public.characters where id = '$C'")" = "woman" ] \
  && echo "PASS: tras la reversión, las firmas anteriores (código desplegado) funcionan y no tocan la identidad" \
  || { echo "FAIL: firmas anteriores tras la reversión"; exit 1; }
sql "update public.characters set name = 'Nora' where id = '$C'" >/dev/null
[ "$(sql "$ROW")" = "$BEFORE" ] && [ "$(sql "select count(*) from public.messages")" = "50" ] \
  && echo "PASS: reversión de 0024: pareja (voz, retrato) y sus 50 mensajes se conservan" \
  || { echo "FAIL: reversión de 0024: datos alterados"; exit 1; }
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/migrations/0024_partner_identity.sql"
[ "$(sql "select public.partner_update('$U', '$C', null, null, null, 'man')")" = "ok" ] && [ "$(sql "select identity from public.characters where id = '$C'")" = "man" ] \
  && echo "PASS: volver a aplicar 0024 tras la reversión recupera la funcionalidad con los datos intactos" \
  || { echo "FAIL: reaplicar 0024 tras la reversión"; exit 1; }
