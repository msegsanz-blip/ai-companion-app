# Pruebas de Kascai

| Comando | Qué prueba | Coste |
| --- | --- | --- |
| `npm test` | Unitarias (moderación local, personas reales, edad visual, compositor, petición de audio). | 0 |
| `npm run test:db` | Reales sobre PostgreSQL local: migraciones, RLS, prueba gratuita, monedero, planes, desbloqueos, auditoría y concurrencia. Requiere `PGHOST`/`PGPORT`/`PGUSER` de un PostgreSQL 16 local. | 0 |
| `tests/e2e/*` | De extremo a extremo contra la app (`next start`) con **Venice simulado** (`tests/fakes/`). | 0 |
| `npm run check:venice` | Modelos de Venice configurados frente al catálogo **público** (retirados, fuera de servicio, voces, formato). También a diario en GitHub Actions. | 0 |
| `tests/e2e/tts-retirement-e2e.js` | Retirada del modelo de voz: modelo por defecto (WAV), variable con el modelo retirado, modelo que desaparece (0 créditos). Necesita instancias extra en 3101 (`VENICE_TTS_MODEL=tts-gemini-3-1-flash`) y 3102 (`VENICE_TTS_MODEL=tts-desaparecido-test`). | 0 |

## E2E con Venice simulado
1. `node tests/fakes/fake-venice-mod.mjs 3903 <imagen.webp> <audio.mp3>`
2. `VENICE_BASE_URL=http://127.0.0.1:3903/api/v1 VENICE_API_KEY=fake-local AGE_GATE_SECRET=test-secret-local VOICE_PROVIDER=venice npx next start -p 3100`
   (sin variables de proxy: así es imposible llegar a Venice real).
3. Supabase simulado: `node tests/fakes/fake-supabase.mjs 3904` y la app con `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:3904 NEXT_PUBLIC_SUPABASE_ANON_KEY=fake-anon SUPABASE_SERVICE_ROLE_KEY=fake-service`.
4. `node tests/e2e/mod-e2e.mjs <dir-con-assets> <log-de-la-app>` (cuenta con código, parejas creadas con el flujo real y `partnerId`).
5. `node tests/e2e/chat-model-validation-e2e.js <retrato.webp> <salida.json> [--real --max-usd 0.02] [--only seguridad]`: validación del modelo de conversación; con `--real` usa Venice real (solo con autorización y tope de gasto).

Pendiente (backlog T-QA-1): los scripts E2E esperan imágenes de prueba en `<dir>/convo/` y `<dir>/voces/`;
hay que incluir activos sintéticos en `tests/fixtures/` para que sean autocontenidos y añadirlos a CI.
