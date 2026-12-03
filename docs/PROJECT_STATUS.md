# Estado de Kascai

Actualizado: 2026-12-03 · Rama: `claude/kascai-launch` (desde `claude/kascai-diseno`, etiqueta de restauración `kascai-pre-launch` = `b5b97eb`).

## Panel
Actualizado: 2026-12-03 (sesión 2).
- **Avance del backlog: 13 de 36 tareas verificadas (36 %)**. De ellas, **7 solo con simulación** (Supabase/Venice
  simulados: AUTH-3, AUTH-5, AUTH-7, AUTH-8, TRIAL-2 fotos, TRIAL-3, COST-1 ruta) y **ninguna contra Supabase real** (B-1).
- En curso: AUTH-4 (validación real), TRIAL-4, WAL-3, LAND-2. Bloqueadas: AUTH-1, AUTH-9, AUTH-10, AUTH-11, SUB-2, EMAIL-1, AGE-1.
- *Implementado* ≠ *probado* ≠ *preparado para producción*. Nada está preparado para producción.

## Auditoría de funcionalidades existentes (antes de Kascai Launch)
| Funcionalidad | Estado | Evidencia / comentario |
| --- | --- | --- |
| Landing pública, FAQ, diseño claro | Completada y verificada | Capturas; planes alineados en LAND-1 |
| Verificación de edad (autodeclaración, cookie firmada) | Completada y verificada | Pruebas previas; falta proveedor certificado (AGE-1) |
| Creación de pareja: nombre, edad 18-80, descripción, retrato, voz | Completada y verificada (Venice simulado y real) | E2E `create-e2e.js` |
| Edad real vs. edad de referencia visual | Completada y verificada | `tests/unit/visual-age.test.ts` |
| Chat con memoria a largo plazo, personalidad, sin envíos simulados | Completada y verificada (simulado) | E2E `mod-e2e.mjs` |
| Fotos en el chat (retrato como referencia, peticiones encadenadas) | Completada y verificada (real en noviembre; simulado ahora) | |
| Vídeos desde la última foto firmada | Completada, pendiente de verificar con vídeo real | Prueba real pendiente del usuario |
| Notas de voz bidireccionales (Gemini TTS + Whisper) | Completada y verificada (simulado) | Gemini rechaza mensajes sensuales (limitación conocida) |
| Moderación en capas (local, clasificador con contexto, visión, registro de seguridad) | Completada y verificada | 103 casos unitarios + 29 consultas reales autorizadas |
| Persistencia en Supabase | Parcial | Usuarios anónimos; sin proyecto real de Kascai (B-1) |
| Persistencia local (IndexedDB) | Completada | Se usará para importar a cuentas (AUTH-6) |
| Cuentas reales (correo OTP, Google, Apple) | Pendiente | Bloqueado por B-1, B-2, B-3 |
| Prueba gratuita, créditos, planes, desbloqueos | Parcial: base de datos verificada; falta integración y UI | `tests/db` (50 pruebas) |
| Pagos y facturación | Pendiente / bloqueado | B-5 |
| Panel de administración | Pendiente | |
| Textos legales | Parcial: páginas «en preparación» | B-6 |
| Emails transaccionales | Bloqueado | B-4 |
| SEO, analítica, soporte, monitorización | Pendiente | |

## Deuda técnica y riesgos detectados
- **Seguridad (corregido en 0007):** el perfil era editable por su dueño desde el navegador (incluido `is_banned` y la edad).
- **Seguridad (pendiente, AUTH-4):** RLS permite al usuario escribir directamente sus parejas y mensajes con la clave pública,
  saltándose la moderación del servidor. Solución: escrituras solo desde el servidor.
- **Coste:** regeneración ilimitada de retratos gratuitos (D-C2); notas de voz largas con pérdida por crédito (D-C1).
- **Pruebas E2E** dependen de activos fuera del repositorio (QA-1).
- **Comercial:** la landing anunciaba un plan «Plus» y prestaciones distintas del modelo aprobado (corregido en LAND-1).

## Próxima tarea prioritaria
WAL-3 (créditos con confirmación en notas de voz y vídeos, `audio_long`), TRIAL-4 (E2E del límite de chat),
AUTH-6 (importar datos del modo local). Validación real de todo el acceso en cuanto exista el proyecto Supabase (B-1).
