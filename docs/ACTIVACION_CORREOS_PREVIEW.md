# Activación de los correos transaccionales en Preview

Guía operativa para activar los correos en la Preview (`claude/kascai-diseno`) y hacer pruebas reales **sin tocar
Producción, `main`, Stripe LIVE ni usuarios reales**. Cada paso marcado con 🔐 necesita autorización expresa.
Diseño y variables: `docs/CORREOS_TRANSACCIONALES.md`.

URL estable de la rama (usar siempre esta, no la de un despliegue concreto):
`https://ai-companion-app-git-claude-kascai-diseno-msegsanz-blip.vercel.app` (en adelante `<PREVIEW>`).

## 0. Estado de partida (2026-12-15, comprobado en solo lectura)

| Punto | Estado |
| --- | --- |
| Supabase de Preview | `qqgsakmfmgzttwwoweog`. Auth solo admite la Preview y `localhost` como destinos; 1 cuenta y 0 suscripciones. |
| Aislamiento de Producción | **Sin confirmar en Vercel** (el token no tiene acceso: SAML). Ver paso 1. |
| Migraciones | 0001–0025 aplicadas; 0026 y 0027 pendientes. Réplica local idéntica (80 funciones, 25 políticas y 29 tablas iguales byte a byte); aplicar y revertir 0026/0027 deja la réplica idéntica. |
| Extensiones | pg_cron 1.6.4 y pg_net 0.20.4 disponibles (0027 las instala); Vault instalado, sin secretos `kascai_*`. |
| Token de Supabase de la sesión | **Solo lectura** (`supabase_read_only_user`): las migraciones y Vault se aplican desde el editor SQL. |
| Stripe TEST | 0 webhooks. Stripe LIVE: sin acceso (no se toca). |
| Resend | Sin acceso desde la sesión. El OTP sale por el SMTP de Supabase (`no-reply@kascai.com`) y **no se modifica**. |
| Logotipo | No está en `main`; la Preview lo protege con SSO. Ver paso 4. |
| Lista de pruebas | En Preview (`VERCEL_ENV=preview`) `EMAIL_ALLOWLIST` es obligatoria: sin ella no se envía a nadie. Probado. |

## 1. Confirmar el aislamiento (1 minuto, en Vercel)

Vercel → proyecto `ai-companion-app` → Settings → Environment Variables → buscar `NEXT_PUBLIC_SUPABASE_URL`:
- Si en **Production** no apunta a `qqgsakmfmgzttwwoweog` (o no existe): aislado. Continuar.
- Si Producción usa el mismo proyecto: **parar** y avisar. Las migraciones son aditivas (Producción no las usa) y los
  correos solo se activan en Preview con lista de pruebas, pero la decisión es tuya.

Comprobar también, en el mismo listado y solo para Preview, si ya existen `CRON_SECRET`, `STRIPE_WEBHOOK_SECRET`,
`RESEND_API_KEY` y `EMAIL_*`. **No sustituir** ninguno existente sin decidirlo antes.

## 2. 🔐 Migraciones 0026 y 0027 (editor SQL de Supabase)

1. Copia de seguridad: la instantánea de solo lectura previa ya está tomada (SHA-256 en el informe). Inmediatamente
   antes se repite y se compara.
2. Supabase → proyecto Kascai → SQL Editor → pegar **entero** `aplicar-0026-0027.sql` (lo entrega Claude: es 0026 +
   0027 + su registro, en una sola transacción; si falla algo no se aplica nada; si ya estaban aplicadas, se niega).
3. Resultado esperado al final: `email_dispatch_status` con `"configured": false` (sin secretos no llama a nada).
4. Claude verifica en solo lectura: registro 0026/0027, tablas, funciones, permisos, tarea `kascai-email-dispatch` y que
   el resto del esquema no ha cambiado.

Reversión: `supabase/rollback/0027_rollback.sql` y después `supabase/rollback/0026_rollback.sql`.

## 3. Resend (panel de Resend)

1. Domains → `kascai.com` → estado **Verified** (SPF y DKIM en verde). Si no, parar.
2. API Keys → Create API Key: nombre `kascai-preview-transaccional`, permiso **Sending access**, dominio `kascai.com`.
   Copiarla **directamente** a Vercel (paso 5). No pegarla en el chat. No reutilizar la clave del SMTP de Supabase.
3. Remitente `Kascai <info@kascai.com>` y respuesta `help@kascai.com`: ya son los valores por defecto del código; no hay
   que configurar nada más en Resend. El OTP (`no-reply@kascai.com`, SMTP de Supabase) no se toca.
4. Opcional (entregas y rebotes): Webhooks → Add endpoint →
   `<PREVIEW>/api/email/resend-webhook?x-vercel-protection-bypass=<BYPASS>` (paso 6) con los eventos
   `email.delivered`, `email.bounced` y `email.complained`. Su «Signing secret» (`whsec_…`) va a Vercel como
   `RESEND_WEBHOOK_SECRET`.

## 4. Logotipo accesible sin sesión

El código pide `<EMAIL_ASSET_BASE_URL>/email/kascai-logo.png` (la base puede llevar ruta). Opciones:
- **A. Bucket público en el Supabase de Preview** (recomendada): Storage → New bucket `email-assets`, **Public** →
  crear la carpeta `email` y subir `public/email/kascai-logo.png`. Base:
  `https://qqgsakmfmgzttwwoweog.supabase.co/storage/v1/object/public/email-assets`. Claude comprueba la URL sin sesión.
- **B. Sin cambios**: el archivo del repositorio (público en GitHub), base
  `https://raw.githubusercontent.com/msegsanz-blip/ai-companion-app/claude/kascai-diseno/public` (responde 200
  `image/png`). Solo para pruebas: depende de que el repositorio siga siendo público y de la rama.

## 5. 🔐 Variables en Vercel (solo Preview, rama `claude/kascai-diseno`)

Settings → Environment Variables → Add → Environment: **Preview** → «Preview branch»: `claude/kascai-diseno`.
Marcar como **Sensitive** las secretas. No tocar Production ni Development.

| Variable | Valor |
| --- | --- |
| `RESEND_API_KEY` | la clave del paso 3 (Sensitive) |
| `APP_BASE_URL` | `<PREVIEW>` |
| `EMAIL_ASSET_BASE_URL` | la base del paso 4 |
| `EMAIL_ALLOWLIST` | tus direcciones de prueba, separadas por comas (p. ej. `tu+kascai1@gmail.com,tu+kascai2@gmail.com`) |
| `EMAIL_WELCOME_SINCE` | fecha y hora UTC del momento de activación, p. ej. `2026-12-16T09:00:00Z` (las cuentas anteriores no reciben bienvenida) |
| `RESEND_WEBHOOK_SECRET` | opcional, del paso 3.4 (Sensitive) |
| `CRON_SECRET` | **solo si no existe ya en Preview**: un valor aleatorio largo (Sensitive) |
| `EMAIL_NOTIFICATIONS` | `on` — **la última**, después de las migraciones |

Los cambios de variables solo valen para despliegues nuevos: después hay que volver a desplegar la Preview (🔐 push o
«Redeploy» del último despliegue de la rama).

Nota: la lista **no** filtra los OTP (los envía Supabase Auth); las cuentas de prueba deben ser direcciones tuyas.

## 6. 🔐 Protección SSO solo para las llamadas de servidor

Vercel → Settings → Deployment Protection → **Protection Bypass for Automation** → crear un secreto (`<BYPASS>`).
No desprotege la aplicación: solo deja pasar la petición que lleva ese secreto (cabecera
`x-vercel-protection-bypass` o parámetro con el mismo nombre). Cada ruta, además, se autentica sola:
- planificador → `/api/email/dispatch`: `Authorization: Bearer <CRON_SECRET>` (+ cabecera de bypass desde Vault);
- Resend → `/api/email/resend-webhook`: firma Svix (`RESEND_WEBHOOK_SECRET`);
- Stripe TEST → `/api/stripe/webhook`: firma de Stripe (`STRIPE_WEBHOOK_SECRET`).

El secreto solo va a Vault (paso 7) y a las URL de webhook de Resend y Stripe TEST; nunca al chat ni al repositorio.

## 7. 🔐 Planificador pg_cron + pg_net (editor SQL de Supabase)

Después de 0027 y del despliegue con las variables:

```sql
select vault.create_secret('<PREVIEW>/api/email/dispatch', 'kascai_email_dispatch_url');
select vault.create_secret('<mismo valor que CRON_SECRET en Vercel Preview>', 'kascai_cron_secret');
select vault.create_secret('<BYPASS>', 'kascai_vercel_bypass');
select public.email_dispatch_status();  -- "configured": true
```

La tarea `kascai-email-dispatch` corre cada minuto, solo llama si hay correos vencidos y como mucho una vez cada 50 s.

## 8. Pruebas simuladas (hechas, sin servicios reales)

`tests/e2e/email-allowlist-e2e.js` (con lista y `MODE=preview-sin-lista`), `email-e2e.js`, `email-cron-e2e.js`,
`email-off-e2e.js`, unitarias y base de datos. Resultados en el informe de la sesión.

## 9. 🔐 Pruebas reales (solo Stripe TEST, solo direcciones de la lista)

Orden y resultado esperado (asunto exacto en `docs/CORREOS_TRANSACCIONALES.md`):

| # | Prueba | Cómo | Esperado |
| --- | --- | --- | --- |
| 1 | Bienvenida | Registro nuevo con `tu+kascai1@…` (código) y otra con Google si es tuya | Un correo en segundos; repetir el acceso no lo duplica |
| 2 | Activación de plan | /planes → Basic → tarjeta `4242 4242 4242 4242`, fecha futura, CVC cualquiera | «Tu plan Basic de Kascai ya está activo» |
| 3 | Cambio de plan | Subir a Premium; después programar la bajada a Basic y anularla | Correos de subida, bajada programada y anulación |
| 4 | Créditos | Comprar un paquete con la tarjeta de prueba | «Tu compra de créditos está confirmada», saldo correcto |
| 5 | Cancelación | Portal de Stripe → cancelar → volver a /planes; después reactivar | Confirmación de cancelación y de continuidad |
| 6 | Impago (opcional) | Tarjeta `4000 0000 0000 0341` en el portal + renovación con *test clock* | «No hemos podido procesar tu pago» (necesita el webhook TEST) |
| 7 | Recuperación sin actividad | En el editor SQL: `select public.email_enqueue('welcome', (select id from auth.users where email = '<tu+kascai1@…>'), 'prueba-recuperacion:' \|\| now());` y no usar la app | En ≤ 2 min llega una segunda bienvenida (solo a esa dirección de la lista): fila `accepted`, `email_dispatch_status` con `last_outcome = fired` y `last_http.status_code = 200` |
| 8 | Fuera de la lista | Registro con una dirección tuya **no** incluida en la lista | Fila `skipped: not_allowlisted`, ningún correo |
| 9 | Eliminación | Eliminar una cuenta de prueba desde Cuenta | Confirmación de eliminación |

Webhook de Stripe TEST (necesario para el 6; los demás funcionan al volver a /planes): Stripe → **modo Test** →
Developers → Webhooks → Add endpoint `<PREVIEW>/api/stripe/webhook?x-vercel-protection-bypass=<BYPASS>`. Su secreto
sustituiría `STRIPE_WEBHOOK_SECRET` de Preview si ya existe: decidirlo antes.

Revisión: cada correo en Gmail, Outlook y Apple Mail (logotipo, enlaces a `<PREVIEW>`, remitente, responder a
`help@kascai.com`). Consultas de control (solo lectura):
`select kind, status, last_error, attempts from public.email_outbox order by created_at desc limit 20;`

Al terminar: quitar `EMAIL_NOTIFICATIONS` de Preview o mantenerla solo con la lista. Las cuentas de prueba se eliminan
desde la propia app.
