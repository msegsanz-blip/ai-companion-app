#!/usr/bin/env bash
# Concurrencia real (0021): 12 peticiones simultáneas de vídeo sobre la misma imagen antigua pendiente de validar →
# exactamente UNA obtiene la comprobación de edad (claimed); el resto, «busy». Nunca se duplica la comprobación pagada.
set -euo pipefail
DB="${1:-kascai_test}"
U=c3c3c3c3-0021-4c3c-8c3c-c3c3c3c3c3c3
P=c3c3c3c3-0021-4000-8000-00000000000a
H=$(printf 'c%.0s' $(seq 1 64))
psql -X -q -d "$DB" -c "insert into auth.users (id, email) values ('$U', 'prov-race@test.local')" \
  -c "select public.partner_create('$U', '$P', 'Ana', 'Descripción física de Ana', 30, '$U/$P/portrait.webp', null)" \
  -c "insert into public.media_provenance (user_id, character_id, source, bucket, path, sha256, mime, validation) values ('$U', '$P', 'portrait', 'media', '$U/$P/portrait.webp', '$H', 'image/webp', 'pending')" >/dev/null
ID=$(psql -X -t -A -d "$DB" -c "select id from public.media_provenance where user_id = '$U'")
for i in $(seq 1 12); do
  psql -X -q -t -A -d "$DB" -c "select public.media_provenance_claim('$U', '$ID', '$H')" >"/tmp/kascai-provrace-$i.out" &
done
wait
CLAIMED=$(cat /tmp/kascai-provrace-*.out | grep -c '^claimed$' || true)
BUSY=$(cat /tmp/kascai-provrace-*.out | grep -c '^busy$' || true)
rm -f /tmp/kascai-provrace-*.out
psql -X -q -d "$DB" -c "delete from auth.users where id = '$U'" >/dev/null
[ "$CLAIMED" = "1" ] && [ "$BUSY" = "11" ] && echo "PASS: 12 vídeos simultáneos sobre una imagen pendiente: 1 comprobación, 11 en espera" \
  || { echo "FAIL: comprobaciones simultáneas: $CLAIMED reservadas, $BUSY ocupadas (esperado 1 y 11)"; exit 1; }
