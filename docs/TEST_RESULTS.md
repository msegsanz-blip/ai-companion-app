# Resultados de pruebas

## 2026-12-03 (rama `claude/kascai-launch`)
| Suite | Comando | Resultado | Tipo |
| --- | --- | --- | --- |
| Unitarias | `npm test` | 7/7 suites (103 casos) | Local, sin red |
| Base de datos | `npm run test:db` | 59/59 (9 de cuentas/RLS + 48 de negocio + 2 de concurrencia con 20 y 10 procesos simultáneos) | **PostgreSQL 16 real** con imitación de Supabase (no es Supabase real) |
| Tipos / lint / build | `npx tsc --noEmit`, `npx eslint src`, `npm run build` | Correctos | — |
| Landing (planes) | Captura móvil local | Prueba gratuita · Basic · Premium · Kascai Credits | Local |

## Anteriores (rama `claude/kascai-diseno`, ver historial)
- E2E con Venice simulado: moderación y edad visual 67/67, vídeo desde foto 11/11, notas de voz, creación de pareja.
- Reales autorizados: clasificador de moderación 29 consultas (0,00244 $ en total), voces TTS, retratos.

## No verificado todavía
- Nada contra un Supabase real (B-1). Google/Apple (B-2, B-3). Pagos (B-5). Vídeo real desde foto del chat (pendiente del usuario).
