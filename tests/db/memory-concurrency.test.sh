#!/usr/bin/env bash
# Concurrencia real de la memoria (0023): 20 reservas simultáneas de la misma conversación → una sola; 20 guardados
# simultáneos con la misma reserva → uno solo; dos parejas del mismo usuario a la vez → una reserva cada una, sin
# mezclar memorias; 8 procesos repitiendo reserva→guardado 10 veces → la versión final cuenta exactamente los guardados.
set -euo pipefail
DB="${1:-kascai_test}"
U=d1c0c0c0-0001-4d1c-8d1c-d1c0c0c0c001
A=d1c0c0c0-c001-4000-8000-000000000001
B=d1c0c0c0-c002-4000-8000-000000000002
CA=d1c0c0c0-a001-4000-8000-000000000001
CB=d1c0c0c0-a002-4000-8000-000000000002
TMP=$(mktemp -d); trap 'rm -rf $TMP' EXIT
q() { psql -X -q -t -A -d "$DB" -c "$1"; }
q "insert into auth.users (id, email) values ('$U', 'mem-race@test.local')" >/dev/null
q "select public.billing_ensure_user('$U')" >/dev/null
q "insert into public.characters (id, user_id, name, appearance, age, portrait_path) values ('$A', '$U', 'Aitana', 'Mujer morena', 31, 'a.webp'), ('$B', '$U', 'Bea', 'Mujer rubia', 33, 'b.webp')" >/dev/null
q "insert into public.conversations (id, user_id, character_id, memory) values ('$CA', '$U', '$A', '[\"Dato de Aitana\"]'), ('$CB', '$U', '$B', '[\"Dato de Bea\"]')" >/dev/null

for i in $(seq 1 20); do q "select outcome || '|' || coalesce(lease::text, '') from public.memory_claim('$U', '$CA')" >"$TMP/c-$i" & done; wait
N=$(cat "$TMP"/c-* | grep -c '^claimed|' || true)
[ "$N" = "1" ] && echo "PASS: 20 reservas simultáneas de la memoria de una pareja: exactamente 1 concedida" || { echo "FAIL: $N reservas concedidas"; exit 1; }
LEASE=$(cat "$TMP"/c-* | grep '^claimed|' | cut -d'|' -f2)
for i in $(seq 1 20); do q "select public.memory_save('$U', '$CA', '$LEASE', 0, '[\"Dato de Aitana\", \"Guardado $i\"]', now())" >"$TMP/s-$i" & done; wait
N=$(cat "$TMP"/s-* | grep -c '^saved$' || true)
V=$(q "select memory_version || '/' || jsonb_array_length(memory) from public.conversations where id = '$CA'")
[ "$N" = "1" ] && [ "$V" = "1/2" ] && echo "PASS: 20 guardados simultáneos con la misma reserva: exactamente 1 (versión/datos $V)" || { echo "FAIL: $N guardados, $V"; exit 1; }

rm -f "$TMP"/c-*
for i in $(seq 1 10); do
  q "select outcome from public.memory_claim('$U', '$CA')" >"$TMP/c-a-$i" &
  q "select outcome from public.memory_claim('$U', '$CB')" >"$TMP/c-b-$i" &
done; wait
NA=$(cat "$TMP"/c-a-* | grep -c '^claimed$' || true); NB=$(cat "$TMP"/c-b-* | grep -c '^claimed$' || true)
[ "$NA" = "1" ] && [ "$NB" = "1" ] && echo "PASS: dos parejas a la vez: una reserva para cada una, independientes" || { echo "FAIL: reservas A=$NA B=$NB"; exit 1; }
q "update public.conversations set memory_lease = null, memory_lease_until = null where id in ('$CA', '$CB')" >/dev/null

# 8 procesos repitiendo reserva → guardado (añaden un dato propio). Ningún guardado se pierde ni se duplica.
worker() {
  local w=$1 saved=0
  for k in $(seq 1 10); do
    r=$(q "select outcome || '|' || coalesce(lease::text, '') || '|' || coalesce(version::text, '') || '|' || coalesce(memory::text, '') from public.memory_claim('$U', '$CB')")
    [ "${r%%|*}" = "claimed" ] || continue
    lease=$(echo "$r" | cut -d'|' -f2); ver=$(echo "$r" | cut -d'|' -f3); mem=$(echo "$r" | cut -d'|' -f4-)
    out=$(q "select public.memory_save('$U', '$CB', '$lease', $ver, (('$mem')::jsonb || to_jsonb('w$w-$k'::text)), now())")
    [ "$out" = "saved" ] && saved=$((saved + 1))
  done
  echo $saved >"$TMP/w-$w"
}
for w in $(seq 1 8); do worker $w & done; wait
TOTAL=$(cat "$TMP"/w-* | paste -sd+ | bc)
R=$(q "select memory_version || '/' || (jsonb_array_length(memory) - 1) || '/' || (memory->>0) from public.conversations where id = '$CB'")
[ "$R" = "$TOTAL/$TOTAL/Dato de Bea" ] && [ "$TOTAL" -ge 1 ] \
  && echo "PASS: 8 procesos × 10 ciclos reserva→guardado: $TOTAL guardados, versión y datos coinciden, ninguno perdido (el dato inicial se conserva)" \
  || { echo "FAIL: guardados $TOTAL, versión/datos/primero $R"; exit 1; }
A2=$(q "select memory::text from public.conversations where id = '$CA'")
echo "$A2" | grep -q 'w[0-9]' && { echo "FAIL: la memoria de Aitana recibió datos de Bea"; exit 1; } || echo "PASS: la memoria de la otra pareja no recibe ningún dato de la concurrencia ($A2)"
