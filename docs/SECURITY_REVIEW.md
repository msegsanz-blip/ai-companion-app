# Revisión de seguridad

| ID | Hallazgo | Severidad | Estado |
| --- | --- | --- | --- |
| S-1 | Política `own profile` (`for all`): el usuario podía modificar `is_banned`, edad y proveedores desde el navegador | Alta | **Corregido** (0007: solo lectura + `record_age_verification`) |
| S-2 | Supabase concede `EXECUTE` en funciones a `anon`/`authenticated` por defecto | Alta (para funciones de dinero) | **Corregido** (0008 revoca y concede solo a `service_role`; probado) |
| S-3 | RLS `for all` en `characters`, `conversations`, `messages`, `memories`: escritura directa con la clave pública, saltando la moderación y la firma del retrato | Media | **Corregido en base de datos** (0009, probado); app adaptada (escrituras con clave de servicio y comprobación de propiedad), pendiente de validar con Supabase real |
| S-4 | Notas de voz rechazadas por el bucket (sin tipos de audio) | Funcional | **Corregido** (0007) |
| S-5 | URLs firmadas de 1 h para multimedia | Baja | Aceptable; revisar tras desbloqueos (los originales bloqueados nunca se firman) |
| S-6 | Verificación de edad por autodeclaración | Media (regulatoria) | Bloqueado (B-7) |
| S-7 | Sin límite de peticiones por usuario en rutas de generación | Media (coste/abuso) | Pendiente: lo resuelve TRIAL-2 (reservas) + límites |
| S-8 | `npm audit --omit=dev` | — | 0 vulnerabilidades (2026-12-03) |

Controles verificados: aislamiento de monederos/movimientos/contenido entre usuarios, imposibilidad de saldo negativo,
idempotencia de compras y cobros, auditoría de ajustes de administrador, catálogo público sin datos sensibles.
