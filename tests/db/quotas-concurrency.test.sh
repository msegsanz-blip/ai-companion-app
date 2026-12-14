#!/usr/bin/env bash
# Concurrencia real (0025): compra de horas con la misma clave y con claves distintas (sin doble cobro ni saldo
# negativo), latidos simultáneos desde varios dispositivos (sin contar dos veces), límite de frecuencia bajo ráfaga y
# aplicación simultánea de una bajada de plan (una sola retirada).
set -euo pipefail
DB="${1:-kascai_test}"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
q() { psql -X -q -t -A -d "$DB" -c "$1"; }
U1=c5c5c5c5-0000-4c5c-8c5c-000000000001; U2=c5c5c5c5-0000-4c5c-8c5c-000000000002
U3=c5c5c5c5-0000-4c5c-8c5c-000000000003; U4=c5c5c5c5-0000-4c5c-8c5c-000000000004
for u in $U1 $U2 $U3 $U4; do q "insert into auth.users (id, email) values ('$u', '$u@race.local'); select public.billing_ensure_user('$u')" >/dev/null; done
pass() { echo "PASS: $1"; }; fail() { echo "FAIL: $1"; exit 1; }

# 1. Diez compras simultáneas con la MISMA clave → una sola compra.
q "select public.billing_log('$U1', 'purchase', 10, 0, 'pack')" >/dev/null
for i in $(seq 1 10); do q "select outcome from public.chat_buy_hour('$U1', 'same-key-race-1', true)" >"$T/a$i" & done; wait
P=$(cat "$T"/a* | grep -c '^purchased$' || true); C=$(cat "$T"/a* | grep -c '^completed$' || true)
R=$(q "select w.balance || '/' || ct.extra_seconds || '/' || (select count(*) from public.wallet_ledger l where l.user_id = w.user_id and l.entry_type = 'spend') from public.wallets w join public.chat_time ct using (user_id) where w.user_id = '$U1'")
[ "$P" = 1 ] && [ "$C" = 9 ] && [ "$R" = "8/3600/1" ] && pass "10 compras simultáneas con la misma clave: 1 hora, 2 créditos, un solo movimiento" \
  || fail "misma clave: $P compradas, $C completadas, saldo/segundos/movimientos $R"

# 2. Diez compras simultáneas con claves distintas y saldo para 3 → exactamente 3, nunca saldo negativo.
q "select public.billing_log('$U2', 'purchase', 7, 0, 'pack')" >/dev/null
for i in $(seq 1 10); do q "select outcome from public.chat_buy_hour('$U2', 'distinct-key-$i', true)" >"$T/b$i" & done; wait
P=$(cat "$T"/b* | grep -c '^purchased$' || true)
R=$(q "select w.balance || '/' || ct.extra_seconds from public.wallets w join public.chat_time ct using (user_id) where w.user_id = '$U2'")
[ "$P" = 3 ] && [ "$R" = "1/10800" ] && pass "10 compras simultáneas con saldo para 3: exactamente 3 horas, saldo 1" \
  || fail "claves distintas: $P compradas, saldo/segundos $R"

# 3. Ocho dispositivos envían el latido a la vez tras 10 s → se cuentan 10 s, no 80.
q "select public.chat_time_tick('$U3', 'message'); update public.chat_time set last_event_at = clock_timestamp() - interval '10 seconds' where user_id = '$U3'" >/dev/null
for i in $(seq 1 8); do q "select counted from public.chat_time_tick('$U3', 'heartbeat')" >"$T/c$i" & done; wait
S=$(cat "$T"/c* | awk "{s+=\$1} END {print s}"); U=$(q "select chat_seconds_used from public.trial_state where user_id = '$U3'")
[ "$S" -ge 10 ] && [ "$S" -le 12 ] && [ "$U" = "$S" ] && pass "8 latidos simultáneos (varios dispositivos): $S s contados una sola vez" \
  || fail "latidos simultáneos: suma $S, guardado $U"

# 4. Ráfaga de 30 operaciones con límite de 20 por minuto → exactamente 20 admitidas.
for i in $(seq 1 30); do q "select public.usage_begin('$U4', 'chat_turn', 'burst-key-$i')" >"$T/d$i" & done; wait
O=$(cat "$T"/d* | grep -c '^ok$' || true); L=$(cat "$T"/d* | grep -c '^rate_limited$' || true)
[ "$O" = 20 ] && [ "$L" = 10 ] && pass "ráfaga de 30 turnos simultáneos: 20 admitidos y 10 frenados (límite por minuto)" \
  || fail "ráfaga: $O admitidos, $L frenados"

# 5. Seis webhooks simultáneos aplican la misma bajada → una sola retirada.
q "insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end) values ('$U4', 'premium', 'active', now(), now() + interval '30 days')" >/dev/null
for n in A B C; do q "select public.partner_create('$U4', gen_random_uuid(), '$n', 'Descripción física $n', 30, '$U4/$n/portrait.webp', null)" >/dev/null; done
RQ=$(q "select request_id from public.partner_retention_request('$U4', 'basic', array(select id from public.characters where user_id = '$U4' and name in ('A', 'B')))")
q "select public.partner_retention_confirm('$U4', '$RQ', 'sched_race'); update public.subscriptions set plan_id = 'basic' where user_id = '$U4'" >/dev/null
for i in $(seq 1 6); do q "select outcome from public.partner_retention_apply('$U4', '$RQ')" >"$T/e$i" & done; wait
A=$(cat "$T"/e* | grep -c '^applied$' || true); AA=$(cat "$T"/e* | grep -c '^already_applied$' || true)
R=$(q "select string_agg(name, ',' order by name) filter (where deleted_at is null) || '|' || string_agg(name, ',') filter (where deleted_at is not null) from public.characters where user_id = '$U4'")
[ "$A" = 1 ] && [ "$AA" = 5 ] && [ "$R" = "A,B|C" ] && pass "6 webhooks simultáneos de la misma bajada: se aplica una vez y solo se retira C" \
  || fail "bajada simultánea: $A aplicadas, $AA repetidas, estado $R"
