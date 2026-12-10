#!/usr/bin/env bash
# Prueba real de la migración 0019 sobre datos ya existentes: un usuario con su pareja, conversación, mensajes, memoria
# y una foto bloqueada creados ANTES de 0019 conserva todo intacto; su pareja queda activa, la foto queda asociada a
# ella y sus retratos usados no le impiden crear la segunda pareja.
set -euo pipefail
DB=kascai_mp_migration
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PGOPTIONS="-c client_min_messages=warning"
U=abababab-abab-4bab-8bab-abababababab
C=cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/tests/db/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
  case "$(basename "$f")" in 0019_*|002*) continue;; esac
  psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f"
done
psql -X -q -v ON_ERROR_STOP=1 -d $DB <<SQL >/dev/null
insert into auth.users (id, email) values ('$U', 'existente@test.local');
select public.billing_ensure_user('$U');
update public.trial_state set portrait_generations = 5 where user_id = '$U';
insert into public.characters (id, user_id, name, appearance, age, portrait_path, voice_id) values ('$C', '$U', 'Lucy', 'Mujer morena de ojos verdes', 30, '$U/$C/portrait.webp', 'f-calida');
insert into public.conversations (id, user_id, character_id, memory) values ('efefefef-efef-4fef-8fef-efefefefefef', '$U', '$C', '["vive en Madrid"]');
insert into public.media_items (id, user_id, kind, original_path, original_bucket, preview_path, locked) values ('a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0', '$U', 'photo', '$U/o.webp', 'locked', '$U/p.webp', true);
insert into public.messages (conversation_id, role, kind, content, media_item_id) values
  ('efefefef-efef-4fef-8fef-efefefefefef', 'user', 'text', 'hola', null),
  ('efefefef-efef-4fef-8fef-efefefefefef', 'assistant', 'image', 'foto', 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0');
SQL
BEFORE=$(psql -X -t -A -d $DB -c "select count(*) || '/' || (select memory::text from public.conversations where user_id = '$U') from public.messages")
for f in "$ROOT"/supabase/migrations/0019_*.sql; do psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f"; done
AFTER=$(psql -X -t -A -d $DB -c "select count(*) || '/' || (select memory::text from public.conversations where user_id = '$U') from public.messages")
STATE=$(psql -X -t -A -d $DB -c "select c.active || '|' || (c.last_used_at is not null) || '|' || c.name || '|' || c.portrait_path || '|' || (select character_id from public.media_items where user_id = '$U') || '|' || (select portrait_generations from public.trial_state where user_id = '$U') from public.characters c where c.user_id = '$U'")
[ "$BEFORE" = "$AFTER" ] && echo "PASS: 0019 conserva los mensajes y la memoria de la pareja existente ($AFTER)" || { echo "FAIL: datos cambiados ($BEFORE → $AFTER)"; exit 1; }
[ "$STATE" = "true|true|Lucy|$U/$C/portrait.webp|$C|0" ] && echo "PASS: 0019 deja la pareja existente activa, intacta y con su foto bloqueada asociada" || { echo "FAIL: estado tras 0019 ($STATE)"; exit 1; }
R=$(psql -X -t -A -d $DB -c "select public.partner_create('$U', gen_random_uuid(), 'Nora', 'Mujer rubia de ojos azules', 28, '$U/x/portrait.webp', null)")
[ "$R" = "plan_limit" ] && echo "PASS: sin plan, la cuenta migrada sigue con 1 pareja activa (la 2.ª requiere plan)" || { echo "FAIL: creación tras migrar ($R)"; exit 1; }
psql -q -d postgres -c "drop database $DB"
