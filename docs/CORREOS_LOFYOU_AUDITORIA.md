# Correos: cambio de remitente a lofyou — auditoría y plan

Fecha: 2026-12-29. Auditoría **solo de lectura**: no se ha modificado Resend, Supabase, Vercel, DNS ni Producción.

Objetivo: todos los correos automáticos salen como `lofyou <no-reply@lofyou.com>`, con respuesta a `info@lofyou.com`.

## 1. Estado actual (comprobado)

### Resend (API, solo lectura)
| Punto | Estado |
| --- | --- |
| Dominios | Solo `kascai.com`: **verified**, región `eu-west-1`, envío activado. |
| `lofyou.com` | **No está añadido** en Resend. |
| Claves de API | `Kascai Supabase SMTP` (03-12), `Kascai Configuracion` y `Kascai Claude Configuracion` (15-12) y `kascai-preview-transaccional` (16-12). La API no muestra si cada clave está restringida a un dominio. |
| Envíos (últimos 90) | 50 de `"Kascai" <no-reply@kascai.com>` (código de acceso de Supabase, sin Reply-To) y 40 de `Kascai <info@kascai.com>` (correos de la app, Reply-To `help@kascai.com`). |

Registros DNS que usa `kascai.com` (los de `lofyou.com` serán del mismo tipo; la clave DKIM será distinta):

| Tipo | Nombre | Valor |
| --- | --- | --- |
| TXT (DKIM) | `resend._domainkey` | `p=…` (clave única que da Resend al añadir el dominio) |
| CNAME | `send` | `send.forge.rmta.net` |
| CNAME | `rsend` | `rsend-euw1.forge.rmta.net` |

Todos son subdominios: **no tocan el MX ni el SPF de la raíz de `lofyou.com`**, así que no afectan al buzón `info@lofyou.com`.
Los valores exactos para `lofyou.com` solo existen cuando se añade el dominio en Resend (paso 1 del plan).

### Supabase Auth (deducido de los envíos; el panel no es accesible desde la sesión)
- El código de acceso sale por el **SMTP propio de Supabase con Resend** (clave `Kascai Supabase SMTP`), remitente
  `"Kascai" <no-reply@kascai.com>`, asunto «Tu código de acceso a Kascai».
- La app solo usa código de 6 dígitos (`signInWithOtp` + `verifyOtp`): **no hay contraseñas ni correo de recuperación**.
  Plantillas que se usan: «Confirm signup» (cuenta nueva) y «Magic Link» (cuenta existente). Hubo 1 envío de
  «Invite user» con el texto por defecto en inglés («You've been invited»).
- El SMTP de Supabase **no permite Reply-To**: el correo de código no puede llevar respuesta a `info@lofyou.com`.
  Se compensa poniendo `info@lofyou.com` en el texto de la plantilla.

### Logotipo de los correos
- Los correos reales cargan el logotipo de
  `https://qqgsakmfmgzttwwoweog.supabase.co/storage/v1/object/public/email-assets/email/kascai-logo.png`
  (`EMAIL_ASSET_BASE_URL` apunta al bucket público `email-assets`).
- **Ese archivo sigue siendo el logotipo de Kascai**: los correos reales muestran hoy el logotipo antiguo. Hay que
  sustituirlo por `public/email/kascai-logo.png` del repositorio (mismo nombre y ruta; ya es el de lofyou).

### Vercel (sin acceso desde la sesión; deducido de los envíos y del código)
| Variable | Valor actual deducido | Valor nuevo |
| --- | --- | --- |
| `EMAIL_FROM` | sin definir o `Kascai <info@kascai.com>` | `lofyou <no-reply@lofyou.com>` |
| `EMAIL_REPLY_TO` | sin definir o `help@kascai.com` | `info@lofyou.com` |
| `NEXT_PUBLIC_SUPPORT_EMAIL` | desconocido | `info@lofyou.com` (se aplica al compilar: requiere nuevo despliegue) |
| `EMAIL_ASSET_BASE_URL` | bucket `email-assets` de Supabase | sin cambios (solo se sustituye el archivo) |
| `APP_BASE_URL`, `RESEND_API_KEY` y demás | — | sin cambios |

### Código
- Los 13 correos de la app ya muestran lofyou, «El equipo de lofyou» e `info@lofyou.com` (commit `c6bfa98`).
- `src/lib/email/config.ts`: valores por defecto `Kascai <info@kascai.com>` y `help@kascai.com`. Cambio propuesto,
  **solo cuando `lofyou.com` esté verificado**: `lofyou <no-reply@lofyou.com>` e `info@lofyou.com`, más las pruebas
  que comprueban esos valores. Las variables de Vercel tienen prioridad sobre estos valores.
- Los reintentos de la cola usan la instantánea guardada (remitente incluido): un correo encolado antes del cambio
  puede salir aún desde `kascai.com`. Por eso `kascai.com` debe seguir verificado.

## 1b. Paso 1 hecho (2026-12-29): `lofyou.com` añadido en Resend

Dominio `424ac2ec-bb0f-461a-9394-70e5768caeed`, región `eu-west-1`, estado `not_started`. `kascai.com` sigue
verificado y sin cambios; claves y remitentes sin cambios; ningún correo enviado; ningún DNS tocado.

Registros que pide Resend (TTL automático), todos en subdominios de `lofyou.com`:

| Tipo | Nombre | Valor | Prioridad |
| --- | --- | --- | --- |
| TXT | `resend._domainkey` | `p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC1tNy9fzfYPFmtfAbqjv1L7ZQ18pgld04AAKmPDITuPW7WQOsfzFag0dpP8uoDzGC97IWlBYkywbiHi9VBUU+UFxDPCsWu8xrL0ilPHXFRQyNSbaamtHDAUuAKQRfUtZoeAtP/QtaPIde8H+ikkrynAs8hGds+LKhCylNrzdb+cQIDAQAB` | — |
| MX | `send` | `feedback-smtp.eu-west-1.amazonses.com` | 10 |
| TXT | `send` | `v=spf1 include:amazonses.com ~all` | — |
| CNAME | `rsend` | `send.forge.rmta.net` | — |

El MX es del subdominio `send.lofyou.com` (rebotes de Resend), no de la raíz: no afecta a `info@lofyou.com`.

Paso 3 (2026-12-29): verificación pedida en Resend → `lofyou.com` **verified** (DKIM, MX, SPF y CNAME en verde).

## 2. Riesgos

1. **Clave de API restringida a `kascai.com`.** Según la guía de activación, `kascai-preview-transaccional` se creó con
   acceso solo a `kascai.com`. Si es así, enviar desde `lofyou.com` falla (403) y los correos quedan en reintento. Lo
   mismo puede pasar con `Kascai Supabase SMTP` (el código de acceso dejaría de llegar). Se comprueba con un envío de
   prueba **antes** de cambiar nada de lo que usan los usuarios; si falla, hará falta una clave nueva con acceso a
   `lofyou.com` (mismo nombre de variable, otro valor).
2. **Entregabilidad de un dominio nuevo**: sin historial, algunos correos pueden ir a spam al principio. Recomendado un
   registro DMARC (`_dmarc`, `v=DMARC1; p=none;`) **solo si `lofyou.com` no tiene ya uno**.
3. **Conflicto de nombres DNS**: si `lofyou.com` ya tiene registros `send`, `rsend` o `resend._domainkey`, hay que
   revisarlo antes de añadir los nuevos.
4. **Caché del logotipo**: el CDN de Supabase y los proxies de Gmail pueden mostrar el logotipo antiguo un tiempo.
5. **Orden**: cambiar el remitente antes de que `lofyou.com` esté verificado corta los correos. El plan solo cambia el
   remitente después de verificar y probar.

Reversión en cualquier paso: volver a los valores de `kascai.com` (el dominio sigue verificado y no se toca).

## 3. Plan

| Paso | Qué | Quién | Autorización |
| --- | --- | --- | --- |
| 1 | Añadir `lofyou.com` en Resend (región `eu-west-1`) y obtener sus registros DNS exactos | Claude (API) | Sí |
| 2 | Crear en el DNS de `lofyou.com` los 3 registros (TXT DKIM, CNAME `send`, CNAME `rsend`) y, si no existe, `_dmarc`. Sin tocar MX ni la raíz | Tú (registrador) | — |
| 3 | Pedir la verificación en Resend hasta ver **verified** | Claude (API) | Incluida en 1 |
| 4 | Sustituir `email-assets/email/kascai-logo.png` en Supabase Storage por el archivo del repositorio | Tú (panel de Supabase, Storage) | Sí |
| 5 | Un envío de prueba desde `lofyou <no-reply@lofyou.com>` a `info@lofyou.com` con la clave de la app: comprueba clave, dominio y recepción | Claude (API) | Sí (1 correo real) |
| 6 | Vercel (solo Preview): `EMAIL_FROM`, `EMAIL_REPLY_TO`, `NEXT_PUBLIC_SUPPORT_EMAIL`; nuevo despliegue | Tú (panel de Vercel) | Sí |
| 7 | Código: valores por defecto, pruebas y documentación; push a Preview | Claude | Sí |
| 8 | Supabase Auth → SMTP Settings: remitente `no-reply@lofyou.com`, nombre `lofyou` (servidor, puerto, usuario y clave sin cambios). Email Templates: plantillas de la sección 4 | Tú (panel de Supabase) | Sí |
| 9 | Verificación real: acceso con código, un correo de la app a una dirección de `EMAIL_ALLOWLIST`, responder y comprobar que llega a `info@lofyou.com`; revisar el registro de Resend | Tú y Claude | Sí |

## 4. Plantillas propuestas para Supabase Auth (Authentication → Email Templates)

Asunto para «Confirm signup» y «Magic Link»: `Tu código de acceso a lofyou`

Cuerpo (igual para ambas; `{{ .Token }}` es el código de 6 dígitos que ya usa la app):

```html
<div style="background:#fbf6ee;padding:32px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:600px;margin:0 auto;">
    <p style="text-align:center;margin:0 0 24px;">
      <img src="https://qqgsakmfmgzttwwoweog.supabase.co/storage/v1/object/public/email-assets/email/kascai-logo.png" width="248" height="82" alt="lofyou" style="display:inline-block;width:248px;max-width:100%;height:auto;">
    </p>
    <div style="background:#fffdfa;border:1px solid #e2d9d0;border-radius:20px;padding:36px 40px;color:#2a1b16;">
      <h1 style="margin:0 0 20px;font-size:24px;line-height:32px;">Tu código de acceso</h1>
      <p style="margin:0 0 16px;font-size:16px;line-height:24px;">Introduce este código en lofyou para entrar en tu cuenta:</p>
      <p style="margin:0 0 16px;font-size:32px;line-height:40px;font-weight:700;letter-spacing:6px;color:#84253f;">{{ .Token }}</p>
      <p style="margin:0 0 16px;font-size:14px;line-height:22px;color:#65544d;">Si no lo has pedido tú, ignora este correo. Si tienes alguna duda, escríbenos a info@lofyou.com.</p>
      <p style="margin:8px 0 0;font-size:16px;line-height:24px;">El equipo de lofyou</p>
    </div>
  </div>
</div>
```

Antes de sustituirlas hay que copiar las plantillas actuales (para poder volver atrás) y comprobar que usan
`{{ .Token }}` y no un enlace: el texto del código debe seguir siendo el mismo.

## 5. Avance (2026-12-29)

- Paso 5: correo de prueba `lofyou <no-reply@lofyou.com>` → `info@lofyou.com` (Reply-To `info@lofyou.com`) entregado y
  recibido (confirmado por el titular).
- Paso 4: logotipo sustituido en `email-assets/email/kascai-logo.png`. La URL pública devuelve un PNG de 744 × 247
  idéntico byte a byte al del repositorio (SHA-256 `9e39e277…b198d`). Copia del anterior (Kascai, 2172 × 724)
  entregada al titular.

## 6. Orden seguro para cambiar los remitentes

Nota: el remitente de los correos de la app se lee de la configuración en cada envío (no de la cola). Un 403 de Resend
(clave sin permiso para el dominio) se trata como error permanente: ese correo no se reintenta.

0. Comprobación sin riesgo (panel de Resend → API Keys): permiso y dominio de `kascai-preview-transaccional` y de
   `Kascai Supabase SMTP`. Si alguna está limitada a `kascai.com`, parar y decidir (clave nueva = mismo nombre de
   variable, otro valor).
0b. Vercel: confirmar que Producción no usa el Supabase `qqgsakmfmgzttwwoweog`; si lo usa, el cambio de Supabase Auth
   también afectaría a Producción.
1. Vercel, solo entorno Preview: `EMAIL_FROM=lofyou <no-reply@lofyou.com>`, `EMAIL_REPLY_TO=info@lofyou.com`,
   `NEXT_PUBLIC_SUPPORT_EMAIL=info@lofyou.com`.
2. Código: valores por defecto de `src/lib/email/config.ts` iguales a los anteriores, pruebas y docs; el push redespliega
   la Preview con las variables nuevas.
3. Prueba: un correo de la app a una dirección de `EMAIL_ALLOWLIST`; en Resend debe constar el remitente nuevo y el
   Reply-To `info@lofyou.com`. Reversión: variables anteriores y nuevo despliegue.
4. Supabase Auth → SMTP Settings: solo «Sender email» `no-reply@lofyou.com` y «Sender name» `lofyou`. Probar en el acto
   pidiendo un código en `/acceder`; si no llega o Supabase da error, volver a `no-reply@kascai.com` / `Kascai`.
5. Supabase Auth → Email Templates: copiar las actuales; sustituir «Magic Link» y probar con una cuenta existente;
   después «Confirm signup» (y opcionalmente «Invite user»). Una plantilla cada vez, probada antes de la siguiente.

## 7. Comprobaciones automáticas (2026-12-29, solo lectura)

- Resend: la API no expone el permiso ni el dominio de cada clave. La clave de esta sesión es `Kascai Claude
  Configuracion` (acceso completo): el correo de prueba no demuestra que las otras puedan enviar desde `lofyou.com`.
  `kascai-preview-transaccional` (la de la app, último uso hoy 10:33) se creó según la guía con «Sending access» limitada
  a `kascai.com` → **casi seguro no puede enviar desde `lofyou.com`**. `Kascai Supabase SMTP` (último uso hoy 09:45):
  permiso desconocido.
- Vercel y gestión de Supabase: sin credenciales válidas en la sesión (403/401).
- Producción: ni `main` ni la rama por defecto (`claude/festive-cannon-su0pbp`, homepage del repositorio
  `ai-companion-app-xi.vercel.app`) contienen acceso con código (`signInWithOtp`/`verifyOtp`) ni envío por Resend: el
  cambio de remitente de Supabase Auth y de las variables de correo no altera lo que hace Producción.

## 8. Remitente de la app (2026-12-29)

- El titular sustituyó `RESEND_API_KEY` de Preview por una clave nueva de lofyou (`lofyou-preview-transaccional`; existe
  también `lofyou-supabase-smtp`, aún sin uso). `EMAIL_FROM` no existe en Vercel.
- Código: por defecto `EMAIL_FROM` = `lofyou <no-reply@lofyou.com>`, `EMAIL_REPLY_TO` = `info@lofyou.com` y contacto
  público (`supportEmail`) = `info@lofyou.com` (`COMPANY.email`). Las variables, si existen y son válidas, mandan.
- Supabase Auth sin cambios.

## 9. Validado (2026-12-29)

- Compra de créditos real en Preview (Stripe TEST, dirección de `EMAIL_ALLOWLIST`): correo `01a2c223…` de
  `lofyou <no-reply@lofyou.com>`, Reply-To `info@lofyou.com`, **delivered**, clave `lofyou-preview-transaccional`
  (primer uso 14:11 UTC), logotipo de lofyou, sin «Kascai».
- Las dos operaciones previas sin correo: destinatarios fuera de `EMAIL_ALLOWLIST` (`not_allowlisted`), según el titular.

## 10. Fase 1 — correo de alta de suscripción

`plan_activated` solo se genera cuando una suscripción pasa a activa (nueva o tras una terminada); clave
`plan_activated:<id de suscripción>`, así que reenviar un evento antiguo de Stripe no produce otro correo. No hay forma de
generarlo sin una alta nueva. Opciones:

- A (sin envío): vista previa local del correo con la plantilla y la configuración actuales. Valida marca, remitente,
  Reply-To, logotipo y enlaces, pero no la entrega.
- B (real, con autorización): una cuenta de pruebas distinta, incluida en `EMAIL_ALLOWLIST` y sin suscripción, contrata
  Basic en Stripe TEST (tarjeta `4242 4242 4242 4242`). Es una alta de prueba sin dinero real; no toca la cuenta
  principal, no reenvía nada ni modifica registros anteriores. Después se puede cancelar desde el portal TEST.

El correo de alta usa la misma configuración (remitente, Reply-To, clave, maqueta y logotipo) que el de créditos, ya
validado; solo cambia el contenido.

## 11. Fase 2 — Supabase Auth (instrucciones; nada aplicado)

Uso real en la app: solo código de 6 dígitos (`signInWithOtp` + `verifyOtp`, tipo `email`). Plantillas que se envían:
«Magic Link» (cuenta existente) y «Confirm signup» (cuenta nueva). «Invite user» solo si se invita desde el panel.
No hay contraseñas ni «Reset password».

### 11.1 Antes de cambiar nada (copia para volver atrás)
1. Authentication → Emails → SMTP Settings: anotar «Sender email», «Sender name», «Host», «Port», «Username» y el
   intervalo mínimo. La contraseña no se puede leer: Resend no vuelve a mostrar el valor de `Kascai Supabase SMTP`.
   Si está guardado en un gestor de contraseñas, localizarlo; si no, ver 11.4.
2. Authentication → Emails → Templates: copiar asunto y cuerpo de «Confirm signup», «Magic Link» e «Invite user».
3. Resend → API Keys: confirmar que `lofyou-supabase-smtp` tiene «Sending access» y dominio `lofyou.com` (o todos).

### 11.2 Cambio del SMTP (un solo guardado)
- Sender email: `no-reply@lofyou.com` · Sender name: `lofyou`
- Password: el valor de `lofyou-supabase-smtp` (pegado directamente desde Resend, nunca en el chat)
- Host, Port, Username e intervalo: **sin cambios** (con Resend: `smtp.resend.com`, `resend`).
- Prueba inmediata: pedir un código en `/acceder` con una dirección propia. Debe llegar desde `lofyou <no-reply@lofyou.com>`.

### 11.3 Plantillas (después de 11.2, una a una, probando cada una)
Asunto de «Magic Link» y «Confirm signup»: `Tu código de acceso a lofyou`. Cuerpo: el de la sección 4 (contiene
`{{ .Token }}`, el mismo código de 6 dígitos que ya usa la app). Si la plantilla actual contiene además algún enlace
(`{{ .ConfirmationURL }}`), conservarlo tal cual en la nueva.

«Invite user» (opcional), asunto `Te han invitado a lofyou`; cuerpo igual que la sección 4 cambiando el párrafo central
por: `<p …>Te han invitado a crear una cuenta en lofyou.</p><p …><a href="{{ .ConfirmationURL }}" …>Aceptar la invitación</a></p>`.

### 11.4 Volver atrás
- Plantillas: pegar las copias de 11.1.
- SMTP: volver a `no-reply@kascai.com` / `Kascai` con la clave antigua. Si su valor no está guardado, crear en Resend una
  clave de envío para `kascai.com` (1 minuto) y pegarla. Las claves antiguas no se desactivan.

## 12. Fase 3 — validación final (cada envío real, con autorización)

| Correo | Cómo | Qué comprobar (Resend + bandeja) |
| --- | --- | --- |
| Código de acceso | `/acceder` con cuenta existente | remitente lofyou, asunto, logotipo, código válido, `info@lofyou.com` |
| Registro | `/acceder` con una dirección nueva propia | plantilla «Confirm signup», código válido; bienvenida (app) si está en la lista |
| Alta de suscripción | Fase 1, opción B | remitente, Reply-To, logotipo, enlaces a la Preview |
| Compra de créditos | ya validado | — |
| Respuesta | responder a un correo de la app | llega a `info@lofyou.com` |
