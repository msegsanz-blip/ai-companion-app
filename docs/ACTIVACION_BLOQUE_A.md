# Activación del bloque A (0020 + 0021 + registro inicial + código 275cc0a)

Proyecto Supabase de Kascai (`qqgsakmfmgzttwwoweog`), rama `claude/kascai-diseno`, solo Preview. Nunca Producción, `main`
ni Rolkyn. Sin llamadas de pago a Venice.

## Compatibilidad comprobada (entorno aislado)
| Combinación | Resultado | Prueba |
| --- | --- | --- |
| Código desplegado hoy (`fb4aabb`) + 0020 + 0021 | Compatible: ya sube y borra con la clave de servicio; no usa la tabla nueva; `account_residue` es genérica | `storage-writes-e2e` (14/14), revisión del código |
| 0020 + 0021 sobre datos creados con 0019 | Aditivas: no cambian datos | `provenance-backfill.test.sh` |
| Script de registro inicial + 0021 | `pending`, idempotente, sin duplicados en concurrencia, archivos intactos | `provenance-backfill.test.sh` (20/20) |
| Registros del script + funciones del código `275cc0a` | Candidatas, comprobación única y resultado ligado al hash | `provenance-backfill.test.sh`, `video-provenance-e2e` (26/26) |
| Código `275cc0a` SIN 0021 | **Incompatible**: los vídeos fallan cerrados (503, sin cobro) | por diseño |

## Secuencia (ventana de incompatibilidad = 0)
1. **Comprobaciones previas**: árbol limpio; `npm test`, `tsc`, `eslint`, `build`, `test:db`; instantánea de solo lectura
   (políticas, funciones, archivos con eTag, recuentos, migraciones registradas); `apply-supabase-migrations --dry-run`
   debe listar solo `0020, 0021`.
2. **Migraciones 0020 y 0021** (cada una en su transacción). La Preview sigue con `fb4aabb`, compatible con ambas.
3. **Verificación**: políticas de `media` = solo `media: read own`; tabla, 3 funciones y permisos (solo `service_role`);
   recuentos y eTags de archivos sin cambios; `account_residue` con la fila nueva.
4. **Registro inicial**: simulación (debe listar 2 retratos + 2 fotos), registro real, verificación (4 filas `pending`,
   hash = archivo actual, eTags sin cambios).
5. **Publicar `claude/kascai-diseno`** → Vercel construye la Preview con `275cc0a`+. Mientras construye, sigue la versión
   anterior (compatible). Al terminar, todos los requisitos ya están en la base de datos.
6. **Registro inicial otra vez** (idempotente): recoge cualquier imagen creada por la versión anterior entre los pasos 4 y 5.
7. **E2E reales** en local contra el Supabase real con Venice simulado y cuentas de prueba; comprobación básica de la
   Preview sin generar contenido (sin coste).

## Punto de restauración
- **Código**: `fb4aabb` (desplegado antes de la activación, en `origin/claude/kascai-diseno`); etiqueta local
  `kascai-pre-auditoria` = `b329203`.
- **Base de datos**: Supabase no tiene copias de seguridad para este proyecto (`backups: []`, sin PITR). 0020 y 0021 no
  modifican datos existentes: quitan 2 políticas, crean una tabla y 3 funciones y redefinen `account_residue`. Se
  guarda una instantánea de solo lectura antes de aplicar (políticas exactas, definición de `account_residue`, huella
  de todas las funciones, archivos con eTag y tamaño, recuentos, migraciones registradas).
- **Reversión**: `supabase/rollback/0021_0020_rollback.sql`. Probada en PostgreSQL (`tests/db/rollback-0021-0020.test.sh`):
  esquema, permisos y políticas idénticos a los de 0019 y datos intactos. Las políticas y `account_residue` que restaura
  coinciden con las del Supabase real (comparadas con la instantánea).

## Procedimiento de recuperación
1. Volver a desplegar código anterior a `275cc0a` (commit de reversión en `claude/kascai-diseno` y publicar). Así nunca
   queda desplegado un código que necesite 0021 sin la tabla.
2. Ejecutar `supabase/rollback/0021_0020_rollback.sql` (una transacción) con la Management API.
3. Verificar contra la instantánea: políticas de Storage, `account_residue`, migraciones registradas (hasta 0019),
   recuentos y eTags de archivos.
4. Para recuperar solo el registro de procedencia (sin revertir): `node scripts/backfill-media-provenance.mjs --project <ref> --apply`.

Nota: revertir 0020 vuelve a abrir el fallo P0 (el usuario podría sustituir su retrato). Solo como último recurso.
