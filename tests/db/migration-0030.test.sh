#!/usr/bin/env bash
# 0030: dos dispositivos pulsan «Desbloquear» a la vez (una sola reserva y un solo cargo); 0030 no altera datos
# existentes; el código anterior (billing_reserve, billing_reserve_voice) sigue igual; la reversión deja el esquema de 0029.
set -euo pipefail
DB=kascai_m30
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PGOPTIONS="-c client_min_messages=warning"
T=$(mktemp -d); trap 'rm -rf $T; psql -q -d postgres -c "drop database if exists $DB" >/dev/null 2>&1 || true' EXIT
sql() { psql -X -q -t -A -v ON_ERROR_STOP=1 -d $DB -c "$1"; }
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/tests/db/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do [ "$((10#$(basename "$f" | cut -c1-4)))" -le 29 ] || continue; psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f"; done
U=a3a3a3a3-0030-4a3a-8a3a-a3a3a3a3a3a3
sql "insert into auth.users (id, email) values ('$U', 'm30@test.local'); select public.billing_ensure_user('$U');
     select public.billing_log('$U', 'purchase', 7, 0, 'saldo'); select public.billing_set_voice_auto('$U', true);" >/dev/null
C=$(sql "insert into public.characters (user_id, name, appearance, portrait_path) values ('$U', 'Ana', 'Mujer de pelo castaño', '$U/p.webp') returning id")
CV=$(sql "insert into public.conversations (user_id, character_id) values ('$U', '$C') returning id")
sql "insert into public.messages (conversation_id, role, kind, content, status) values ('$CV', 'assistant', 'text', 'hola', 'ready')" >/dev/null
BEFORE=$(sql "select md5(string_agg(t::text, '|' order by t::text)) from (select id, status, kind, content from public.messages union all select user_id, balance::text, reserved::text, voice_auto_credits::text from public.wallets) t")
pg_dump -s -d $DB | grep -v '^--' | grep -Ev '^.(un)?restrict ' | sed '/^$/d' > $T/before.schema
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/migrations/0030_locked_offers.sql"
AFTER=$(sql "select md5(string_agg(t::text, '|' order by t::text)) from (select id, status, kind, content from public.messages union all select user_id, balance::text, reserved::text, voice_auto_credits::text from public.wallets) t")
[ "$BEFORE" = "$AFTER" ] && echo "PASS: 0030 no modifica mensajes, saldos ni permisos existentes" || { echo "FAIL: datos alterados"; exit 1; }
[ "$(sql "select outcome from public.billing_reserve_voice('$U', 50, 'm30-old-voice', null)")" = "reserved" ] \
  && echo "PASS: el código anterior (billing_reserve_voice con su permiso) se comporta igual" || { echo "FAIL: billing_reserve_voice cambió"; exit 1; }
sql "select public.billing_release('$U', id) from public.generation_holds where idempotency_key = 'm30-old-voice'" >/dev/null
M=$(sql "insert into public.messages (conversation_id, role, kind, content, status) values ('$CV', 'assistant', 'video', '', 'locked') returning id")
O=$(sql "select public.offer_create('$U', '$C', '$M', 'video_5s', 'saludando')")
# Dos dispositivos a la vez: el primero retiene la fila 1 s dentro de su transacción; el segundo espera y ve la reserva.
psql -X -t -A -d $DB -c "begin; select outcome from public.offer_begin('$U', '$O', true); select pg_sleep(1); commit;" > $T/a & PA=$!
sleep 0.2
psql -X -t -A -d $DB -c "select outcome from public.offer_begin('$U', '$O', true);" > $T/b & PB=$!
wait $PA $PB
OUTS="$(grep -E 'reserved|in_progress' $T/a $T/b | sed 's/.*://' | sort | tr '\n' ' ')"
[ "$OUTS" = "in_progress reserved " ] && [ "$(sql "select count(*) from public.generation_holds where idempotency_key like 'offer-%'")" = "1" ] \
  && [ "$(sql "select balance || '/' || reserved from public.wallets where user_id = '$U'")" = "7/5" ] \
  && echo "PASS: dos dispositivos a la vez: una sola reserva de 5 créditos (reserved + in_progress)" || { echo "FAIL: concurrencia [$OUTS]"; exit 1; }
sql "select public.billing_release('$U', id) from public.generation_holds where idempotency_key like 'offer-%'; select public.offer_settle('$U', '$O', false)" >/dev/null
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/rollback/0030_rollback.sql"
pg_dump -s -d $DB | grep -v '^--' | grep -Ev '^.(un)?restrict ' | sed '/^$/d' > $T/after.schema
diff -q $T/before.schema $T/after.schema >/dev/null && echo "PASS: reversión de 0030: esquema idéntico al de 0029" \
  || { diff $T/before.schema $T/after.schema | head -20; echo "FAIL: reversión de 0030"; exit 1; }
[ "$(sql "select status from public.messages where id = '$M'")" = "failed" ] && [ "$(sql "select balance || '/' || reserved from public.wallets where user_id = '$U'")" = "7/0" ] \
  && echo "PASS: reversión: la tarjeta pendiente queda como fallida y el saldo intacto" || { echo "FAIL: datos tras la reversión"; exit 1; }
