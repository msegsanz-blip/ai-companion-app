#!/usr/bin/env bash
# Concurrencia de la limpieza de reservas caducadas (0016): limpiezas simultáneas devuelven cada reserva una sola vez,
# y una limpieza que compite con el cobro de la misma reserva nunca produce cobro y devolución a la vez.
set -euo pipefail
DB="${1:-kascai_test}"
U=98989898-9898-4989-8989-989898989898
q() { psql -X -q -t -A -d "$DB" -c "$1"; }
q "insert into auth.users (id, email) values ('$U', 'race-expiry@test.local')" >/dev/null
q "select public.billing_ensure_user('$U')" >/dev/null
q "select public.billing_log('$U', 'purchase', 100, 0, 'saldo de prueba')" >/dev/null
for i in $(seq 1 5); do q "select outcome from public.billing_reserve('$U', 'video_5s', 'race-exp-a$i', true)" >/dev/null; done
q "update public.generation_holds set expires_at = now() - interval '1 minute' where user_id = '$U'" >/dev/null
for i in $(seq 1 10); do q "select count(*) from public.billing_expire_holds(null)" >/dev/null & done
wait
STATE=$(q "select balance || '/' || reserved from public.wallets where user_id = '$U'")
RELEASES=$(q "select count(*) from public.wallet_ledger where user_id = '$U' and entry_type = 'release'")
[ "$STATE" = "100/0" ] && [ "$RELEASES" = "5" ] && echo "PASS: 10 limpiezas simultáneas de 5 reservas caducadas: 5 devoluciones exactas (saldo/reservado $STATE)" \
  || { echo "FAIL: limpiezas simultáneas: saldo/reservado $STATE, devoluciones $RELEASES"; exit 1; }

# Cobro y limpieza a la vez sobre la misma reserva caducada (20 rondas).
BAD=0; CAPTURED=0
for i in $(seq 1 20); do
  H=$(q "select hold_id from public.billing_reserve('$U', 'video_5s', 'race-exp-b$i', true)")
  q "update public.generation_holds set expires_at = now() - interval '1 minute' where id = '$H'" >/dev/null
  q "select public.billing_capture('$U', '$H')" >/dev/null &
  q "select count(*) from public.billing_expire_holds('$U')" >/dev/null &
  wait
  N=$(q "select count(*) from public.wallet_ledger where hold_id = '$H' and entry_type in ('capture','release')")
  S=$(q "select status from public.generation_holds where id = '$H'")
  [ "$N" = "1" ] && { [ "$S" = "captured" ] || [ "$S" = "released" ]; } || BAD=$((BAD + 1))
  [ "$S" = "captured" ] && CAPTURED=$((CAPTURED + 1))
done
STATE=$(q "select balance || '/' || reserved from public.wallets where user_id = '$U'")
EXPECTED="$((100 - 5 * CAPTURED))/0"
[ "$BAD" = "0" ] && [ "$STATE" = "$EXPECTED" ] && echo "PASS: cobro y limpieza simultáneos (20 rondas): un solo efecto por reserva ($CAPTURED cobradas, $((20 - CAPTURED)) devueltas; saldo/reservado $STATE)" \
  || { echo "FAIL: cobro y limpieza simultáneos: $BAD rondas con doble efecto, saldo/reservado $STATE (esperado $EXPECTED)"; exit 1; }
