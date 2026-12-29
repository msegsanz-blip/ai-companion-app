# Correos de Supabase Auth: Kascai → lofyou (preparado, sin aplicar)

Proyecto `qqgsakmfmgzttwwoweog`. Supabase Auth es compartido con Producción, pero el código de Producción (`main` y
`claude/festive-cannon-su0pbp`) no usa acceso por correo (ni `signInWithOtp`, ni `signUp`, ni enlaces de Auth): el cambio
solo afecta a quien pide un código en la Preview. Nada de este directorio contiene secretos.

## Qué usa la app
`/api/auth/otp` → `signInWithOtp({ email, shouldCreateUser: true })`; `/api/auth/verify` → `verifyOtp({ type: "email" })`.
Cuenta nueva: plantilla **Confirm signup** (`confirmation`); cuenta existente: **Magic Link** (`magic_link`). Ambas deben
contener `{{ .Token }}` (código de 6 dígitos). Google usa OAuth y no envía correo.

## Copia de la configuración actual (`copia-kascai/`)
- SMTP (datos del titular): host `smtp.resend.com`, puerto `465`, usuario `resend`, remitente `no-reply@kascai.com`,
  nombre `Kascai`. Contraseña: clave de Resend «Kascai Supabase SMTP» (no recuperable desde Resend).
- `plantilla-codigo-actual.html`: cuerpo actual de la plantilla del código, reconstruido byte a byte desde tres correos
  reales entregados por Resend (21–29 dic.; el código sustituido por `{{ .Token }}`). Asunto: `Tu código de acceso a Kascai`.
  Los tres coinciden, también el de una cuenta nueva, así que «Confirm signup» y «Magic Link» usan hoy el mismo texto.
  No tiene enlaces ni imágenes. Las plantillas que no se envían (Invite, Reset password, Change email, Reauthentication)
  no se pueden leer sin acceso al panel: copiarlas allí si se quieren conservar.

## Plantillas nuevas
Generadas con `node --experimental-strip-types scripts/generate-auth-email-templates.ts` (mismo diseño que los correos de
la app; logotipo de lofyou desde Supabase Storage).

| Plantilla del panel | Archivo | Asunto | Variable |
| --- | --- | --- | --- |
| Confirm signup | `confirmation.html` | Tu código de acceso a lofyou | `{{ .Token }}` |
| Magic Link | `magic_link.html` | Tu código de acceso a lofyou | `{{ .Token }}` |
| Reauthentication | `reauthentication.html` | Tu código de verificación de lofyou | `{{ .Token }}` |
| Invite user | `invite.html` | Te han invitado a lofyou | `{{ .ConfirmationURL }}` |
| Reset password | `recovery.html` | Restablece tu acceso a lofyou | `{{ .ConfirmationURL }}` |
| Change email address | `email_change.html` | Confirma tu nuevo correo en lofyou | `{{ .ConfirmationURL }}` |

Sin enlaces que dependan de la «Site URL» y sin «responde a este correo» (el SMTP de Supabase no admite Reply-To).
`auth-templates.json`: los mismos asuntos y cuerpos con los nombres de la API de gestión (`mailer_*`).

## Aplicar (cuando se autorice)
1. Resend → API Keys → `lofyou-supabase-smtp`: comprobar permiso «Sending access» y dominio `lofyou.com` o «All domains».
2. Supabase → Authentication → Emails → SMTP Settings, en **un solo guardado**: Sender email `no-reply@lofyou.com`,
   Sender name `lofyou`, Password = valor de `lofyou-supabase-smtp` (pegado desde Resend). Host, puerto, usuario e
   intervalo sin cambios.
3. Prueba: un código en `/acceder` con una dirección propia → remitente `lofyou <no-reply@lofyou.com>`, aún con el texto Kascai.
4. Templates → «Magic Link»: asunto y cuerpo de `magic_link.html` → guardar → pedir otro código y comprobar que funciona.
5. Igual con «Confirm signup» (`confirmation.html`) y, opcionalmente, el resto.

## Volver atrás
- Plantillas: pegar `copia-kascai/plantilla-codigo-actual.html` con el asunto `Tu código de acceso a Kascai`. Inmediato.
- SMTP: Sender email `no-reply@kascai.com`, nombre `Kascai`, y una contraseña válida para `kascai.com`:
  - si `lofyou-supabase-smtp` tiene «All domains», basta con cambiar remitente y nombre (inmediato);
  - si su dominio es solo `lofyou.com`, hace falta el valor de la clave antigua o crear en Resend otra clave de envío
    para `kascai.com` (1 minuto). Las claves antiguas no se desactivan.

## Copia completa por API (2026-12-29)
`copia-kascai/config-auth-completa.json`: configuración de Auth leída con la API de gestión (`GET /v1/projects/…/config/auth`),
207 campos, **sin** los 37 secretos (`smtp_pass`, `*_secret(s)`, claves de SMS). Comprobado: «Confirm signup» y «Magic Link»
son idénticas a `plantilla-codigo-actual.html`; Invite, Reset password, Change email y Reauthentication son las de serie
de Supabase (en inglés). `site_url` y la lista de redirección apuntan solo a la Preview (y localhost).

## Aplicación por API (tras la aprobación)
1. Plantillas: `PATCH config/auth` con `auth-templates.json` (12 campos `mailer_*`). Se comprueba la respuesta.
2. SMTP: crear en Resend una clave de **solo envío limitada a lofyou.com** y pasarla directamente a `smtp_pass` en el
   mismo `PATCH` que `smtp_admin_email=no-reply@lofyou.com` y `smtp_sender_name=lofyou` (host, puerto y usuario sin tocar).
   El valor nunca se muestra ni se guarda. `lofyou-supabase-smtp` no puede usarse: Resend no vuelve a mostrar su valor.
3. Volver atrás: `PATCH` con los 12 campos y el remitente de la copia; para la contraseña, una clave de envío limitada
   a kascai.com creada en ese momento. Ninguna clave existente se borra ni se desactiva.

## Aplicado (2026-12-29, 14:56 UTC, por API, con autorización)
- 12 campos de plantillas (asunto y cuerpo de Confirm signup, Magic Link, Reauthentication, Invite, Reset password y
  Change email) = `auth-templates.json`.
- SMTP: `smtp_admin_email=no-reply@lofyou.com`, `smtp_sender_name=lofyou`, `smtp_pass` = clave nueva de Resend
  `lofyou-supabase-auth-smtp` (solo envío, dominio lofyou.com). Valor no mostrado ni guardado. Host, puerto y usuario sin cambios.
- Relectura por API: plantillas y SMTP como se esperaba. Los demás 193 campos comparados con la copia, iguales salvo
  `mailer_*_custom_contents`, indicadores que Supabase marca solos al personalizar una plantilla (ahora las seis).
- Sin cambios: usuarios, sesiones, métodos de acceso, Site URL, redirecciones, caducidad del código, otras claves.
- Reversión preparada: restaurar los 14 campos (12 de plantillas + remitente) de `copia-kascai/` y, como contraseña,
  una clave nueva de solo envío para kascai.com creada en el momento.

## Prueba real y cierre (2026-12-29)
- El titular pidió un código en la Preview e inició sesión correctamente.
- Resend: correo `01a2c251-828e…`, 15:00 UTC, de `"lofyou" <no-reply@lofyou.com>`, asunto «Tu código de acceso a lofyou»,
  **delivered**, enviado por SMTP (`resend-smtp`) con la clave `lofyou-supabase-auth-smtp` (último uso 15:02 UTC).
  Plantilla «Confirm signup» (cuenta nueva): logotipo de lofyou, código, `info@lofyou.com`, sin enlaces ni «Kascai».
- Registros de Auth (14:50–16:30 UTC, 66 eventos): ningún error; `/otp` 200, `/verify` 200, `/token` 200. Solo avisos de
  la plataforma (DEPRECATION NOTICE de GoTrue) al recargar la configuración tras los dos cambios; no los causa el correo.
- Estado final: correos de la app y de acceso salen como lofyou. Sin más cambios de configuración. El token de gestión
  de Supabase usado para esta migración puede revocarse; las claves `lofyou-supabase-smtp` (sin usar) y las de Kascai
  siguen activas hasta que el titular decida.
