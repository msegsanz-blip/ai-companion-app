#!/usr/bin/env bash
# Prueba aislada del registro inicial de procedencia (scripts/backfill-media-provenance.mjs):
# base con datos creados ANTES de 0020/0021 (como el Supabase real), después 0020 y 0021, y el script contra
# PostgreSQL local + Storage simulado. Comprueba: simulación sin escritura, registro `pending`, idempotencia,
# concurrencia sin duplicados, archivos intactos, rutas/contenidos rechazados y compatibilidad con las funciones
# que usa el servidor para el vídeo (candidatas y comprobación única).
set -euo pipefail
DB=kascai_prov_backfill
PORT=3914
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PGOPTIONS="-c client_min_messages=warning"
SB="http://127.0.0.1:$PORT"
export SUPABASE_URL=$SB SUPABASE_SERVICE_ROLE_KEY=fake-service
fail() { echo "FAIL: $1"; exit 1; }
pass() { echo "PASS: $1"; }
T=$(mktemp -d)
sql() { psql -X -t -A -v ON_ERROR_STOP=1 -d $DB -c "$1"; }

node "$ROOT/tests/fakes/fake-supabase.mjs" $PORT > /dev/null 2>&1 &
FAKE=$!
trap 'kill $FAKE 2>/dev/null || true; rm -rf $T; psql -q -d postgres -c "drop database if exists $DB" >/dev/null 2>&1 || true' EXIT
for _ in $(seq 50); do curl -s "$SB/__objects" >/dev/null 2>&1 && break; sleep 0.1; done

# 1) Esquema hasta 0019 (estado actual del Supabase real) y datos previos.
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/tests/db/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
  case "$(basename "$f")" in 0020_*|0021_*) continue ;; esac
  psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f"
done
A=a1a1a1a1-bf00-4a1a-8a1a-a1a1a1a1a1a1; B=b1b1b1b1-bf00-4b1b-8b1b-b1b1b1b1b1b1
PA=a1a1a1a1-bf00-4000-8000-00000000000a; PA2=a1a1a1a1-bf00-4000-8000-00000000000b; PB=b1b1b1b1-bf00-4000-8000-00000000000a
M1=a1a1a1a1-bf00-4000-8000-0000000000c1; M2=a1a1a1a1-bf00-4000-8000-0000000000c2
MX=a1a1a1a1-bf00-4000-8000-0000000000c3; MT=a1a1a1a1-bf00-4000-8000-0000000000c4; MI=a1a1a1a1-bf00-4000-8000-0000000000c5
psql -q -o /dev/null -v ON_ERROR_STOP=1 -d $DB <<SQL
insert into auth.users (id, email) values ('$A', 'bf-a@test.local'), ('$B', 'bf-b@test.local');
insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end)
  values ('$A', 'basic', 'active', now(), now() + interval '30 days');
select public.partner_create('$A', '$PA', 'Ana', 'Descripción física de Ana', 30, '$A/$PA/portrait.webp', 'f-calida');
select public.partner_create('$A', '$PA2', 'Eva', 'Descripción física de Eva', 30, '$B/$PA2/portrait.webp', 'f-calida');
select public.partner_create('$B', '$PB', 'Lia', 'Descripción física de Lia', 30, '$B/$PB/portrait.webp', 'f-calida');
insert into public.messages (id, conversation_id, role, kind, content, media_path)
  select v.id::uuid, c.id, v.role, 'image', 'foto', v.path from public.conversations c,
    (values ('$M1', 'assistant', '$A/$PA/f1.webp'), ('$M2', 'assistant', '$A/$PA/f2.webp'),
            ('$MT', 'assistant', '$A/$PA/texto.webp'), ('$MX', 'user', '$A/$PA/subida.webp')) v(id, role, path)
   where c.character_id = '$PA';
insert into public.media_items (id, user_id, character_id, kind, original_path, original_bucket, preview_path, locked)
  values ('$MI', '$A', '$PA', 'photo', '$A/orig.webp', 'locked', '$A/prev.webp', false);
insert into public.messages (conversation_id, role, kind, content, media_path, media_item_id)
  select c.id, 'assistant', 'image', 'protegida', '$A/$PA/prot.webp', '$MI' from public.conversations c where c.character_id = '$PA';
SQL
webp() { python3 -c "import os,sys; d=b'VP8 '+os.urandom(int(sys.argv[1])); sys.stdout.buffer.write(b'RIFF'+(len(d)+4).to_bytes(4,'little')+b'WEBP'+d)" "$1"; }
put() { curl -sf -X POST "$SB/storage/v1/object/media/$1" -H "Authorization: Bearer fake-service" -H "Content-Type: $2" --data-binary @- >/dev/null; }
webp 3000 | put "$A/$PA/portrait.webp" image/webp
webp 2000 | put "$B/$PA2/portrait.webp" image/webp
webp 2500 | put "$B/$PB/portrait.webp" image/webp
webp 1500 | put "$A/$PA/f1.webp" image/webp
webp 1600 | put "$A/$PA/f2.webp" image/webp
webp 1700 | put "$A/$PA/subida.webp" image/webp
webp 1800 | put "$A/$PA/prot.webp" image/webp
printf 'no soy una imagen' | put "$A/$PA/texto.webp" text/plain
shas() { for k in "$A/$PA/portrait.webp" "$B/$PB/portrait.webp" "$A/$PA/f1.webp" "$A/$PA/f2.webp"; do curl -s "$SB/__object?key=media/$k"; done; }
BEFORE=$(shas); UPLOADS0=$(curl -s "$SB/__uploads" | python3 -c "import json,sys; print(len(json.load(sys.stdin)))")

# 2) 0020 y 0021 sobre los datos existentes: aditivas, no tocan datos.
COUNTS="select (select count(*) from public.characters)||'/'||(select count(*) from public.messages)||'/'||(select count(*) from public.media_items)"
C0=$(sql "$COUNTS")
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/migrations/0020_storage_server_writes.sql"
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/migrations/0021_media_provenance.sql"
[ "$(sql "$COUNTS")" = "$C0" ] && pass "0020 y 0021 se aplican sobre datos previos sin modificarlos ($C0)" || fail "datos cambiados"

# 3) Simulación: no escribe nada.
node "$ROOT/scripts/backfill-media-provenance.mjs" --psql $DB > $T/dry 2>&1 || true
[ "$(sql "select count(*) from public.media_provenance")" = 0 ] && pass "simulación: 0 registros escritos" || fail "la simulación escribió"
[ "$(grep -c '^registraría' $T/dry)" = 4 ] && pass "simulación: detecta 4 imágenes registrables" || fail "simulación: $(cat $T/dry)"

# 4) Registro real.
node "$ROOT/scripts/backfill-media-provenance.mjs" --psql $DB --apply > $T/r1 2>&1 || fail "el registro terminó con error: $(tail -5 $T/r1)"
R=$(sql "select string_agg(source||':'||validation||':'||coalesce(message_id::text,'-'), ',' order by source, path) from public.media_provenance")
EXP="chat_photo:pending:$M1,chat_photo:pending:$M2,portrait:pending:-,portrait:pending:-"
[ "$R" = "$EXP" ] && pass "registradas 2 fotos y 2 retratos, todas pending" || fail "registro inesperado: $R"
[ "$(sql "select count(*) from public.media_provenance where character_id = '$PA2'")" = 0 ] && pass "retrato con ruta de otro usuario: omitido" || fail "ruta ajena registrada"
[ "$(sql "select count(*) from public.media_provenance where path like '%subida%' or path like '%texto%' or path like '%prot%'")" = 0 ] \
  && pass "omitidos: mensaje del usuario, contenido no imagen y foto protegida" || fail "registró algo no permitido"
grep -q "foto protegida" $T/r1 && grep -q "no es WebP" $T/r1 && grep -q "ruta fuera" $T/r1 && pass "el informe explica cada omisión" || fail "informe incompleto"
OK=1; while IFS='|' read -r path sha; do
  [ "$(curl -s "$SB/__object?key=media/$path" | python3 -c "import json,sys; print(json.load(sys.stdin)['sha'])")" = "$sha" ] || OK=0
done < <(sql "select path||'|'||sha256 from public.media_provenance")
[ $OK = 1 ] && pass "el SHA-256 registrado coincide con el archivo almacenado" || fail "hash distinto"
[ "$(sql "select count(*) from public.media_provenance where mime = 'image/webp' and validated_at is null and checking_until is null")" = 4 ] && pass "mime detectado por contenido y sin validar" || fail "campos de validación"

# 5) Idempotencia y concurrencia.
node "$ROOT/scripts/backfill-media-provenance.mjs" --psql $DB --apply > $T/r2 2>&1 || fail "2ª ejecución con error"
grep -q '"registered": 0' $T/r2 && [ "$(sql "select count(*) from public.media_provenance")" = 4 ] && pass "2ª ejecución: 0 nuevas, sin duplicados" || fail "no idempotente"
sql "delete from public.media_provenance" >/dev/null
P=(); for i in 1 2 3; do node "$ROOT/scripts/backfill-media-provenance.mjs" --psql $DB --apply > $T/c$i 2>&1 & P+=($!); done; wait "${P[@]}"
[ "$(sql "select count(*) from public.media_provenance")" = 4 ] && pass "3 ejecuciones simultáneas: 4 registros, sin duplicados" || fail "duplicados en concurrencia"
[ "$(sql "select count(*) from (select bucket, path from public.media_provenance group by 1,2 having count(*) > 1) d")" = 0 ] || fail "ruta duplicada"

# 6) Archivos intactos y Storage solo leído.
[ "$(shas)" = "$BEFORE" ] && pass "archivos originales intactos (mismo hash y tamaño)" || fail "archivos modificados"
[ "$(curl -s "$SB/__uploads" | python3 -c "import json,sys; print(len(json.load(sys.stdin)))")" = "$UPLOADS0" ] && pass "el script no sube ni sobrescribe archivos" || fail "el script escribió en Storage"

# 7) Compatibilidad con el servidor (funciones de 0021 que usa el vídeo).
SHA=$(sql "select sha256 from public.media_provenance where source = 'portrait' and character_id = '$PA'")
ID=$(sql "select id from public.media_provenance where source = 'portrait' and character_id = '$PA'")
[ "$(sql "select count(*) from public.media_provenance_for_video('$A', '$PA', array['$M1','$M2']::uuid[], '{}')")" = 3 ] && pass "candidatas del vídeo: retrato + 2 fotos de esa pareja" || fail "candidatas"
[ "$(sql "select count(*) from public.media_provenance_for_video('$B', '$PA', array['$M1']::uuid[], '{}')")" = 0 ] && pass "otro usuario no ve esos registros" || fail "fuga entre usuarios"
[ "$(sql "select public.media_provenance_claim('$A', '$ID', '$SHA')")" = claimed ] && pass "comprobación única reclamable con el hash registrado" || fail "claim"
[ "$(sql "select public.media_provenance_claim('$A', '$ID', '$SHA')")" = busy ] || fail "busy"
[ "$(sql "select public.media_provenance_settle('$A', '$ID', '$SHA', 'verified')")" = verified ] && pass "resultado guardado ligado al hash (verified)" || fail "settle"
node "$ROOT/scripts/backfill-media-provenance.mjs" --psql $DB --apply > $T/r3 2>&1 || fail "3ª ejecución"
[ "$(sql "select validation from public.media_provenance where id = '$ID'")" = verified ] && pass "volver a ejecutar no pisa una validación ya hecha" || fail "pisó validación"
[ "$(sql "select n from public.account_residue('$A') where source = 'media_provenance'")" = 3 ] && pass "account_residue cuenta los registros del usuario" || fail "residue"

# 8) Archivo ausente: error informado y código de salida 1, sin registros parciales de esa imagen.
sql "insert into public.messages (conversation_id, role, kind, content, media_path) select c.id, 'assistant', 'image', 'x', '$A/$PA/falta.webp' from public.conversations c where c.character_id = '$PA'" >/dev/null
if node "$ROOT/scripts/backfill-media-provenance.mjs" --psql $DB --apply > $T/r4 2>&1; then fail "archivo ausente no detectado"; fi
grep -q "descarga 400" $T/r4 && [ "$(sql "select count(*) from public.media_provenance where path like '%falta%'")" = 0 ] && pass "archivo ausente: error y sin registro" || fail "archivo ausente"
