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

# 0017: cobro del vídeo terminado y limpieza a la vez (20 rondas): siempre un único cobro de 5, nunca dos.
U2=97979797-9797-4979-8979-979797979797
q "insert into auth.users (id, email) values ('$U2', 'race-late@test.local')" >/dev/null
q "select public.billing_ensure_user('$U2')" >/dev/null
q "select public.billing_log('$U2', 'purchase', 200, 0, 'saldo de prueba')" >/dev/null
BAD=0
for i in $(seq 1 20); do
  H=$(q "select hold_id from public.billing_reserve('$U2', 'video_5s', 'race-late-a$i', true)")
  q "update public.generation_holds set expires_at = now() - interval '1 minute' where id = '$H'" >/dev/null
  q "select public.billing_settle_video('$U2', '$H')" >/dev/null &
  q "select count(*) from public.billing_expire_holds('$U2')" >/dev/null &
  q "select public.billing_settle_video('$U2', '$H')" >/dev/null &
  wait
  C=$(q "select count(*) from public.wallet_ledger where hold_id = '$H' and entry_type = 'capture'")
  S=$(q "select status from public.generation_holds where id = '$H'")
  [ "$C" = "1" ] && [ "$S" = "captured" ] || BAD=$((BAD + 1))
done
STATE=$(q "select balance || '/' || reserved from public.wallets where user_id = '$U2'")
[ "$BAD" = "0" ] && [ "$STATE" = "100/0" ] && echo "PASS: entrega y limpieza simultáneas del vídeo terminado (20 rondas): un único cobro de 5 por vídeo (saldo/reservado $STATE)" \
  || { echo "FAIL: entrega y limpieza simultáneas: $BAD rondas incoherentes, saldo/reservado $STATE (esperado 100/0)"; exit 1; }

# 10 entregas simultáneas de un vídeo cuya reserva ya caducó: un solo cobro tardío.
H=$(q "select hold_id from public.billing_reserve('$U2', 'video_5s', 'race-late-b', true)")
q "update public.generation_holds set expires_at = now() - interval '1 minute' where id = '$H'" >/dev/null
q "select count(*) from public.billing_expire_holds('$U2')" >/dev/null
for i in $(seq 1 10); do q "select public.billing_settle_video('$U2', '$H')" >/dev/null & done
wait
C=$(q "select count(*) from public.wallet_ledger where hold_id = '$H' and entry_type = 'capture'")
STATE=$(q "select balance || '/' || reserved from public.wallets where user_id = '$U2'")
[ "$C" = "1" ] && [ "$STATE" = "95/0" ] && echo "PASS: 10 entregas simultáneas de un vídeo con la reserva caducada: un solo cobro tardío (saldo/reservado $STATE)" \
  || { echo "FAIL: entregas tardías simultáneas: $C cobros, saldo/reservado $STATE"; exit 1; }

# Prolongar (vídeo en proceso) y limpiar a la vez (20 rondas): o sigue reservada sin devolución, o se devolvió una vez.
BAD=0
for i in $(seq 1 20); do
  H=$(q "select hold_id from public.billing_reserve('$U2', 'video_5s', 'race-late-c$i', true)")
  q "update public.generation_holds set expires_at = now() - interval '1 second' where id = '$H'" >/dev/null
  q "select public.billing_extend_hold('$U2', '$H')" >/dev/null &
  q "select count(*) from public.billing_expire_holds('$U2')" >/dev/null &
  wait
  S=$(q "select status from public.generation_holds where id = '$H'")
  R=$(q "select count(*) from public.wallet_ledger where hold_id = '$H' and entry_type = 'release'")
  { [ "$S" = "reserved" ] && [ "$R" = "0" ]; } || { [ "$S" = "released" ] && [ "$R" = "1" ]; } || BAD=$((BAD + 1))
  q "select public.billing_release('$U2', '$H', 'failed')" >/dev/null
done
STATE=$(q "select balance || '/' || reserved from public.wallets where user_id = '$U2'")
[ "$BAD" = "0" ] && [ "$STATE" = "95/0" ] && echo "PASS: prolongar y limpiar a la vez (20 rondas): sin estados mixtos ni dobles devoluciones (saldo/reservado $STATE)" \
  || { echo "FAIL: prolongar y limpiar a la vez: $BAD rondas incoherentes, saldo/reservado $STATE"; exit 1; }
