#!/usr/bin/env bash
# Crea una base de datos limpia, aplica la imitación de Supabase y TODAS las migraciones en orden.
# Uso: tests/db/run-migrations.sh <nombre_bd>   (variables PGHOST/PGPORT/PGUSER del clúster de pruebas)
set -euo pipefail
DB="${1:-kascai_test}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PGOPTIONS="-c client_min_messages=warning" psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/tests/db/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
  PGOPTIONS="-c client_min_messages=warning" psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$f" || { echo "FALLO en $f"; exit 1; }
done
echo "migraciones aplicadas: $(ls "$ROOT"/supabase/migrations/*.sql | wc -l)"
