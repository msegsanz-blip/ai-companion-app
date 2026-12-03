---
name: kascai-architecture
description: Arquitectura y convenciones del código de Kascai (Next.js 16, Venice, Supabase, moderación, multimedia, memoria, personalidad). Úsala antes de modificar rutas de API, prompts, moderación, generación de fotos/vídeos/audio o persistencia.
---

# Arquitectura de Kascai

- **Next.js 16 App Router** (`cacheComponents`; `src/proxy.ts` en lugar de middleware; tipos `PageProps`,
  `RouteContext`). Antes de usar una API de Next, lee `node_modules/next/dist/docs/` (ver `AGENTS.md`).
- **Venice** solo en servidor (`src/lib/venice/`). Modelos en `config.ts`; no se cambian sin justificación.
  Chat `gemma-4-uncensored`; clasificador/visión/memoria `qwen3-6-35b-a3b`; retrato `seedream-v5-5`;
  foto `seedream-v5-5-edit`; vídeo `wan-2.6-flash-image-to-video`; voz `tts-gemini-3-1-flash`; transcripción `openai/whisper-large-v3`.
- **Moderación** (`src/lib/safety/`): reglas locales con tres resultados (bloqueo / ambigua → clasificador
  con contexto / permitir), clasificador estructurado (edad real, nombre de la pareja), control de edad por
  visión de cada imagen, registro `{"event":"safety"}` sin contenido. Fail-closed.
- **Edad real vs. visual**: `visualReferenceAge` en `src/lib/persona.ts` (18-22 → 25 solo en prompts visuales).
- **Multimedia**: fotos con el retrato como referencia; vídeos desde la última foto firmada del chat;
  voz bajo demanda decidida en servidor. Fallos con fase y referencia (`media-failure.ts`); nunca simular envíos.
- **Persistencia**: Supabase (RLS, bucket privado `media`, `/api/media` con URL firmada) o IndexedDB en modo local.
  Migraciones en `supabase/migrations/` (numeradas, idempotentes, nunca destructivas sobre datos reales).
- **Pruebas**: `npm test` (unitarias, sin red) y `tests/db/` (PostgreSQL local real). Venice simulado en `tests/fakes/`.
