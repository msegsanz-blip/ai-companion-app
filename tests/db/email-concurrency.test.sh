#!/usr/bin/env bash
# Concurrencia real (0026): diez encolados simultáneos del mismo evento (un solo registro) y ocho procesos que reservan
# a la vez (cada correo lo recibe exactamente uno).
set -euo pipefail
DB="${1:-kascai_test}"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
q() { psql -X -q -t -A -d "$DB" -c "$1"; }
U=ec000000-0000-4000-8000-000000000001
q "insert into auth.users (id, email) values ('$U', 'race-mail@test.local')" >/dev/null
pass() { echo "PASS: $1"; }; fail() { echo "FAIL: $1"; exit 1; }

# 1. El webhook y la sincronización (y reintentos de Stripe) encolan el mismo evento a la vez → un registro.
for i in $(seq 1 10); do q "select public.email_enqueue('plan_activated', '$U', 'plan_activated:sub_race:1700000000')" >"$T/e$i" & done; wait
Q=$(cat "$T"/e* | grep -c '^queued$' || true); D=$(cat "$T"/e* | grep -c '^duplicate$' || true)
N=$(q "select count(*) from public.email_outbox where dedupe_key = 'plan_activated:sub_race:1700000000'")
[ "$Q" = 1 ] && [ "$D" = 9 ] && [ "$N" = 1 ] && pass "10 encolados simultáneos del mismo evento: 1 registro" || fail "encolados: $Q nuevos, $D duplicados, $N registros"

# 1b. Bienvenida: varios accesos verificados simultáneos de la misma cuenta (código y Google) → una sola bienvenida.
for i in $(seq 1 12); do q "select public.email_enqueue('welcome', '$U', 'welcome:$U')" >"$T/w$i" & done; wait
Q=$(cat "$T"/w* | grep -c '^queued$' || true); N=$(q "select count(*) from public.email_outbox where dedupe_key = 'welcome:$U'")
[ "$Q" = 1 ] && [ "$N" = 1 ] && pass "12 accesos simultáneos: 1 bienvenida" || fail "bienvenida: $Q nuevas, $N registros"
q "delete from public.email_outbox where dedupe_key = 'welcome:$U'" >/dev/null

# 2. 40 correos y 8 procesos reservando a la vez → cada uno lo recibe un único proceso.
for i in $(seq 1 40); do q "select public.email_enqueue('credits_purchased', '$U', 'credits:race-$i')" >/dev/null; done
for i in $(seq 1 8); do q "select id from public.email_claim(10, 120)" >"$T/c$i" & done; wait
TOTAL=$(cat "$T"/c* | grep -c . || true); UNIQ=$(cat "$T"/c* | sort -u | grep -c . || true)
[ "$TOTAL" = "$UNIQ" ] && [ "$TOTAL" = 41 ] && pass "8 procesos simultáneos: 41 correos reservados, ninguno dos veces" || fail "reservas: $TOTAL total, $UNIQ distintas"
