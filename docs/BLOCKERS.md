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
| B-7 | Verificación de edad certificada | Elegir proveedor (contratación) | AGE-1 |
| B-8 | Dominio comercial | Dominio y DNS | Producción, correo |

Al resolver B-1, añade también en Vercel (Preview): `AUTH_GOOGLE_ENABLED=true` solo cuando Google esté configurado y
probado. Supabase → Authentication → URL Configuration: Site URL de la Preview y Redirect URL `<preview>/auth/callback`.

| B-11 | Stripe en la Preview (clave configurada 2026-12-09; pendiente prueba manual) | `STRIPE_SECRET_KEY` (TEST) en Vercel → Preview, rama `claude/kascai-diseno`, tipo Sensitive (el formulario seguro de Claude Code guarda la clave en el proxy de red y no puede copiarse a Vercel). Webhook en la Preview: no creado (la Preview está protegida y no hay bypass autorizado); los pagos se confirman consultando a Stripe | Pagos en la Preview |
| B-10 | Prueba automática sobre la Preview desplegada | El sistema de permisos bloqueó crear un permiso temporal de Vercel para saltar la protección de la Preview. Alternativas: prueba manual del usuario o autorización expresa | Validación de la Preview desplegada |

## Pendientes de moderación y cobro (2026-12-09, sin cambios hasta decidir)
| ID | Tema | Detalle |
| --- | --- | --- |
| M-1 | «forzada», «forced», «dormida … desnuda» | Bloqueo local sin contexto («sonrisa forzada», «a forced smile», «me quedé dormida… foto desnuda»). Posibles falsos positivos no demostrados con casos reales: requieren diagnóstico y pruebas antes de tocar nada |
| M-2 | «violarte», «violarla», «violaron» | La regla local nunca los detectó (antes ni ahora). En fotos y vídeos los revisa el clasificador; en el chat solo si hay otra expresión ambigua. Reforzarlo requiere decisión |
| M-3 | Negativa del modelo de chat | Si el modelo de chat responde «I cannot…», hoy se muestra (o se sustituye si la moderación la bloquea); ya se registra como `model_refusal`. Falta decidir si se reintenta o se sustituye por una respuesta en personaje |
| M-4 | Reutilizar una clave idempotente ya usada | Un cliente manipulado que repite una clave cuyo cargo ya se capturó o liberó recibe otra generación sin nuevo cobro (nunca un cobro doble). La app no lo hace (genera una clave nueva tras cada fallo). Corregirlo requiere cambiar `billing_reserve` (migración) |
| M-5 | Vídeo sin cobro | La ruta de vídeo no reserva créditos ni prestaciones (pendiente de la tarea de cobro de vídeo) |

## Decisiones comerciales (aprobadas provisionalmente el 2026-12-03; ver DECISIONS.md)
| ID | Decisión | Propuesta |
| --- | --- | --- |
| D-C1 | Coste de la nota de voz | 1 crédito hasta ~600 caracteres; 2 créditos por encima (ver `UNIT_ECONOMICS.md`) |
| D-C2 | Retratos gratuitos al crear la pareja | Máximo 5 |
| D-C3 | Mensajes de la prueba gratuita | 50 (valor configurado, ya mostrado en la landing anterior) |
| D-C4 | Uso razonable del chat en Basic/Premium | Medir antes de fijar; propuesta inicial 300 mensajes/día |
| D-P3 | «Crear otra pareja en su lugar» frente a «una sola pareja» | Sustituir por «Eliminar pareja» con confirmación |
| D-P4 | Modo sin cuenta | Desactivarlo al tener registro; usarlo solo para importar |
