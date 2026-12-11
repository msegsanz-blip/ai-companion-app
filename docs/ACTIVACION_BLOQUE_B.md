# Bloque B: seguridad HTTP y control de acceso

Solo código (sin migraciones ni cambios en Supabase). Rama `claude/kascai-diseno`, solo Preview.

## Cambios
| Hallazgo | Corrección | Archivos |
| --- | --- | --- |
| S-2 Modo local accidental | `deploymentMode()`: con configuración de Supabase incompleta, o en Vercel sin Supabase, la app no se abre en modo local: páginas y APIs privadas → 503. Páginas públicas (inicio, legales, verificación de edad) siguen. | `src/lib/deployment.ts`, `src/proxy.ts` |
| S-3 Origen (CSRF) | Toda petición POST/PUT/PATCH/DELETE a `/api/*` debe venir del propio sitio (`Origin` con el mismo host, o `Sec-Fetch-Site: same-origin`). Excepción: webhook de Stripe (firma propia). Las tareas programadas son GET con secreto: sin cambios. | `src/lib/request-origin.ts`, `src/proxy.ts` |
| S-4 Cabeceras | Aplicadas: `X-Frame-Options: DENY`, CSP `frame-ancestors 'none'; base-uri 'self'; object-src 'none'`, `nosniff`, `Referrer-Policy`, HSTS (sin subdominios), `Permissions-Policy` (micrófono solo propio). CSP completa en modo **solo informe**. | `next.config.ts` |
| S-8 Errores internos | Errores 500 de base de datos/Storage: mensaje genérico con referencia (`ref`); el detalle solo en el registro. El detalle de Venice ya no se muestra. También en los avisos del chat. | `http.ts`, `media-failure.ts`, `venice/client.ts` |
| S-9 Límite por IP | `auth/verify` aplica de verdad 30 intentos/IP/15 min (además de 8 por correo). | `auth/verify/route.ts` |
| P3 Firmas | Comparación en tiempo constante de la cookie de edad, firmas de imágenes y trabajos de vídeo. | `age/token.ts`, `http.ts` |

## Activación (cuando se autorice)
1. Comprobaciones previas: `npm test`, `tsc`, `eslint`, `build`; E2E aislados del bloque B.
2. Publicar `claude/kascai-diseno` → Vercel construye la Preview. No hay paso de base de datos.
3. Verificar en la Preview, sin generar contenido: cabeceras, 403 de otro origen, registro e inicio de sesión,
   cierre de sesión (script de comprobación básica con `Origin`).
4. E2E reales en local (Supabase real con cuentas de prueba, Stripe TEST, Venice simulado).
5. Prueba manual en Safari de iPhone (acceso con código, Google, chat, foto, nota de voz, planes).
6. Más adelante, con la Preview revisada: pasar la CSP de «solo informe» a aplicada.

## Reversión
Solo código: `git revert` del commit del bloque B y publicar. Ningún dato cambia.
