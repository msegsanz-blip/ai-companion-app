#!/usr/bin/env bash
# Pruebas reales de la base de datos: migra una base limpia y ejecuta los tests SQL y de concurrencia.
# Requiere un PostgreSQL local (PGHOST/PGPORT/PGUSER). No usa ningún servicio externo.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
"$DIR/run-migrations.sh" kascai_test >/dev/null
for t in accounts billing limits locked-media payments single-use-keys hold-expiry late-settlement account-deletion multi-partner storage-writes media-provenance voice-billing bloque-c-checks memory-d1 compat-0023-deployed partner-identity plans-quotas email-outbox auto-credits locked-offers; do psql -X -q -d kascai_test -f "$DIR/$t.test.sql" 2>&1; done | sed -n 's/^psql:[^ ]* WARNING:  //p; s/^WARNING:  //p; /ERROR/p'
"$DIR/concurrency.test.sh" kascai_test
"$DIR/expiry-concurrency.test.sh" kascai_test
"$DIR/partners-concurrency.test.sh" kascai_test
"$DIR/provenance-concurrency.test.sh" kascai_test
"$DIR/voice-concurrency.test.sh" kascai_test
"$DIR/memory-concurrency.test.sh" kascai_test
"$DIR/quotas-concurrency.test.sh" kascai_test
"$DIR/email-concurrency.test.sh" kascai_test
"$DIR/provenance-backfill.test.sh"
"$DIR/rollback-0021-0020.test.sh"
"$DIR/rollback-0022.test.sh"
"$DIR/rollback-0023.test.sh"
"$DIR/rollback-0024.test.sh"
"$DIR/migration-0022-data.test.sh"
"$DIR/backfill.test.sh"
"$DIR/multi-partner-migration.test.sh"
"$DIR/migration-0025.test.sh"
"$DIR/rollback-0026.test.sh"
"$DIR/email-dispatch-cron.test.sh"
"$DIR/migration-0029.test.sh"
"$DIR/migration-0030.test.sh"
