#!/usr/bin/env bash
# Concurrencia real (0019): 12 creaciones simultáneas de pareja de un usuario Basic → exactamente 2 creadas;
# de un usuario Premium → exactamente 3 (máximo por cuenta). Nunca se supera el límite.
set -euo pipefail
DB="${1:-kascai_test}"
for spec in "basic:2:f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1" "premium:3:f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2"; do
  IFS=: read -r PLAN EXPECTED U <<<"$spec"
  psql -X -q -d "$DB" -c "insert into auth.users (id, email) values ('$U', '$PLAN-race@test.local')" \
    -c "insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end) values ('$U', '$PLAN', 'active', now(), now() + interval '30 days')" >/dev/null
  for i in $(seq 1 12); do
    psql -X -q -t -A -d "$DB" -c "select public.partner_create('$U', gen_random_uuid(), 'P$i', 'Descripción física $i', 30, '$U/p$i/portrait.webp', null)" >"/tmp/kascai-prace-$i.out" &
  done
  wait
  CREATED=$(cat /tmp/kascai-prace-*.out | grep -c '^created$' || true)
  HELD=$(psql -X -t -A -d "$DB" -c "select count(*) from public.characters where user_id = '$U'")
  rm -f /tmp/kascai-prace-*.out
  [ "$CREATED" = "$EXPECTED" ] && [ "$HELD" = "$EXPECTED" ] && echo "PASS: 12 creaciones simultáneas ($PLAN): exactamente $EXPECTED parejas" \
    || { echo "FAIL: creaciones simultáneas ($PLAN): $CREATED creadas, $HELD guardadas (esperadas $EXPECTED)"; exit 1; }
done
