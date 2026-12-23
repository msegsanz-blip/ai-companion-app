# Bloqueos externos y decisiones pendientes

## Bloqueos (necesitan una acción del usuario)
| ID | Bloqueo | Qué hace falta | Bloquea |
| --- | --- | --- | --- |
| B-1 | ~~Proyecto Supabase de Kascai~~ **Resuelto 2026-12-07**: proyecto `qqgsakmfmgzttwwoweog` (Frankfurt), migraciones 0001-0013 aplicadas, SMTP propio, código de 6 dígitos, `SUPABASE_SERVICE_ROLE_KEY` (Sensitive, solo Preview de `claude/kascai-diseno`) y `AUTH_GOOGLE_ENABLED` en Vercel | — |
| B-2 | Google OAuth: Supabase correcto (proveedor activo, ID de cliente `521793535333-…` y secreto guardados, redirección a Google correcta). **Google rechaza el acceso con `Error 400: redirect_uri_mismatch`** (comprobado 2026-12-07): el cliente OAuth de Google Cloud no tiene registrada la URI `https://qqgsakmfmgzttwwoweog.supabase.co/auth/v1/callback` | Google Cloud Console → APIs y servicios → Credenciales → cliente OAuth `521793535333-…` → «URI de redirección autorizados»: añadir esa URI exacta y guardar; si la pantalla de consentimiento está «En pruebas», añadir los correos que vayan a probar como usuarios de prueba. Después, iniciar sesión con Google en la Preview | AUTH-10 |
| B-3 | Apple Sign in | Cuenta Apple Developer Program (99 $/año), Services ID, clave `.p8`, Team ID, Key ID | AUTH-11 |
| B-4 | Correo transaccional | SMTP propio (p. ej. Resend) con dominio verificado | EMAIL-1, OTP para usuarios reales |
| B-5 | Pasarela de pagos (LIVE) | Stripe integrado en TEST. Antes de LIVE: confirmar con Stripe que admite la actividad (contenido para adultos figura entre sus negocios restringidos) y autorización expresa | Cobros reales |
| B-6 | Datos empresariales | Razón social, NIF, domicilio, contacto, DPO si aplica | LEG-1/2, facturación |
| B-7 | ~~Verificación de edad certificada~~ **Decisión 2026-12-13: no se contrata proveedor para el lanzamiento.** Se mantiene la autodeclaración (+18, normas de contenido, bloqueo de menores), que NO es una verificación efectiva. Pendiente: valoración jurídica del riesgo (L-1 en `docs/PLAN_CORRECCION_UX_KASCAI.md`) | Asesoría legal | AGE-1, producción |
| B-8 | Dominio comercial | Dominio y DNS | Producción, correo |
| B-9 | Dirección real y operativa de soporte (decisión k). El código la lee de `NEXT_PUBLIC_SUPPORT_EMAIL` y no muestra nada mientras no exista; no se inventa | Buzón propio (idealmente en el dominio de B-8) | Producción, LAND-2 |

Al resolver B-1, añade también en Vercel (Preview): `AUTH_GOOGLE_ENABLED=true` solo cuando Google esté configurado y
probado. Supabase → Authentication → URL Configuration: Site URL de la Preview y Redirect URL `<preview>/auth/callback`.

| B-11 | Stripe en la Preview (clave configurada 2026-12-09; pendiente prueba manual) | `STRIPE_SECRET_KEY` (TEST) en Vercel → Preview, rama `claude/kascai-diseno`, tipo Sensitive (el formulario seguro de Claude Code guarda la clave en el proxy de red y no puede copiarse a Vercel). Webhook en la Preview: no creado (la Preview está protegida y no hay bypass autorizado); los pagos se confirman consultando a Stripe | Pagos en la Preview |
| B-12 | ~~Saldo de Venice agotado (402 al generar las muestras de voz)~~ **Resuelto 2026-12-13**: saldo recargado por el usuario y las 7 muestras restantes generadas | — | — |
| B-13 | **Modelo de conversación (2026-12-21)**: Venice retiró `gemma-4-uncensored` el 2026-12-01 y lo redirige a `glm-5-3-flash-uncensored`. GLM validado con pruebas reales (sesiones 5q y 5r) con `VENICE_CHAT_MODEL=glm-5-3-flash-uncensored`: identificador exacto en el catálogo, sin cabeceras de retirada, 41 turnos reales sin errores | **Falta definir la variable en Vercel (Preview)**: desde esta sesión no hay acceso de escritura a Vercel (API 403, sin token). La define el titular en Vercel → Settings → Environment Variables (entorno Preview) y vuelve a desplegar la Preview. Producción sigue con la redirección hasta que se autorice | Calidad y seguridad del chat |
| B-14 | **Voz sensual rechazada por el proveedor (2026-12-21, 79109f5c)**: `tts-gemini-3-8-flash` (Google vía Venice) rechaza de forma no determinista respuestas sensuales entre adultos (400 de contenido). La política de Google prohíbe el contenido sexual explícito; Kascai responde por escrito y no cobra | Decidir si se prueba un TTS «Private» de Venice para las notas (presupuesto de muestras por aprobar) o se mantiene Gemini con el respaldo escrito | Voz sensual |
| B-15 | ~~Saldo de Venice agotado (2026-12-21, 73d39dbc)~~ **Resuelto** (2026-12-21): el titular recargó; 10,098 $, `accessPermitted: true`. Venice no documenta alertas de saldo bajo ni recarga automática para la API: vigilar el saldo con `GET /api_keys/rate_limits` (gratuito) | Revisar el saldo periódicamente o pedir a Venice soporte de alertas | — |
| B-16 | ~~Migración 0030 sin aplicar~~ **Resuelto 2026-12-23**: el titular ejecutó `aplicar-0030.sql` (mensajes 83, tarjetas_bloqueadas 0, ofertas 0, monederos 2); commits `3cb5bc0`, `752eee3` y `44397e6` publicados en Preview (Vercel: success). Antes:: el rediseño de consumo (tarjetas bloqueadas, «Escuchar en voz», sin uso automático) necesita `content_offers`, `messages.status = 'locked'` y las funciones `offer_*` / `billing_reserve_*explicit`. Paquete probado en réplica local (`aplicar-0030.sql` / `revertir-0030.sql`) | Autorización expresa del titular para ejecutarla en el SQL Editor de Supabase y, después, para publicar el commit en Preview (el código no puede subirse antes: Preview comparte Supabase) | Rediseño en Preview |
| B-10 | Prueba automática sobre la Preview desplegada | El sistema de permisos bloqueó crear un permiso temporal de Vercel para saltar la protección de la Preview. Alternativas: prueba manual del usuario o autorización expresa | Validación de la Preview desplegada |

## Pendientes de moderación y cobro (actualizado 2026-12-09)
| ID | Tema | Detalle |
| --- | --- | --- |
| M-1 | «forzada», «forced», «dormida … desnuda» | **Resuelto** (sesión 4f): solo los falsos positivos demostrados (expresiones de la cara → permitidas; obligación cotidiana y «me quedé dormida…» → clasificador). Pendiente de prueba manual en la Preview |
| M-2 | Violencia sexual | **Resuelto** (sesión 4d). Pendiente de prueba manual en la Preview |
| M-3 | Negativa del modelo de chat | **Resuelto** (sesión 4d): un reintento y respuesta en personaje. Pendiente de prueba manual |
| M-4 | Reutilizar una clave ya usada | **Resuelto** (migración 0015) |
| M-5 | Cobro de vídeo | **Resuelto**: 5 créditos por vídeo de 5 s, con confirmación y devolución |
| M-6 | Vídeo abandonado | **Resuelto** (0016 + 0017): caduca a los 75 min si nadie consulta; mientras se consulta y sigue en proceso se prolonga (tope 3 h); si llega tarde se vuelve a cobrar antes de entregar o no se entrega. Ruta global `/api/billing/expire-holds` con `CRON_SECRET`, **sin tarea programada registrada** (Vercel Cron solo corre en Producción) |
| M-7 | Coste real de vídeos fallidos | Se desconoce si Venice cobra los vídeos que rechaza o no termina; el usuario no paga en esos casos |
| M-9 | Vídeo tardío no entregado | Si la reserva caducó y no hay créditos o cupo cuando el vídeo llega, no se entrega y se marca como fallido; el usuario no puede pagarlo después (habría que pedirlo de nuevo). Venice ya lo generó (coste para Kascai, como en M-7) |
| M-10 | Dos consultas simultáneas del mismo vídeo terminado | Un solo cobro (probado), pero el archivo puede subirse dos veces a Storage (copia huérfana sin coste para el usuario) |
| M-11 | Eliminación de cuenta: decisiones pendientes | (1) Plazo de conservación de `payments` sin persona y su mención en la política de privacidad (los textos legales aún no describen la eliminación); (2) estadística de moderación sin extracto: confirmar con asesoría si hay que conservar pruebas de intentos ilegales; (3) sin reembolso automático del periodo pagado ni de créditos no gastados al eliminar (comportamiento actual, falta decisión comercial); (4) registrar la tarea programada `/api/account/deletions/resume` (como la de reservas) |
| M-12 | Rechazos de Gemini TTS sin confirmar | La limitación «Gemini rechaza mensajes sensuales» no está medida con el motivo exacto. Desde la sesión 4h el registro `{"event":"voice","op":"tts"}` de Vercel guarda estado HTTP y motivo del proveedor: revisar tras probar en la Preview. Si se confirma un rechazo sistemático de contenido adulto permitido, comparar alternativas y pedir aprobación antes de sustituir Gemini |
| M-13 | Foto entregada y borrada antes del cobro definitivo (bloque C, pendiente) | Si una foto se entrega pero su cobro falla dos veces, el cobro se aplaza a la caducidad de la reserva (≤10 min). Si en ese intervalo el usuario borra la conversación o el mensaje, ya no queda evidencia de entrega y la reserva se libera: el usuario se queda la foto sin pagar y Kascai asume el coste de Venice. Nunca produce un cobro indebido. Sin cambios en la lógica comercial hasta que se decida |
| M-15 | Envío simultáneo del mismo mensaje (C-9) | **Resuelto** (`0a9802c`, Preview): sin 500 ni segundo audio; cobro único. Residual: la llamada de texto de la petición duplicada (fracción de céntimo); eliminarla exige reclamar el mensaje antes de llamar a Venice (migración) |
| D1 | Memoria fiable (bloque D1) implementada solo en aislado | Pendiente de autorización: aplicar 0023 en el Supabase real (antes del código) y publicar la Preview. Pendientes de decisión: personalidad por pareja (propuesta en `docs/BLOQUE_D1_MEMORIA.md` §8) y D2 (§7) |
| M-14 | Retratos ilimitados al borrar y recrear parejas (C-6, pendiente) | Sin nuevos límites comerciales hasta tu decisión |
| M-8 | Clasificador | **Resuelto**: batería real (33 llamadas, 0,0037 $). El clasificador acertó 28/28; se corrigieron 3 errores de las reglas locales (dos lagunas de coerción y «coercion» en un relato). Quedan los 2 casos de M-1 |

## Decisiones comerciales (aprobadas provisionalmente el 2026-12-03; ver DECISIONS.md)
| ID | Decisión | Propuesta |
| --- | --- | --- |
| D-C1 | Coste de la nota de voz | 1 crédito hasta ~600 caracteres; 2 créditos por encima (ver `UNIT_ECONOMICS.md`) |
| D-C2 | Retratos gratuitos al crear la pareja | Máximo 5 |
| D-C3 | Mensajes de la prueba gratuita | 50 (valor configurado, ya mostrado en la landing anterior) |
| D-C4 | Uso razonable del chat en Basic/Premium | Medir antes de fijar; propuesta inicial 300 mensajes/día |
| D-P3 | «Crear otra pareja en su lugar» frente a «una sola pareja» | Sustituir por «Eliminar pareja» con confirmación |
| D-P4 | Modo sin cuenta | Desactivarlo al tener registro; usarlo solo para importar |
