# Arquitectura

Visión general y variables de entorno: `README.md`. Convenciones para trabajar en el código: `.claude/skills/kascai-architecture/SKILL.md`.

## Capas
- **Next.js 16 (App Router)** en Vercel. `src/proxy.ts`: puerta de edad (y, con cuentas, renovación de sesión).
- **Rutas de API** (`src/app/api/`): chat, foto, vídeo (+estado), voz, retrato, pareja, multimedia privada, estado.
- **Venice** (`src/lib/venice/`): solo servidor.
- **Seguridad** (`src/lib/safety/`): reglas locales, clasificador estructurado, control de edad por visión, registro `safety`.
- **Persistencia**: Supabase (Postgres + RLS + Storage privado) o IndexedDB (modo local, en retirada).

## Datos (Supabase)
| Migración | Contenido |
| --- | --- |
| 0001-0006 | Perfiles, parejas (una por usuario), conversaciones, mensajes, memoria, moderación, bucket `media`, edad, voz, audio |
| 0007 | Cuentas: correo y proveedores en el perfil, perfil solo lectura, edad ligada a la cuenta, `legal_acceptances`, una conversación por pareja, audio en el bucket |
| 0010 | Límites por cuenta: retratos (`billing_portrait_attempt`), mensajes de prueba y uso razonable (`billing_chat_message`) |
| 0011 | Fotos bloqueadas: bucket privado `locked` sin acceso para usuarios, `media_items.original_bucket`, `messages.media_item_id` |
| 0009 | El navegador solo lee parejas, conversaciones, mensajes y memoria; escribe el servidor con la clave de servicio |
| 0008 | Negocio: `app_settings`, `plans`, `credit_packs`, `content_prices`, `wallets`, `wallet_ledger`, `generation_holds`, `usage_counters`, `trial_state`, `subscriptions`, `payments`, `media_items`, `admins`, `admin_audit` y funciones `billing_*` |

## Flujo de una generación de pago (objetivo de TRIAL-2)
`billing_reserve` (prueba → plan → créditos con confirmación) → generar → `billing_capture` (con `media_items`) o
`billing_release` si falla. Las fotos de prueba difuminadas se guardan con original privado + vista previa difuminada
generada en servidor; `billing_unlock` libera el original exacto.
