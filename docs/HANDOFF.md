# Continuación

**Última sesión:** 2026-12-03 · Rama `claude/kascai-launch` · Restauración: etiqueta `kascai-pre-launch`.

## Hecho en esta sesión
- ECC analizado; 4 skills incorporadas; skill maestra `kascai-launch` + 3 skills + 4 agentes.
- Migraciones 0007 (cuentas) y 0008 (monedero, prestaciones, prueba gratuita, desbloqueos, administración) con 50 pruebas
  reales en PostgreSQL local (`npm run test:db`).
- Pruebas unitarias en el repositorio (`npm test`); fakes y E2E guardados en `tests/`.
- Landing alineada con el modelo comercial; documentación de continuidad en `docs/`.

## Para reanudar
1. Lee `docs/PROJECT_STATUS.md` y `docs/BLOCKERS.md`.
2. Base de datos de pruebas (PostgreSQL 16 local, usuario `postgres`):
   `su postgres -s /bin/sh -c "/usr/lib/postgresql/16/bin/initdb -D /var/lib/postgresql/kascai-test -A trust -U postgres"` (si no existe) y
   `su postgres -s /bin/sh -c "/usr/lib/postgresql/16/bin/pg_ctl -D /var/lib/postgresql/kascai-test -o '-p 5433 -k /var/lib/postgresql' start"`;
   después `PGHOST=/var/lib/postgresql PGPORT=5433 PGUSER=postgres npm run test:db`.
3. Siguiente tarea: **AUTH-3** (pantalla `/acceder` con OTP de 6 dígitos y retorno OAuth) y después TRIAL-2/TRIAL-3.
   AUTH-4 está hecha en código y base de datos (0009); falta validarla contra Supabase real cuando exista el proyecto (B-1).

## Esperando al usuario
B-1 (Supabase), B-2 (Google), B-3 (Apple), B-4 (SMTP), B-5 (pasarela), B-6 (datos de empresa) y
las decisiones D-C1…D-C4, D-P3, D-P4 de `BLOCKERS.md`.
