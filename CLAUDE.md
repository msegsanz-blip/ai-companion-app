# Kascai

@AGENTS.md

Proyecto Kascai (pareja virtual con IA para adultos). Al empezar cualquier sesión, usa la skill `kascai-launch`:
lee `docs/HANDOFF.md`, `docs/PROJECT_STATUS.md`, `docs/BLOCKERS.md` y continúa por `docs/LAUNCH_BACKLOG.md`.

Reglas esenciales:
- Trabaja en la rama `claude/kascai-launch`; despliegue solo en Vercel Preview. Producción, solo con autorización expresa.
- Rolkyn es solo referencia de lectura: nunca su base de datos, usuarios, credenciales ni despliegues.
- No hagas llamadas de pago a Venice ni a otros proveedores sin autorización (usa `tests/fakes/`).
- No inventes credenciales, datos empresariales, costes ni resultados de pruebas.
- Antes de cada commit: `npm test`, `npx tsc --noEmit`, `npx eslint src`, `npm run build` y, si tocas `supabase/`, `npm run test:db`.
