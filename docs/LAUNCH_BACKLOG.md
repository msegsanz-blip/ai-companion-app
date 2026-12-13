# Backlog de lanzamiento

Estados: `done` (verificado con prueba), `todo`, `doing`, `blocked` (dependencia externa: ver `BLOCKERS.md`).
Una tarea solo es `done` si sus criterios de aceptación están comprobados por una prueba citada en `TEST_RESULTS.md`.

## P1 · Autenticación y persistencia
| ID | Tarea | Criterios de aceptación | Estado |
| --- | --- | --- | --- |
| AUTH-1 | Proyecto Supabase propio de Kascai + variables en Vercel Preview | Esquema verificado y variables creadas | **done (real)**: 0001-0013 aplicadas y verificadas (15/15); variables en Vercel Preview |
| AUTH-2 | Migración 0007: perfiles con correo/proveedores, edad ligada a la cuenta, consentimientos, perfil no editable desde el navegador, una conversación por pareja, audio en el bucket | Pruebas DB «Cuentas» | **done** |
| AUTH-3 | Pantalla única `/acceder`: correo con OTP de 6 dígitos (reenvío con espera, errores, caducidad), Google, Apple oculto; ruta `/auth/callback`; sesión renovada en `proxy.ts` | E2E contra Supabase real (OTP generado por API de administración) | **done (real en local)**: E2E real 37/37 con envío real del código; falta prueba manual en la Preview (B-10) |
| AUTH-4 | Escrituras de pareja/mensajes/memoria desde el servidor (service role) y RLS solo de lectura para el cliente | Prueba real | **done (real)**: E2E real 33/33 (el navegador no puede escribir ni desbloquear) |
| AUTH-5 | Tras el acceso: `/crear` sin pareja, `/chat` con pareja (decidido en servidor); varias parejas según el plan desde 0019 (2026-12-10) | E2E | **done (simulado)**: `/auth/continue`, 409 al crear una segunda, «Eliminar pareja» con confirmación |
| AUTH-6 | Importar datos del modo local a la cuenta (vista previa, reanudable, sin duplicados, sin borrar lo local hasta confirmar) | E2E con IndexedDB simulado | todo |
| AUTH-7 | Cerrar sesión (limpia cachés locales, conserva datos en Supabase) | E2E | **done (real en local)**: menú de la cuenta en `/chat` y `/crear`, `signOut` revoca la sesión, cookies borradas, datos conservados, rutas privadas protegidas, nuevo acceso (E2E real 47/47) |
| AUTH-8 | Aceptación de términos con versión registrada | Prueba DB + E2E | **done (simulado)**: casilla obligatoria, `legal_acceptances` con versión `2026-12-borrador` |
| AUTH-9 | Protección contra abuso de OTP y registros automatizados (límites de Supabase + captcha) | Configuración verificada | blocked (B-1) |
| AUTH-10 | Google OAuth propio de Kascai | Inicio de sesión real en Preview | blocked (B-2: `redirect_uri_mismatch` en Google Cloud) |
| AUTH-11 | Apple Sign in (oculto hasta verificar) | Inicio de sesión real en Preview | blocked (B-3) |

## P2 · Prueba gratuita y fotos bloqueadas
| ID | Tarea | Criterios | Estado |
| --- | --- | --- | --- |
| TRIAL-1 | Modelo y funciones atómicas: 1 foto visible + N difuminadas por cuenta, límite configurable, idempotencia, liberación si falla | Pruebas DB «Prueba gratuita» | **done** |
| TRIAL-2 | Integrar reserva/confirmación/liberación en las rutas de foto, vídeo y audio; `media_items`; vista difuminada generada en servidor; el original nunca llega sin derecho | E2E con Venice simulado + Supabase | **done para fotos (simulado)**: `locked-photo-e2e.js` 14/14, bucket `locked` (0011, 74/74 DB); vídeo y audio pendientes → WAL-3 |
| TRIAL-3 | UI de foto bloqueada en el chat: vista difuminada, coste, desbloquear, ver planes, comprar créditos | E2E | **done (simulado)**: «Comprar créditos» visible como «próximamente» hasta tener pasarela |
| TRIAL-4 | Límite de chat de la prueba gratuita (configurable) | Prueba DB + E2E | doing: DB probada y conectado a la ruta del chat con aviso de opciones; falta E2E del límite (el simulador siempre permite) |

## P3 · Monedero y permisos de acceso
| ID | Tarea | Criterios | Estado |
| --- | --- | --- | --- |
| WAL-1 | Monedero auditable: saldo/reservado, libro de movimientos, compras idempotentes, sin saldo negativo, concurrencia | Pruebas DB «Créditos», «Desbloqueos», concurrencia | **done** |
| WAL-2 | Área privada: saldo, movimientos, compras | E2E | **done (real TEST)**: `/planes` (`stripe-e2e.js` 53/53) |
| WAL-3 | Confirmación del coste antes de consumir créditos (foto/audio/vídeo) en el chat | E2E | doing: hecho y probado en fotos; falta audio (`audio`/`audio_long`) y vídeo |

## P4 · Suscripciones
| ID | Tarea | Criterios | Estado |
| --- | --- | --- | --- |
| SUB-1 | Modelo de planes y prestaciones mensuales (Basic/Premium), consumo plan → créditos, sin acumulación | Pruebas DB «Planes» | **done** |
| SUB-2 | Alta, cambio, cancelación, renovación, pagos fallidos, periodo de gracia | Sandbox de la pasarela | **done (Stripe TEST)**: alta, cambio con prorrateo, cancelación al final del periodo, cancelación efectiva, tarjeta rechazada (`stripe-e2e.js`); webhook en la Preview pendiente de B-11 |

## P5 · Pagos
| ID | Tarea | Criterios | Estado |
| --- | --- | --- | --- |
| PAY-1 | Análisis de pasarelas compatibles con la actividad (fuentes citadas) | Informe en `docs/PAYMENTS.md` | doing: Stripe en TEST; confirmar con Stripe la actividad antes de LIVE |
| PAY-2 | Capa de proveedor intercambiable + webhook verificado e idempotente → `billing_grant_purchase` | Pruebas con eventos simulados | **done (Stripe TEST)**: `src/lib/payments/`, migración 0014, DB 106/106, E2E 53/53 |

## P6 · Panel de administración
| ID | Tarea | Criterios | Estado |
| --- | --- | --- | --- |
| ADM-1 | Panel protegido (rol admin, auditoría): precios, límites, packs, tarifas | E2E + pruebas de permisos | todo |
| ADM-2 | Usuarios, monederos (ajustes auditados), costes de IA, ingresos | E2E | todo |

## P7 · Seguridad, cumplimiento y preparación comercial
| ID | Tarea | Criterios | Estado |
| --- | --- | --- | --- |
| LAND-1 | Planes de la landing alineados con el modelo (Prueba/Basic/Premium + créditos), sin afirmaciones de funciones no disponibles | Captura móvil | **done** |
| LAND-2 | Acceso a registro e inicio de sesión, contacto/soporte, privacidad y seguridad en la landing | E2E | doing: enlace «Entrar»; enlace de soporte preparado (`NEXT_PUBLIC_SUPPORT_EMAIL`), falta la dirección real (B-9) |
| LEG-1 | Borradores de textos legales con campos `[PENDIENTE]` | Revisión por `kascai-compliance` | todo |
| LEG-2 | Páginas legales publicadas (hoy «en preparación») | E2E | todo (tras LEG-1) |
| MKT-1 | SEO técnico: metadatos, Open Graph, `sitemap.xml`, `robots.txt` | Build + validación | todo |
| SUP-1 | Ayuda, contacto y reporte de contenido | E2E | todo |
| EMAIL-1 | Emails transaccionales con identidad de Kascai | Envío real | blocked (B-4) |
| OPS-1 | Monitorización de errores, alertas de coste, copias de seguridad | Configuración verificada | todo |
| QA-1 | Pruebas E2E autocontenidas (activos sintéticos) y CI | CI en verde | todo |
| COST-1 | Límite de retratos al crear la pareja | Prueba DB | **done (DB + ruta)**: 5 por cuenta, se devuelve si falla; E2E con Supabase real pendiente |
| COST-2 | Coste de la nota de voz por longitud | Prueba DB | **done (DB)**: `audio_long` = 2 créditos a partir de 600 caracteres; falta conectarlo a la ruta de voz |
| AGE-1 | Puerta de edad por autodeclaración sin proveedor (decisión 2026-12-13): selectores de fecha, declaración +18, normas de contenido enlazadas, bloqueo persistente; sin texto «provisional» | E2E age-gate 40/40 | **done (local)**; valoración jurídica pendiente (L-1) |
| UX-NEXT | Tras iniciar sesión, `/acceder` debe respetar la página de destino (`next`, p. ej. `/planes`) en lugar de llevar siempre a `/crear` o `/chat` (validando que sea una ruta interna) | E2E | todo · **antes del lanzamiento** (detectado en la fase 2 UX) |
| UX-PRICE-CACHE | Revisar la caché de 1 h del catálogo en la landing (ISR) frente a `/planes` (sin caché): al cambiar un precio puede haber hasta 1 h de diferencia. Opciones: revalidar al guardar precios (`revalidateTag`) o bajar la caché | Prueba con cambio de precio | todo · **antes de producción** |
| UX-CHAT-M | Chat móvil (fase 3 UX): cabecera con nombre completo y cambio de pareja tocando el nombre, estado solo en tablet/escritorio, panel de información como hoja/lateral, un aviso visible, compositor ≤ 4 líneas en pantallas bajas, seguimiento del final y teclado (`interactive-widget` + `visualViewport`) | E2E | **done (simulado)**: `chat-mobile-e2e`; teclado real de iOS/Android pendiente (fase 8) |
| UX-CREDITS | Créditos, fotos bloqueadas y vídeos (fase 4 UX): diálogo propio de Kascai (sin `window.confirm`) con contenido, coste, saldo y saldo resultante; precio visible en la foto bloqueada; vídeo explicado antes de pedirlo (origen, 5 s, espera, cuota o créditos, foto bloqueada); oferta de voz con precio del catálogo y «Comprar créditos» sin saldo; el servidor no cobra si el precio confirmado no es el vigente | E2E | **done (simulado)**: `credits-e2e`; con Supabase real y en dispositivos reales, pendiente |
| UX-ERRORS | Errores, 404 y pagos (fase 5 UX): mensajes humanos por código de estado con «Código de soporte» aparte; sin proveedores, fases ni sistemas ante el usuario; pantallas de error con «Reintentar» y «Volver al inicio»; 404 en español sin puerta de edad solo en rutas inexistentes; vuelta de Stripe con estados confirmado/pendiente/no confirmado decididos por el servidor; impago → «Actualizar método de pago» (portal) | E2E | **done (simulado)**: `errors-e2e`; Stripe TEST real (sesión pagada, pago asíncrono, impago y portal) pendiente de probar en Preview con autorización |
| QA-DEVICE | Pruebas en dispositivos reales: Safari iPhone y Chrome Android (teclado virtual, hojas inferiores, diálogos de créditos, reproducción de audio y vídeo), VoiceOver y TalkBack | Checklist en `TEST_RESULTS.md` | todo · **antes del lanzamiento** (fase 8 UX) |
| PRE-LAUNCH | Recordatorio de pendientes previos al lanzamiento: UX-NEXT, UX-PRICE-CACHE, LEG-1/LEG-2 (textos legales definitivos), L-1 (valoración jurídica del control de edad), PAY-1 (Stripe LIVE y compatibilidad con la actividad), EMAIL-1 (correos transaccionales), B-9 (correo real de soporte), QA-DEVICE. La memoria avanzada D2 sigue aplazada | — | todo |
