#!/usr/bin/env bash
# Concurrencia real de notas de voz (0022): 15 notas simultáneas de un usuario con 4 créditos y la autorización
# activada → exactamente 4 reservadas, nunca saldo negativo; 15 notas simultáneas de un Premium con 2 notas de cuota
# restantes y sin créditos → exactamente 2. 10 cobros simultáneos de una misma reserva → un solo cobro.
set -euo pipefail
DB="${1:-kascai_test}"
U=c22c0001-0c22-4c22-8c22-c22c0c22c001
P=c22c0002-0c22-4c22-8c22-c22c0c22c002
TMP=$(mktemp -d)
psql -X -q -d "$DB" -c "insert into auth.users (id, email) values ('$U', 'voice-race@test.local'), ('$P', 'voice-race-premium@test.local')" \
  -c "select public.billing_ensure_user('$U'), public.billing_ensure_user('$P')" \
  -c "select public.billing_log('$U', 'purchase', 4, 0, 'saldo de prueba')" \
  -c "select public.billing_set_voice_auto('$U', true)" \
  -c "insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end) values ('$P', 'premium', 'active', now() - interval '1 day', now() + interval '29 days')" \
  -c "insert into public.usage_counters (user_id, period_start, kind, used) select '$P', current_period_start, 'audio', 28 from public.subscriptions where user_id = '$P'" >/dev/null
for i in $(seq 1 15); do
  psql -X -q -t -A -d "$DB" -c "select outcome from public.billing_reserve_voice('$U', 200, 'voice-race-$i')" >"$TMP/u-$i.out" &
  psql -X -q -t -A -d "$DB" -c "select outcome from public.billing_reserve_voice('$P', 200, 'voice-race-p-$i')" >"$TMP/p-$i.out" &
done
wait
RU=$(cat "$TMP"/u-*.out | grep -c '^reserved$' || true)
RP=$(cat "$TMP"/p-*.out | grep -c '^reserved$' || true)
SU=$(psql -X -t -A -d "$DB" -c "select balance || '/' || reserved from public.wallets where user_id = '$U'")
SP=$(psql -X -t -A -d "$DB" -c "select used from public.usage_counters where user_id = '$P' and kind = 'audio'")
[ "$RU" = "4" ] && [ "$SU" = "4/4" ] && echo "PASS: 15 notas simultáneas con 4 créditos: exactamente 4 reservadas (saldo/reservado $SU)" \
  || { echo "FAIL: notas simultáneas con créditos: $RU reservadas, saldo/reservado $SU"; exit 1; }
[ "$RP" = "2" ] && [ "$SP" = "30" ] && echo "PASS: 15 notas simultáneas de Premium con 2 de cuota: exactamente 2 (cuota $SP/30)" \
  || { echo "FAIL: notas simultáneas Premium: $RP reservadas, cuota $SP"; exit 1; }
HOLD=$(psql -X -t -A -d "$DB" -c "select id from public.generation_holds where user_id = '$U' and status = 'reserved' limit 1")
for i in $(seq 1 10); do psql -X -q -t -A -d "$DB" -c "select public.billing_capture('$U', '$HOLD')" >/dev/null & done
wait
SU=$(psql -X -t -A -d "$DB" -c "select balance || '/' || reserved from public.wallets where user_id = '$U'")
[ "$SU" = "3/3" ] && echo "PASS: 10 cobros simultáneos de la misma nota: un solo cobro (saldo/reservado $SU)" \
  || { echo "FAIL: cobros simultáneos: saldo/reservado $SU"; exit 1; }
# Caducidad y cobro a la vez: nunca cobro y devolución de la misma reserva.
psql -X -q -d "$DB" -c "update public.generation_holds set expires_at = now() - interval '1 min' where id = '$HOLD'" >/dev/null
H2=$(psql -X -t -A -d "$DB" -c "select id from public.generation_holds where user_id = '$U' and status = 'reserved' limit 1")
psql -X -q -d "$DB" -c "update public.generation_holds set expires_at = now() - interval '1 min' where id = '$H2'" >/dev/null
for i in $(seq 1 5); do
  psql -X -q -t -A -d "$DB" -c "select count(*) from public.billing_expire_holds('$U', 20)" >/dev/null &
  psql -X -q -t -A -d "$DB" -c "select public.billing_capture('$U', '$H2')" >/dev/null &
done
wait
SU=$(psql -X -t -A -d "$DB" -c "select balance || '/' || reserved from public.wallets where user_id = '$U'")
ST=$(psql -X -t -A -d "$DB" -c "select status from public.generation_holds where id = '$H2'")
LOG=$(psql -X -t -A -d "$DB" -c "select count(*) from public.wallet_ledger where hold_id = '$H2' and entry_type in ('capture', 'release')")
{ { [ "$ST" = "captured" ] && [ "$SU" = "2/2" ]; } || { [ "$ST" = "released" ] && [ "$SU" = "3/2" ]; }; } && [ "$LOG" = "1" ] \
  && echo "PASS: caducidad y cobro simultáneos: un solo efecto ($ST, saldo/reservado $SU)" \
  || { echo "FAIL: caducidad y cobro simultáneos: $ST, saldo/reservado $SU, movimientos $LOG"; exit 1; }
rm -rf "$TMP"
