#!/usr/bin/env bash
# Migración 0025 sobre datos existentes (esquema hasta 0024) y su reversión SEGURA (supabase/rollback/0025_rollback.sql).
#  · Transición: prueba anterior agotada (50 mensajes) → cerrada; prueba a medias → 30 min completos; quien tuvo plan →
#    sin prueba nueva. Ninguna pareja, conversación, recuerdo, archivo ni marca active cambia.
#  · Idempotente (aplicarla dos veces no falla ni cambia nada).
#  · Compatibilidad con el código desplegado: las funciones que llama siguen existiendo con la misma firma y resultado.
#  · Reversión: esquema igual al de 0024 salvo tablas/columnas nuevas conservadas, datos intactos (horas compradas
#    incluidas), funciones anteriores operativas; volver a aplicar 0025 recupera todo.
set -euo pipefail
DB=kascai_mig25
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PGOPTIONS="-c client_min_messages=warning"
T=$(mktemp -d); trap 'rm -rf $T; psql -q -d postgres -c "drop database if exists $DB" >/dev/null 2>&1 || true' EXIT
sql() { psql -X -t -A -v ON_ERROR_STOP=1 -d $DB -c "$1"; }
fail() { echo "FAIL: $1"; exit 1; }
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/tests/db/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do [ "$((10#$(basename "$f" | cut -c1-4)))" -le 24 ] || continue; psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f"; done

A=a5a5a5a5-0000-4a5a-8a5a-00000000000a   # prueba agotada (50 mensajes)
B=a5a5a5a5-0000-4a5a-8a5a-00000000000b   # prueba a medias (10 mensajes)
C=a5a5a5a5-0000-4a5a-8a5a-00000000000c   # Premium activo con 3 parejas
D=a5a5a5a5-0000-4a5a-8a5a-00000000000d   # Basic cancelado con 2 parejas (una bloqueada por 0019)
E=a5a5a5a5-0000-4a5a-8a5a-00000000000e   # sin plan con 2 parejas activas (0019 aún no lo había ajustado: no ha entrado)
sql "insert into auth.users (id, email) values ('$A','a@t.local'),('$B','b@t.local'),('$C','c@t.local'),('$D','d@t.local'),('$E','e@t.local');
     select public.billing_ensure_user(u) from unnest(array['$A','$B','$C','$D','$E']::uuid[]) u;
     update public.trial_state set chat_messages_used = 50, visible_photos_used = 1 where user_id = '$A';
     update public.trial_state set chat_messages_used = 10 where user_id = '$B';
     insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end) values
       ('$C', 'premium', 'active', now() - interval '3 days', now() + interval '27 days'),
       ('$D', 'basic', 'active', now() - interval '3 days', now() + interval '27 days');" >/dev/null
mk() { sql "select public.partner_create('$1', gen_random_uuid(), '$2', 'Descripción física de $2', 30, '$1/$2/portrait.webp', 'f-calida')" >/dev/null; }
mk $A Ana; mk $B Bea; mk $C Cris; mk $C Dana; mk $C Eva; mk $D Fe; mk $D Gala
sql "update public.subscriptions set status = 'canceled' where user_id = '$D'; select public.partners_reconcile('$D');" >/dev/null
# E: dos parejas activas sin plan, sin pasar por partner_create ni reconcile (estado antiguo sin ajustar).
sql "insert into public.characters (id, user_id, name, appearance, age, portrait_path, active) values
       (gen_random_uuid(), '$E', 'Hana', 'Descripción', 30, '$E/h/portrait.webp', true), (gen_random_uuid(), '$E', 'Iris', 'Descripción', 30, '$E/i/portrait.webp', true);
     insert into public.conversations (user_id, character_id) select user_id, id from public.characters where user_id = '$E';" >/dev/null
sql "insert into public.messages (conversation_id, role, kind, content) select v.id, 'user', 'text', 'mensaje ' || i from public.conversations v, generate_series(1, 20) i;
     insert into public.memories (conversation_id, fact) select v.id, 'recuerdo de ' || v.id from public.conversations v;
     insert into public.media_items (user_id, character_id, kind, original_path, original_bucket, locked)
       select c.user_id, c.id, 'photo', c.user_id || '/' || c.id || '/f.webp', 'media', false from public.characters c;
     select public.billing_log('$D', 'purchase', 7, 0, 'saldo');" >/dev/null
[ "$(sql "select count(*) from public.characters where not active")" = "1" ] || fail "preparación: 0019 debía haber bloqueado 1 pareja de D"
D_ON=$(sql "select name from public.characters where user_id = '$D' and active")
D_OFF=$(sql "select name from public.characters where user_id = '$D' and not active")

# Comprobación previa (solo lectura) con el esquema anterior: clasifica las cuentas sin tocar nada.
PRE=$(psql -X -q -t -A -F: -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/checks/0025_preflight.sql" | tr '\n' ' ' | sed 's/ *$//')
[ "$PRE" = "conserva_eleccion:1 debera_elegir:1 sin_cambios:3" ] && echo "PASS: comprobación previa: 3 sin cambios, 1 conserva su elección (D), 1 deberá elegir (E) [$PRE]" || fail "comprobación previa: $PRE"
HASH="select md5(string_agg(t, '|' order by t)) from (
  select 'c:' || id || name || appearance || active || last_used_at || portrait_path || coalesce(voice_id, '') t from public.characters union all
  select 'v:' || id || character_id from public.conversations union all
  select 'm:' || id || content from public.messages union all
  select 'r:' || id || fact from public.memories union all
  select 'i:' || id || original_path || locked from public.media_items union all
  select 'w:' || user_id || balance || reserved from public.wallets union all
  select 's:' || user_id || plan_id || status from public.subscriptions) x"
BEFORE=$(sql "$HASH")
pg_dump -s -d $DB | grep -v '^--' | grep -Ev '^.(un)?restrict ' | sed '/^$/d' > $T/before.schema

psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/migrations/0025_plans_quotas_credits.sql"
[ "$(sql "$HASH")" = "$BEFORE" ] && echo "PASS: 0025 no modifica parejas (ni active), conversaciones, mensajes, recuerdos, multimedia, saldos ni suscripciones" || fail "0025 alteró datos existentes"
[ "$(sql "select trial_closed_at is not null from public.trial_state where user_id = '$A'")" = "t" ] && [ "$(sql "select public.trial_available('$A')")" = "f" ] \
  && echo "PASS: transición: prueba anterior agotada (50 mensajes) → no recibe otra" || fail "transición A"
[ "$(sql "select public.trial_available('$B')")" = "t" ] && [ "$(sql "select included_remaining from public.chat_time_status('$B')")" = "1800" ] \
  && echo "PASS: transición: prueba a medias → 30 minutos completos" || fail "transición B"
[ "$(sql "select public.trial_available('$C')::text || public.trial_available('$D')::text")" = "falsefalse" ] \
  && [ "$(sql "select state from public.account_entitlement('$C')")" = "plan" ] && [ "$(sql "select state from public.account_entitlement('$D')")" = "credits_only" ] \
  && echo "PASS: transición: quien contrató un plan no recupera la prueba (activo → plan; cancelado → credits_only)" || fail "transición C/D"
[ "$(sql "select public.partner_interactive('$D', id) from public.characters where user_id = '$D' and name = '$D_ON'")" = "active" ] \
  && [ "$(sql "select public.partner_interactive('$D', id) from public.characters where user_id = '$D' and name = '$D_OFF'")" = "not_selected" ] \
  && [ "$(sql "select public.partner_access('$D', id) from public.characters where user_id = '$D' and name = '$D_ON'")" = "active" ] \
  && [ "$(sql "select count(*) from public.characters where user_id = '$D' and deleted_at is null")" = "2" ] \
  && echo "PASS: transición sin bloqueos: D sigue hablando con la pareja que tenía activa (también con el código anterior); la otra se conserva y puede cambiar su elección" || fail "transición D parejas"
[ "$(sql "select string_agg(public.partner_interactive('$E', id), ',') from public.characters where user_id = '$E'")" = "selection_required,selection_required" ] \
  && [ "$(sql "select count(*) from public.characters where user_id = '$E'")" = "2" ] \
  && echo "PASS: transición: la cuenta sin ajustar (detectada en la comprobación previa) elige; no se borra ni se elige nada automáticamente" || fail "transición E"

[ "$(sql "select included_remaining from public.chat_time_status('$C')")" = "180000" ] && echo "PASS: transición: Premium activo con sus 50 h del periodo" || fail "transición C tiempo"

psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/migrations/0025_plans_quotas_credits.sql"
[ "$(sql "$HASH")" = "$BEFORE" ] && echo "PASS: 0025 es idempotente (aplicarla dos veces no falla ni cambia datos)" || fail "0025 no es idempotente"
[ "$(sql "select public.partners_select('$D', array(select id from public.characters where user_id = '$D' and name = '$D_OFF'))")" = "ok" ] \
  && [ "$(sql "select public.partner_interactive('$D', id) from public.characters where user_id = '$D' and name = '$D_OFF'")" = "active" ] \
  && [ "$(sql "select public.partner_interactive('$D', id) from public.characters where user_id = '$D' and name = '$D_ON'")" = "not_selected" ] \
  && [ "$(sql "select count(*) from public.characters where user_id = '$D' and active")" = "1" ] \
  && echo "PASS: transición: en cuanto el usuario elige, manda su elección (la marca anterior no se modifica)" || fail "transición D elección"
sql "delete from public.partner_selection where user_id = '$D'" >/dev/null

# Compatibilidad con el código desplegado: cada función que llama el servidor existe y responde con el formato anterior.
# Las funciones email_* son de 0026 (correos): el servidor solo las llama con EMAIL_NOTIFICATIONS=on y sus pruebas están
# en email-outbox.test.sql; aquí se comprueba el código frente a 0025.
RPCS=$(grep -rhoE '\brpc(Text)?\(\s*(session,\s*)?"[a-z_0-9]+"' "$ROOT/src" | grep -oE '"[a-z_0-9]+"' | tr -d '"' | grep -v '^email_' | sort -u)
for f in $RPCS; do [ "$(sql "select count(*) from pg_proc where proname = '$f' and pronamespace = 'public'::regnamespace")" -ge 1 ] || fail "falta la función $f que llama el servidor"; done
echo "PASS: compatibilidad: las $(echo "$RPCS" | wc -w) funciones que llama el código actual existen"
[ "$(sql "select pg_get_function_result('public.partners_state(uuid)'::regprocedure)")" = "TABLE(plan_limit integer, account_max integer, held integer, active_count integer)" ] \
  && [ "$(sql "select pg_get_function_result('public.billing_reserve_voice(uuid,integer,text,uuid)'::regprocedure)")" = "TABLE(outcome text, hold_id uuid, source text, credits integer, kind text, auto_enabled boolean)" ] \
  && [ "$(sql "select pg_get_function_result('public.billing_chat_message(uuid)'::regprocedure)")" = "TABLE(outcome text, used_count integer, max_allowed integer)" ] \
  && [ "$(sql "select public.partner_access('$C', id) from public.characters where user_id = '$C' limit 1")" = "active" ] \
  && [ "$(sql "select outcome from public.billing_chat_message('$B')")" = "allowed" ] && [ "$(sql "select outcome from public.billing_chat_message('$A')")" = "trial_limit" ] \
  && [ "$(sql "select outcome || '/' || kind from public.billing_reserve_voice('$D', 900, 'mig25-voice-1')")" = "confirmation_required/audio" ] \
  && echo "PASS: compatibilidad: firmas y resultados anteriores (parejas, chat por mensajes, voz) siguen funcionando" || fail "compatibilidad de firmas"

# Datos creados con 0025 antes de revertir: una hora comprada y una petición de retención.
[ "$(sql "select outcome from public.chat_buy_hour('$D', 'mig25-hour-0001', true)")" = "purchased" ] || fail "compra de hora antes de revertir"
sql "select public.partners_select('$D', array[(select id from public.characters where user_id = '$D' and name = 'Fe')])" >/dev/null
BEFORE2=$(sql "$HASH")

psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/rollback/0025_rollback.sql"
pg_dump -s -d $DB | grep -v '^--' | grep -Ev '^.(un)?restrict ' | sed '/^$/d' > $T/after.schema
# Diferencias permitidas: las tablas, columnas, índices, restricciones y políticas de las tablas NUEVAS (se conservan).
EXTRA=$(diff $T/before.schema $T/after.schema | grep '^[<>]' \
  | grep -vE 'content_prices_kind_check|usage_counters_kind_check|wallet_ledger_entry_type_check|chat_time|usage_events|partner_selection|partner_retention|monthly_chat_seconds|chat_seconds_used|trial_closed_at|deleted_at|deleted_by_request|characters_deleted|chat_hour|chat_seconds|spend' \
  | grep -vE '^> +(user_id uuid|created_at timestamp|updated_at timestamp|id (uuid|bigint)|op text|plan_id text|period_start|source text|units integer|credits integer|tokens_(in|out)|est_cost_usd|outcome text|idempotency_key|hold_id|character_id|finished_at|last_event_at|busy_since|extra_seconds|character_ids|target_plan|keep_ids|status text|provider_ref|confirmed_at|applied_at|closed_at|close_reason|CONSTRAINT|\)|ALTER TABLE|ADD CONSTRAINT|ON DELETE|CREATE (UNIQUE )?INDEX|CREATE POLICY|CREATE SEQUENCE|START WITH|INCREMENT BY|NO M(IN|AX)VALUE|CACHE 1|OWNED BY|ALTER SEQUENCE|USING|FOR SELECT|\);|[a-z_]+ (text|integer|uuid|timestamp|numeric)|PRIMARY KEY|FOREIGN KEY|UNIQUE|CHECK|NOT NULL|DEFAULT|WHERE|REFERENCES)' || true)
# Las restricciones ampliadas (nuevos tipos chat_hour, chat_seconds, spend) se conservan para no invalidar datos guardados.
MISSING=$(diff $T/before.schema $T/after.schema | grep '^<' | grep -vE 'content_prices_kind_check|usage_counters_kind_check|wallet_ledger_entry_type_check' || true)
[ -z "$EXTRA" ] && [ -z "$MISSING" ] \
  && echo "PASS: reversión de 0025: esquema igual al de 0024 salvo tablas y columnas nuevas conservadas" \
  || { echo "$EXTRA" | head -30; echo "$MISSING" | head; fail "reversión de 0025: el esquema difiere"; }
[ "$(sql "$HASH")" = "$BEFORE2" ] && [ "$(sql "select extra_seconds from public.chat_time where user_id = '$D'")" = "3600" ] \
  && [ "$(sql "select count(*) from public.usage_events where user_id = '$D' and op = 'chat_hour'")" = "1" ] \
  && echo "PASS: reversión de 0025: no se pierde ningún dato (parejas, mensajes, recuerdos, multimedia, saldo, horas compradas)" || fail "reversión: datos alterados"
[ "$(sql "select monthly_audio || '/' || monthly_videos from public.plans where id = 'basic'")" = "0/0" ] \
  && [ "$(sql "select outcome || '/' || credits from public.billing_reserve('$D', 'audio_long', 'mig25-long-0001')")" = "confirmation_required/2" ] \
  && [ "$(sql "select public.partners_limit('$D')")" = "1" ] && [ "$(sql "select count(*) from public.characters where user_id = '$D'")" = "2" ] \
  && echo "PASS: tras la reversión, las funciones anteriores (0019/0022) operan como antes sin borrar parejas" || fail "funciones anteriores tras la reversión"

psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/migrations/0025_plans_quotas_credits.sql"
[ "$(sql "select extra_seconds from public.chat_time where user_id = '$D'")" = "3600" ] && [ "$(sql "select state from public.account_entitlement('$D')")" = "credits_only" ] \
  && [ "$(sql "select monthly_audio || '/' || monthly_videos from public.plans where id = 'basic'")" = "10/1" ] \
  && [ "$(sql "select outcome from public.chat_buy_hour('$D', 'mig25-hour-0001', true)")" = "completed" ] \
  && echo "PASS: volver a aplicar 0025 tras la reversión recupera la funcionalidad con los datos intactos (sin volver a cobrar)" || fail "reaplicar 0025"
