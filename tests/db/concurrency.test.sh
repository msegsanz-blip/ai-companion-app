#!/usr/bin/env bash
# Concurrencia real: 20 reservas simultáneas de un usuario con 3 créditos → exactamente 3 se reservan,
# nunca saldo negativo ni doble cobro; 10 confirmaciones simultáneas de la misma reserva → un solo cobro.
set -euo pipefail
DB="${1:-kascai_test}"
U=99999999-9999-4999-8999-999999999999
psql -X -q -d "$DB" -c "insert into auth.users (id, email) values ('$U', 'race@test.local')" \
  -c "select public.billing_ensure_user('$U')" \
  -c "update public.trial_state set visible_photos_used = 1, blurred_photos_used = 3 where user_id = '$U'" \
  -c "select public.billing_log('$U', 'purchase', 3, 0, 'saldo de prueba')" >/dev/null
for i in $(seq 1 20); do
  psql -X -q -t -A -d "$DB" -c "select outcome from public.billing_reserve('$U', 'photo', 'race-key-$i', true)" >"/tmp/kascai-race-$i.out" &
done
wait
RESERVED=$(cat /tmp/kascai-race-*.out | grep -c '^reserved$' || true)
STATE=$(psql -X -t -A -d "$DB" -c "select balance || '/' || reserved from public.wallets where user_id = '$U'")
rm -f /tmp/kascai-race-*.out
[ "$RESERVED" = "3" ] && [ "$STATE" = "3/3" ] && echo "PASS: 20 reservas simultáneas con 3 créditos: exactamente 3 reservadas, saldo/reservado $STATE" \
  || { echo "FAIL: reservas simultáneas: $RESERVED reservadas, saldo/reservado $STATE"; exit 1; }
HOLD=$(psql -X -t -A -d "$DB" -c "select id from public.generation_holds where user_id = '$U' and status = 'reserved' limit 1")
for i in $(seq 1 10); do psql -X -q -t -A -d "$DB" -c "select public.billing_capture('$U', '$HOLD')" >/dev/null & done
wait
STATE=$(psql -X -t -A -d "$DB" -c "select balance || '/' || reserved from public.wallets where user_id = '$U'")
[ "$STATE" = "2/2" ] && echo "PASS: 10 confirmaciones simultáneas de la misma reserva: un solo cobro (saldo/reservado $STATE)" \
  || { echo "FAIL: confirmaciones simultáneas: saldo/reservado $STATE"; exit 1; }
