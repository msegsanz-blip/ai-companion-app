# Correos transaccionales de Kascai

Estado: **implementado y probado en local con simuladores (F2–F3). No activado.** La migración 0026 no está aplicada,
no hay variables configuradas en Vercel, no se ha enviado ningún correo real y Resend no se ha tocado.

El sistema OTP (Supabase Auth, `no-reply@kascai.com`) **no se ha modificado**: estos correos van aparte, por Resend, con
remitente `lofyou <no-reply@lofyou.com>` y respuesta a `info@lofyou.com` (desde 2026-12-29; antes `Kascai <info@kascai.com>` / `help@kascai.com`).

## Arquitectura

```
evento confirmado (Supabase / Stripe)          cola (Supabase)             envío (Resend)
───────────────────────────────────          ─────────────────           ──────────────────────
afterLogin (OTP y Google)         ─┐
chatTimeStatus (prueba agotada)    │  notifyEmail()   email_outbox     after() → processBatch → POST /emails
syncSubscription (webhook y sync)  ├────────────────▶ (0026, clave  ──▶ (Idempotency-Key = clave del correo)
grantPack (créditos abonados)      │  email_enqueue    única)          │
/api/billing/downgrade(/cancel)    │                                    └─ reintentos: siguiente evento, actividad
deleteAccount (tras borrar Auth)  ─┘                                       del chat (sweepEmails) y GET /api/email/dispatch
                                                                     webhook firmado de Resend → delivered / bounced
```

- **Fuente de verdad**: Stripe (estado de la suscripción, consultado en el momento) y Supabase. Nunca la redirección del
  navegador: los avisos de pago salen de `syncSubscription`/`grantPack`, que ya consultan Stripe o reciben el webhook
  firmado.
- **Idempotencia**: cada correo tiene una clave determinista (`welcome:<usuario>`, `plan_activated:<sub>`,
  `credits:<payment_intent>`…). `email_enqueue` guarda uno por clave (índice único); el webhook y la sincronización que
  ven el mismo cambio coinciden. Resend recibe la misma clave como `Idempotency-Key` (24 h), así que un reintento tras
  una respuesta perdida no duplica.
- **Concurrencia**: `email_claim` reserva con `FOR UPDATE SKIP LOCKED` y un plazo (120 s); `email_complete` solo actúa
  sobre registros en proceso (un resultado tardío no pisa a otro). Probado con 8 procesos simultáneos en PostgreSQL.
- **Estados**: `pending → processing → accepted` (aceptado por Resend) `→ delivered | bounced` (webhook de Resend);
  `failed` (permanente o tras 6 intentos) y `skipped` (no corresponde: ya tiene plan, sin destinatario, lista de pruebas…).
- **Reintentos**: transitorios (red, 429, 5xx, 409 concurrente) a 15 s, 45 s, 5 min, 15 min, 1 h y 6 h (7 intentos,
  respetando `Retry-After`); permanentes (400/401/403/422) a `failed` sin bucles. Un registro que vuelve sin completarse
  más de 9 veces pasa a `failed`. El primer reintento lo hace **la misma invocación** que envió (`followUp`, solo si hubo
  un error temporal, hasta `EMAIL_FOLLOWUP_MS` = 20 s). Los siguientes los hace el **planificador de Supabase** (0027).
- **Planificador de recuperación (0027, pg_cron + pg_net)**: cada minuto `public.email_dispatch_tick()` mira si hay
  correos vencidos (mismo criterio que `email_claim`: pendientes con su hora cumplida o reservas vencidas). Si no hay,
  no hace nada (ni HTTP ni Vercel). Si hay, hace **una** petición `GET /api/email/dispatch` con
  `Authorization: Bearer <CRON_SECRET>` (y `x-vercel-protection-bypass` en Preview), como mucho una cada 50 s, con
  bloqueo consultivo para que dos pasadas no coincidan. No es otro sistema de envío: el endpoint es el mismo, y respeta
  esperas, `Retry-After`, límite de intentos, reservas `SKIP LOCKED` e `Idempotency-Key`. URL y secretos en **Supabase
  Vault** (`kascai_email_dispatch_url`, `kascai_cron_secret`, opcional `kascai_vercel_bypass`); sin ellos no llama a
  nada. Supervisión: `select public.email_dispatch_status();` (sin secretos) y `cron.job_run_details`.
- **Instantánea**: los datos de cada plantilla (plan, precio, fechas, importe, saldo) se resuelven en el primer intento y
  se guardan; los reintentos envían lo mismo. Las condiciones de vigencia («ya se suscribió», «el impago se resolvió»,
  «eliminación en curso») se revisan en **cada** intento.
- **Sin dependencia de una tarea diaria**: cada correo se procesa justo después del evento (`after()`), y cada nuevo
  evento o webhook de Stripe barre también los pendientes. Además, la actividad normal del chat (`chatTimeStatus`:
  mensajes y latido) barre la cola como mucho una vez por minuto y por instancia (`sweepEmails`, `EMAIL_SWEEP_MS`), así
  que un reintento sale en cuanto se cumple su hora si hay usuarios activos. `GET /api/email/dispatch` (con
  `CRON_SECRET`) es la red de seguridad para reintentos cuando no hay actividad.
- **Bienvenida**: la verificación del código (`/api/auth/verify`) y la vuelta de Google (`/auth/callback`) llaman a
  `scheduleWelcome` justo después de crear la sesión (pedir un código no la dispara). Después de responder (no retrasa el
  acceso) lee la cuenta con la clave de servicio, comprueba que se verificó desde `EMAIL_WELCOME_SINCE`, encola
  `welcome:<usuario>` y hace el primer intento de envío en ese mismo momento. Accesos repetidos, en otros dispositivos o
  simultáneos dan `duplicate` (índice único) y Resend recibe la misma `Idempotency-Key`. Sin límite de 24 h: si encolar
  falló en el primer acceso, el siguiente lo encola.
- **Privacidad**: la cola guarda tipo, usuario, clave, estado, intentos, id de Resend, error y una semilla mínima (ids de
  plan, fechas, número de parejas que conserva). Nunca conversaciones, nombres de parejas, imágenes ni la dirección
  (salvo la confirmación de eliminación, cuya dirección se borra al terminar). Los logs solo llevan id, tipo, estado y
  código de error. El destinatario sale siempre de Supabase Auth, nunca del cliente de Stripe.
- **Seguridad**: claves solo en el servidor; no hay ningún endpoint público que envíe correos (el despacho no acepta
  destinatarios ni contenido); el webhook de Resend verifica la firma Svix (5 min de tolerancia); el de Stripe ya
  verificaba la suya. Si los correos fallan, nada de Kascai falla (todo se captura y se registra).

## Correos y eventos

| # | Tipo | Asunto | Evento que lo genera | Una sola vez por |
|---|------|--------|----------------------|------------------|
| 1 | `welcome` | Bienvenido a Kascai | Primer acceso verificado (OTP o Google) de una cuenta verificada desde `EMAIL_WELCOME_SINCE`; envío inmediato. Confirma el alta y lleva «Crear mi pareja» | cuenta |
| 2 | `trial_ended` | Tu prueba gratuita de Kascai ha finalizado | El servidor ve agotados los 30 min de la prueba (chat o latido). Se descarta si ya tiene plan | cuenta |
| 3 | `plan_activated` | Tu plan Basic de Kascai ya está activo | Alta confirmada por Stripe (webhook o sincronización) | suscripción |
| 4 | `plan_activated` | Tu plan Premium de Kascai ya está activo | Igual, plan Premium | suscripción |
| 5 | `plan_upgraded` | Tu plan Premium ya está disponible | Cambio a un plan más caro en la misma suscripción. Importe: vista previa de la próxima factura de Stripe (el portal usa `create_prorations`: el ajuste va a la próxima factura) | cambio |
| 6 | `downgrade_scheduled` | Hemos programado tu cambio de plan | `/api/billing/downgrade` tras programarlo en Stripe. Solo el número de parejas que conserva | schedule |
| 7 | `downgrade_effective` | Tu cambio al plan Basic se ha completado | Stripe aplica el plan más barato al final del periodo | periodo |
| 8 | `downgrade_canceled` | Hemos cancelado tu cambio de plan | `/api/billing/downgrade/cancel` cuando de verdad había un cambio programado | schedule |
| 9 | `subscription_canceled` | Hemos confirmado la cancelación de tu suscripción | `cancel_at_period_end` pasa a verdadero. Dice hasta cuándo sigue activo; nunca que ha terminado | cambio |
| 10 | `subscription_reactivated` | Tu suscripción de Kascai continúa activa | `cancel_at_period_end` vuelve a falso | cambio |
| 11 | `subscription_ended` | Tu suscripción de Kascai ha finalizado | Activa/impagada → cancelada/caducada. Conserva parejas, conversaciones y créditos (saldo real). No se envía si la cuenta se está eliminando | suscripción |
| 12 | `payment_failed` | No hemos podido procesar tu pago | Activa → impagada. Importe y fecha de reintento de la factura abierta de Stripe; botón a /planes (portal de pago). Se descarta si ya se resolvió | episodio |
| 13 | `credits_purchased` | Tu compra de créditos está confirmada | `billing_grant_purchase` = `granted` (créditos ya abonados). Créditos del paquete en `credit_packs`, importe pagado y saldo | pago |
| 14 | `account_deleted` | Confirmación de eliminación de tu cuenta de Kascai | Después de borrar la cuenta en Supabase Auth, a la dirección leída justo antes | eliminación |
| 15 | Recibos y facturas | — | **Stripe** (no se duplican). Ver «Stripe» abajo | — |

Renovaciones mensuales: sin correo de Kascai (el recibo es de Stripe).

## Archivos

Nuevos:
- `supabase/migrations/0026_email_outbox.sql` (**sin aplicar**) y `supabase/rollback/0026_rollback.sql`.
- `src/lib/email/`: `config.ts`, `kinds.ts`, `layout.ts`, `templates.ts`, `transitions.ts`, `outbox.ts`, `resend.ts`,
  `svix.ts` (puros, con pruebas unitarias) y `server.ts` (encolado, despacho, datos de Stripe/Supabase).
- `src/app/api/email/dispatch/route.ts` y `src/app/api/email/resend-webhook/route.ts`.
- `public/email/kascai-logo.png` (logotipo oficial completo, 744×247, mostrado a 248×82) y
  `scripts/generate-email-logo.mjs`.
- Pruebas: `tests/unit/email.test.ts`, `tests/db/email-outbox.test.sql`, `tests/db/email-concurrency.test.sh`,
  `tests/db/rollback-0026.test.sh`, `tests/e2e/email-e2e.js`, `tests/e2e/email-allowlist-e2e.js` (con lista y en
  Preview sin lista, `MODE=preview-sin-lista`), `tests/fakes/fake-resend.mjs`.

Modificados (solo para avisar; **sin cambiar la lógica de cobro, cuotas, créditos, parejas ni autenticación**):
- `src/lib/payments/webhook.ts`: lee la fila previa de la suscripción (solo con correos activos) y, tras `synced`,
  encola los avisos; tras `granted`, el de créditos.
- `src/lib/payments/downgrade.ts`: `cancelScheduledDowngrade` devuelve el id del schedule liberado (o null) en lugar de
  `true`/`false`, para avisar una sola vez. Mismo comportamiento en Stripe.
- `src/app/api/billing/downgrade/route.ts` y `.../downgrade/cancel/route.ts`: encolan el aviso tras el éxito.
- `src/lib/server/quotas.ts`: `chatTimeStatus` anota la prueba agotada (después de responder).
- `src/lib/auth/post-login.ts`: programa la bienvenida (después de responder; no cambia el acceso ni el destino).
- `src/lib/account/deletion.ts` y `src/app/api/account/delete/route.ts`: dependencia opcional `notifyDeleted`.
- `src/app/api/stripe/webhook/route.ts`: barrido de la cola tras procesar un evento.
- `src/lib/request-origin.ts` y `src/lib/age/public-paths.ts`: las dos rutas nuevas son servidor a servidor.
- Simuladores `tests/fakes/fake-supabase.mjs` y `fake-stripe.mjs`; `tests/db/run-tests.sh`,
  `tests/db/migration-0025.test.sh` (excluye las funciones `email_*`, que son de 0026), `tests/unit/account-deletion.test.ts`.

## Variables de entorno (pendientes; ninguna configurada)

| Variable | Valor | Notas |
|---|---|---|
| `EMAIL_NOTIFICATIONS` | `on` | Interruptor general. Sin ella no se encola ni se envía nada (por eso el código es compatible sin 0026). |
| `RESEND_API_KEY` | `re_…` (secreta) | Clave de Resend con permiso **solo de envío** («Sending access») y limitada al dominio `kascai.com`. Solo servidor. |
| `APP_BASE_URL` | p. ej. `https://kascai.com` | Origen de los enlaces de los correos. HTTPS obligatorio. |
| `EMAIL_ASSET_BASE_URL` | base HTTPS **pública** (puede llevar ruta) | El logotipo se pide en `<base>/email/kascai-logo.png`, p. ej. un bucket público de Supabase: `https://<ref>.supabase.co/storage/v1/object/public/email-assets`. Sin parámetros, fragmento ni credenciales. Por defecto `APP_BASE_URL`. La Preview está protegida (SSO): su logotipo no cargaría en un correo. |
| `EMAIL_WELCOME_SINCE` | fecha y hora ISO con zona, p. ej. `2027-01-15T10:00:00Z` | **Obligatoria para la bienvenida**: el momento de activación. Solo la reciben cuentas verificadas desde entonces (nunca las ya registradas). Sin ella no se envía ninguna. |
| `EMAIL_FOLLOWUP_MS` | opcional, por defecto `20000` | Tiempo que la invocación que envía sigue viva, solo tras un error temporal, para repetirlo a los 15 s. `0` lo desactiva (todo reintento quedaría al planificador). |
| `EMAIL_SWEEP_MS` | opcional, por defecto `60000` | Intervalo mínimo entre barridos de la cola con la actividad del chat (reintentos sin la tarea programada). |
| `EMAIL_ALLOWLIST` | p. ej. `tu@correo.com,@kascai.com` | **Obligatoria en Preview** (`VERCEL_ENV=preview`): sin ella, o vacía, no se envía a nadie. Solo se envía a esas direcciones exactas o dominios exactos (`@dominio`, sin subdominios); el resto queda `skipped: not_allowlisted` y no se reintenta. **No afecta al OTP** (lo envía Supabase Auth). Probado en `tests/e2e/email-allowlist-e2e.js`. |
| `RESEND_WEBHOOK_SECRET` | `whsec_…` (secreta) | Opcional: firma del webhook de Resend para registrar entregas y rebotes. |
| `EMAIL_FROM` / `EMAIL_REPLY_TO` | — | Opcionales; por defecto `lofyou <no-reply@lofyou.com>` e `info@lofyou.com`. |
| `CRON_SECRET` | ya existe | Lo usa `GET /api/email/dispatch`. |
| `RESEND_API_BASE` | — | Solo pruebas locales (simulador). **Nunca** en Vercel. |

## Resend: dominio y remitente

No se ha podido comprobar desde este entorno si `kascai.com` está verificado en Resend (sin acceso a la cuenta de Resend
ni resolución DNS desde el sandbox). Pasos exactos para comprobarlo:

1. Resend → **Domains**. Si `kascai.com` aparece como **Verified** (es probable, porque el OTP ya sale de
   `no-reply@kascai.com` por Resend), no hay que hacer nada más: cualquier dirección `@kascai.com` puede enviar,
   incluida `info@kascai.com`. **No hace falta crear un buzón para info@**: el remitente no necesita buzón y las
   respuestas van a `help@kascai.com` (buzón real en Nominalia) por `Reply-To`.
2. Si no está verificado: Add domain → `kascai.com` → región UE si se ofrece; añadir en el DNS de Nominalia los
   registros que muestre Resend (TXT `resend._domainkey` para DKIM, MX y TXT SPF en el subdominio `send`) y pulsar
   Verify. No tocar los MX del dominio raíz (son los de Nominalia para help@).
3. DMARC: si el dominio no tiene `_dmarc`, añadir `v=DMARC1; p=none; rua=mailto:help@kascai.com` (solo informes).
4. Crear una **API key nueva** solo para estos correos: permiso «Sending access», dominio `kascai.com`.
5. Webhook (opcional): Resend → Webhooks → `https://<dominio>/api/email/resend-webhook`, eventos `email.delivered`,
   `email.bounced`, `email.complained`; copiar el secreto a `RESEND_WEBHOOK_SECRET`. En la Preview protegida no llega
   (igual que el de Stripe, bloqueo B-11): los estados se quedan en `accepted`, que es suficiente para probar.
6. Límite del plan gratuito: 100 correos/día y 3.000/mes **compartidos con el OTP**. Revisar al acercarse al lanzamiento.

## Stripe: correos de Stripe (no se han modificado)

Kascai no envía recibos ni facturas. Antes de lanzar, en el Dashboard de Stripe **en modo LIVE** (en TEST Stripe no
envía correos a clientes): Settings → Business → **Customer emails**:
- «Successful payments» activado (recibo de cada cobro, renovaciones incluidas).
- «Refunds» activado.
- «Failed payments» (Billing → Revenue recovery → Emails): Kascai ya avisa del impago con enlace a su portal; para no
  duplicar, desactivar el correo de Stripe de pago fallido **o** dejarlo y asumir dos avisos. Recomendación: dejar el de
  Kascai y desactivar el de Stripe.
- «Upcoming renewal» y «Expiring card»: opcionales (no los duplica Kascai).

## Activación en Preview (F4; requiere autorización expresa, paso a paso)

1. **Revisión** de este documento, de las vistas previas y del diff.
2. **Migración 0026** en el Supabase real: antes, copia de seguridad (es solo una tabla y funciones nuevas; reversión
   probada en `supabase/rollback/0026_rollback.sql`). Comprobar `select count(*) from public.email_outbox` = 0.
3. **Resend**: comprobar el dominio (apartado anterior) y crear la API key de envío.
4. **Logotipo público**: elegir dónde servir `kascai-logo.png` sin SSO (opciones: Producción tras publicarlo allí, o
   un almacenamiento público). Hasta entonces los correos de Preview muestran el texto alternativo «Kascai».
5. **Variables en Vercel (solo Preview)**: `EMAIL_NOTIFICATIONS=on`, `RESEND_API_KEY`, `APP_BASE_URL=<URL de la
   Preview>`, `EMAIL_ASSET_BASE_URL`, `EMAIL_ALLOWLIST=<tu correo>`, `EMAIL_WELCOME_SINCE=<fecha y hora de activación,
   UTC>`.
6. **Commit, push a `claude/kascai-diseno` y despliegue en Preview**; comprobar READY y el SHA.
7. **Pruebas reales controladas** (solo a la lista de pruebas, Stripe TEST): registro nuevo (bienvenida), alta Basic
   con tarjeta de prueba (activación), compra de créditos de prueba, cancelación y reactivación en el portal (se avisa al
   volver a /planes, porque la Preview no recibe webhooks), bajada y su anulación, y eliminación de una cuenta de prueba.
   Revisar cada correo en Gmail, Outlook y Apple Mail.
8. **Planificador de recuperación (0027)**, después de 0026 y del despliegue:
   1. Supabase → Database → Extensions: activar `pg_cron` y `pg_net` (Vault ya está activo).
   2. Aplicar `supabase/migrations/0027_email_dispatch_cron.sql` (crea la tarea `kascai-email-dispatch`, cada minuto;
      sin secretos queda en `not_configured` y no llama a nada). Reversión: `supabase/rollback/0027_rollback.sql`.
   3. En el editor SQL de Supabase (nunca en el chat ni en el repositorio):
      `select vault.create_secret('https://<URL de la rama>/api/email/dispatch', 'kascai_email_dispatch_url');`
      `select vault.create_secret('<mismo valor que CRON_SECRET en Vercel>', 'kascai_cron_secret');`
      En Preview con protección de despliegues: crear en Vercel (Settings → Deployment Protection → Protection Bypass
      for Automation) un secreto y guardarlo: `select vault.create_secret('<secreto>', 'kascai_vercel_bypass');`
      Usar la URL estable de la rama (alias `…-git-claude-kascai-diseno-….vercel.app`), no la de un despliegue concreto.
   4. Comprobar: `select public.email_dispatch_status();` → `configured: true`; tras un correo pendiente vencido,
      `last_outcome = fired` y `last_http.status_code = 200`. Errores: 401 (secreto distinto de CRON_SECRET), 404 (falta
      CRON_SECRET en Vercel), 401/403 de Vercel o página de inicio de sesión (falta el bypass en Preview).
   5. Un solo proyecto de Supabase llama a una sola URL: si Preview y Producción comparten base, el planificador debe
      apuntar al entorno que tenga `EMAIL_NOTIFICATIONS=on` (los dos procesan la misma cola).

## Riesgos y limitaciones

- Probado solo con simuladores (Supabase, Stripe y Resend): **no** se ha validado la entrega real, el filtrado de spam
  ni el aspecto en Gmail, Outlook y Apple Mail reales (se han comprobado el HTML, los anchos 320/600/1024 px en Chromium
  y la versión de texto).
- Preview sin webhooks (SSO): los avisos de cambios hechos en el portal de Stripe salen cuando el usuario vuelve a
  /planes (sincronización), no al instante.
- Planificador: coste en Supabase ≈ una consulta indexada por minuto (1.440/día); llamadas a Vercel solo cuando hay
  correos vencidos. pg_net guarda las respuestas unas horas en `net._http_response`. La recuperación tarda como mucho
  ~1 minuto tras la hora del reintento. Probado en PostgreSQL local con pg_cron/pg_net/Vault imitados (sin las
  extensiones reales); la llamada HTTP sí se hizo de verdad (curl) contra la app local.
- Bienvenida: depende de `EMAIL_WELCOME_SINCE` (sin ella no hay bienvenidas) y de la marca de verificación de Supabase
  Auth (`email_confirmed_at`). Si Resend falla y nadie usa el chat ni llega ningún evento, el reintento espera a la
  tarea programada. Una cuenta eliminada y vuelta a crear con el mismo correo es otra cuenta y recibe otra bienvenida.
- Fin de prueba: lo detecta el servidor cuando consulta el tiempo (chat o latido); si el usuario agota la prueba y
  cierra justo en ese instante, el aviso sale en su siguiente consulta.
- Mejora de plan: el importe es el de la vista previa de la próxima factura de Stripe (incluye el prorrateo). Si Stripe
  no la devuelve, el correo no muestra importe (no se inventa).
- Eliminación de cuenta reanudada por la tarea de recuperación (`/api/account/deletions/resume`) después de un fallo:
  no envía confirmación (la dirección ya no existe). Caso raro y aceptado.
- Cuota de Resend compartida con el OTP (100/día en el plan gratuito).
