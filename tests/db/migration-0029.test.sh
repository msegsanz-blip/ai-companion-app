#!/usr/bin/env bash
# 0029 sobre datos existentes: quien tenía la voz autorizada (0022) la conserva SOLO para voz; nadie gana permisos;
# el código anterior (billing_reserve) se comporta igual; y la reversión deja el esquema idéntico al de 0028.
set -euo pipefail
DB=kascai_m29
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PGOPTIONS="-c client_min_messages=warning"
T=$(mktemp -d); trap 'rm -rf $T; psql -q -d postgres -c "drop database if exists $DB" >/dev/null 2>&1 || true' EXIT
sql() { psql -X -t -A -v ON_ERROR_STOP=1 -d $DB -c "$1"; }
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/tests/db/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do [ "$((10#$(basename "$f" | cut -c1-4)))" -le 28 ] || continue; psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f"; done
V=f1f1f1f1-0029-4f1f-8f1f-f1f1f1f1f1f1; O=f2f2f2f2-0029-4f2f-8f2f-f2f2f2f2f2f2
sql "insert into auth.users (id, email) values ('$V', 'm29v@test.local'), ('$O', 'm29o@test.local');
     select public.billing_ensure_user('$V'); select public.billing_ensure_user('$O');
     select public.billing_log('$V', 'purchase', 8, 0, 'saldo'); select public.billing_log('$O', 'purchase', 8, 0, 'saldo');
     select public.billing_set_voice_auto('$V', true)" >/dev/null
pg_dump -s -d $DB | grep -v '^--' | grep -Ev '^.(un)?restrict ' | sed '/^$/d' > $T/before.schema
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/migrations/0029_auto_credits.sql"
[ "$(sql "select media_auto_credits || '/' || voice_auto_credits from public.wallets where user_id = '$V'")" = "false/true" ] \
  && echo "PASS: 0029: el permiso de voz existente se conserva solo para voz (general desactivada)" || { echo "FAIL: permiso de voz alterado"; exit 1; }
[ "$(sql "select count(*) from public.wallets where media_auto_credits")" = "0" ] \
  && echo "PASS: 0029: nadie obtiene la autorización general sin consentimiento" || { echo "FAIL: autorizaciones ampliadas"; exit 1; }
[ "$(sql "select outcome from public.billing_reserve('$V', 'video_5s', 'm29-old-code-1', false)")" = "confirmation_required" ] \
  && echo "PASS: 0029: el código anterior (billing_reserve sin confirmar) sigue pidiendo confirmación" || { echo "FAIL: billing_reserve cambió"; exit 1; }
[ "$(sql "select outcome from public.billing_reserve_media('$O', 'video_5s', 'm29-new-1')")" = "confirmation_required" ] \
  && echo "PASS: 0029: un usuario existente sin permisos sigue confirmando" || { echo "FAIL"; exit 1; }
sql "select public.billing_set_auto_credits('$O', true)" >/dev/null
H=$(sql "select hold_id from public.billing_reserve_media('$O', 'video_5s', 'm29-new-2')")
[ -n "$H" ] || { echo "FAIL: con la general no reservó"; exit 1; }
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/rollback/0029_rollback.sql"
pg_dump -s -d $DB | grep -v '^--' | grep -Ev '^.(un)?restrict ' | sed '/^$/d' > $T/after.schema
diff -q $T/before.schema $T/after.schema >/dev/null && echo "PASS: reversión de 0029: esquema idéntico al de 0028" \
  || { diff $T/before.schema $T/after.schema | head -20; echo "FAIL: reversión de 0029: el esquema difiere"; exit 1; }
[ "$(sql "select balance || '/' || reserved from public.wallets where user_id = '$O'")" = "8/5" ] && [ "$(sql "select voice_auto_credits from public.wallets where user_id = '$V'")" = "t" ] \
  && echo "PASS: reversión de 0029: saldos, reserva abierta y permiso de voz intactos" || { echo "FAIL: datos alterados por la reversión"; exit 1; }
