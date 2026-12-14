#!/usr/bin/env bash
# Prueba real de la reversión supabase/rollback/0021_0020_rollback.sql: esquema hasta 0019 → 0020 + 0021 (con registros)
# → reversión. El esquema (tablas, funciones, permisos y políticas de Storage) debe quedar idéntico al de 0019 y los
# datos previos intactos.
set -euo pipefail
DB=kascai_rollback
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PGOPTIONS="-c client_min_messages=warning"
T=$(mktemp -d); trap 'rm -rf $T; psql -q -d postgres -c "drop database if exists $DB" >/dev/null 2>&1 || true' EXIT
sql() { psql -X -t -A -v ON_ERROR_STOP=1 -d $DB -c "$1"; }
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/tests/db/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do case "$(basename "$f")" in 0020_*|0021_*) continue ;; esac; [ "$((10#$(basename "$f" | cut -c1-4)))" -le 21 ] || continue; psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f"; done
sql "create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text); insert into supabase_migrations.schema_migrations (version) values ('0019')" >/dev/null
A=a1a1a1a1-7b00-4a1a-8a1a-a1a1a1a1a1a1; P=a1a1a1a1-7b00-4000-8000-00000000000a
sql "insert into auth.users (id, email) values ('$A', 'rb@test.local')" >/dev/null
sql "select public.partner_create('$A', '$P', 'Ana', 'Descripción física de Ana', 30, '$A/$P/portrait.webp', 'f-calida')" >/dev/null
snapshot() {
  pg_dump -s -d $DB | grep -v '^--' | grep -Ev '^.(un)?restrict ' | sed '/^$/d' > "$1.schema"
  sql "select policyname||'|'||cmd||'|'||coalesce(qual,'')||'|'||coalesce(with_check,'')||'|'||array_to_string(roles, ',') from pg_policies where schemaname = 'storage' order by 1" > "$1.policies"
  sql "select (select count(*) from public.characters)||'/'||(select count(*) from public.conversations)||'/'||(select count(*) from public.profiles)||'/'||(select string_agg(version, ',' order by version) from supabase_migrations.schema_migrations)" > "$1.data"
}
snapshot $T/before
for m in 0020_storage_server_writes 0021_media_provenance; do
  psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/migrations/$m.sql"
  sql "insert into supabase_migrations.schema_migrations (version, name) values ('${m:0:4}', '${m:5}')" >/dev/null
done
sql "insert into public.media_provenance (user_id, character_id, source, bucket, path, sha256, mime, validation) values ('$A', '$P', 'portrait', 'media', '$A/$P/portrait.webp', repeat('a', 64), 'image/webp', 'pending')" >/dev/null
[ "$(sql "select count(*) from pg_policies where schemaname = 'storage' and policyname in ('media: insert own', 'media: delete own')")" = 0 ] || { echo "FAIL: 0020 no quitó las políticas"; exit 1; }
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/rollback/0021_0020_rollback.sql"
snapshot $T/after
diff $T/before.schema $T/after.schema > $T/d1 && echo "PASS: reversión: esquema idéntico al de 0019 (tablas, funciones, permisos)" || { echo "FAIL: esquema distinto"; head -40 $T/d1; exit 1; }
diff $T/before.policies $T/after.policies && echo "PASS: reversión: políticas de Storage idénticas a las de 0002 ($(wc -l < $T/after.policies) políticas)" || { echo "FAIL: políticas"; exit 1; }
diff $T/before.data $T/after.data && echo "PASS: reversión: datos previos y registro de migraciones intactos ($(cat $T/after.data))" || { echo "FAIL: datos"; exit 1; }
