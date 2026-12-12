#!/usr/bin/env bash
# 0022 sobre datos existentes (esquema hasta 0021 con saldos, cuotas, reservas abiertas y cerradas, mensajes y
# movimientos): ningún saldo, cuota, reserva ni dato cambia al aplicarla. Únicos cambios esperados: columnas nuevas con
# su valor por defecto y la caducidad (expires_at) de las reservas de foto abiertas.
set -euo pipefail
DB=kascai_m0022
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PGOPTIONS="-c client_min_messages=warning"
T=$(mktemp -d); trap 'rm -rf $T; psql -q -d postgres -c "drop database if exists $DB" >/dev/null 2>&1 || true' EXIT
sql() { psql -X -t -A -v ON_ERROR_STOP=1 -d $DB -c "$1"; }
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/tests/db/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do case "$(basename "$f")" in 0022_*) continue ;; esac; psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f"; done
U=c22c2001-0c22-4c22-8c22-c22c0c22c201; P=c22c2002-0c22-4c22-8c22-c22c0c22c202
sql "insert into auth.users (id, email) values ('$U', 'm22-u@test.local'), ('$P', 'm22-p@test.local');
     select public.billing_ensure_user('$U'); select public.billing_ensure_user('$P');
     update public.trial_state set visible_photos_used = 1, blurred_photos_used = 1;
     select public.billing_log('$U', 'purchase', 30, 0, 'saldo'); select public.billing_log('$P', 'purchase', 12, 0, 'saldo');
     insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end) values ('$P', 'premium', 'active', now() - interval '3 days', now() + interval '27 days');" >/dev/null
sql "select public.billing_reserve('$U', 'photo', 'm22-photo-open-1', true); select public.billing_reserve('$U', 'photo', 'm22-photo-open-2', true);
     select public.billing_reserve('$U', 'video_5s', 'm22-video-open', true);
     select public.billing_capture('$U', (select hold_id from public.billing_reserve('$U', 'photo', 'm22-photo-done', true)));
     select public.billing_release('$U', (select hold_id from public.billing_reserve('$U', 'photo', 'm22-photo-failed', true)));
     select public.billing_reserve('$P', 'photo', 'm22-p-photo', false); select public.billing_reserve('$P', 'video_5s', 'm22-p-video', false);
     update public.generation_holds set created_at = created_at - interval '2 hours' where idempotency_key = 'm22-photo-open-2';" >/dev/null
SNAP="select 'wallets', user_id::text, balance || '/' || reserved from public.wallets
      union all select 'ledger', count(*)::text, coalesce(sum(balance_delta), 0) || '/' || coalesce(sum(reserved_delta), 0) from public.wallet_ledger
      union all select 'counters', user_id::text || ':' || kind, used::text from public.usage_counters
      union all select 'trial', user_id::text, visible_photos_used || '/' || blurred_photos_used || '/' || chat_messages_used || '/' || portrait_generations from public.trial_state
      union all select 'holds', idempotency_key, kind || '/' || status || '/' || source || '/' || credits || '/' || coalesce(settle_reason, '-') || '/' || coalesce(message_id::text, '-') from public.generation_holds
      union all select 'video_expiry', idempotency_key, expires_at::text from public.generation_holds where kind like 'video%'
      union all select 'subs', user_id::text, plan_id || '/' || status from public.subscriptions
      union all select 'settings', key, value::text from public.app_settings
      union all select 'prices', kind, credits || '/' || active from public.content_prices
      union all select 'plans', id, price_cents || '/' || monthly_photos || '/' || monthly_audio || '/' || monthly_videos from public.plans
      order by 1, 2"
sql "$SNAP" > $T/before
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$ROOT/supabase/migrations/0022_voice_billing.sql"
sql "$SNAP" | grep -Ev '^settings\|(photo|audio)\.hold_expiry_minutes\|' > $T/after
diff $T/before $T/after >/dev/null && echo "PASS: 0022 no cambia saldos, movimientos, cuotas, prueba gratuita, reservas, suscripciones, precios ni planes" \
  || { diff $T/before $T/after | head -20; echo "FAIL: 0022 ha cambiado datos existentes"; exit 1; }
[ "$(sql "select count(*) from public.app_settings where key in ('photo.hold_expiry_minutes', 'audio.hold_expiry_minutes')")" = 2 ] \
  && echo "PASS: 0022 solo añade los dos ajustes de caducidad" || { echo "FAIL: ajustes"; exit 1; }
[ "$(sql "select count(*) from public.wallets where voice_auto_credits")" = 0 ] && [ "$(sql "select count(*) from public.generation_holds where pending_message_id is not null")" = 0 ] \
  && echo "PASS: autorización de voz desactivada en todas las carteras existentes y ningún mensaje anotado" || { echo "FAIL: valores por defecto"; exit 1; }
[ "$(sql "select count(*) from public.generation_holds where kind = 'photo' and status = 'reserved' and expires_at = created_at + interval '10 minutes'")" = 3 ] \
  && [ "$(sql "select count(*) from public.generation_holds where kind = 'photo' and status <> 'reserved' and expires_at is not null")" = 0 ] \
  && echo "PASS: solo las 3 reservas de foto ABIERTAS reciben caducidad (10 min); las cerradas no cambian" || { echo "FAIL: caducidad de fotos abiertas"; exit 1; }
# Efecto en la siguiente operación: la foto abierta hace 2 h se libera (devuelve su crédito); las recientes siguen.
sql "select count(*) from public.billing_expire_holds(null, 50)" >/dev/null
[ "$(sql "select status from public.generation_holds where idempotency_key = 'm22-photo-open-2'")" = released ] \
  && [ "$(sql "select status from public.generation_holds where idempotency_key = 'm22-photo-open-1'")" = reserved ] \
  && [ "$(sql "select balance || '/' || reserved from public.wallets where user_id = '$U'")" = "29/6" ] \
  && echo "PASS: tras 0022, la foto abierta antigua se libera (crédito devuelto: reservado 7 → 6, saldo 29 intacto); la reciente sigue" \
  || { echo "FAIL: efecto en reservas abiertas: $(sql "select balance || '/' || reserved from public.wallets where user_id = '$U'")"; exit 1; }
