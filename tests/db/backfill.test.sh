#!/usr/bin/env bash
# Prueba real: un usuario que existía ANTES de las migraciones recibe su perfil (0012) sin perder datos.
set -euo pipefail
DB=kascai_backfill
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PGOPTIONS="-c client_min_messages=warning"
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/tests/db/supabase-stub.sql"
psql -q -v ON_ERROR_STOP=1 -d $DB -c "insert into auth.users (id, email, raw_app_meta_data) values ('88888888-8888-4888-8888-888888888888', 'previo@test.local', '{\"providers\":[\"email\"]}')"
for f in "$ROOT"/supabase/migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f"; done
R=$(psql -X -t -A -d $DB -c "select email || '|' || array_to_string(auth_providers, ',') from public.profiles where id = '88888888-8888-4888-8888-888888888888'")
[ "$R" = "previo@test.local|email" ] && echo "PASS: usuario previo a las migraciones conserva su cuenta y recibe su perfil" || { echo "FAIL: backfill ($R)"; exit 1; }
psql -q -d postgres -c "drop database $DB"
