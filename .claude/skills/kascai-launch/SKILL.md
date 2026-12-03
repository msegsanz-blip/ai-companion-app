---
name: kascai-launch
description: Skill maestra para llevar Kascai a lanzamiento comercial. Úsala al empezar o continuar cualquier sesión de trabajo en Kascai, al decidir la siguiente tarea, al cerrar una tarea o cuando haya un bloqueo. Recupera el estado desde docs/, aplica el ciclo de trabajo y mantiene la documentación de continuidad.
---

# Kascai Launch

## Al empezar una sesión (siempre)
1. Lee `docs/HANDOFF.md` (dónde se quedó el trabajo) y `docs/PROJECT_STATUS.md` (estado verificado).
2. Revisa `docs/BLOCKERS.md` y `docs/DECISIONS.md` antes de proponer nada que ya esté decidido o bloqueado.
3. Toma la primera tarea `todo` de `docs/LAUNCH_BACKLOG.md` cuyas dependencias estén resueltas.
4. Comprueba la rama: el trabajo va en `claude/kascai-launch` (Preview). Nunca producción ni Rolkyn.

## Ciclo por tarea
Analizar → planificar → dependencias → diseñar → **prueba primero** (`tdd-workflow`) → implementar →
revisar el diff → `verification-loop` (build, tipos, lint, pruebas) → corregir → documentar → commit → siguiente.
Una tarea solo pasa a `done` con criterios de aceptación verificados y su prueba en `tests/`.

## Prioridades (del documento de lanzamiento)
1. Autenticación y persistencia. 2. Prueba gratuita y fotos bloqueadas. 3. Monedero y permisos de acceso.
4. Suscripciones Basic/Premium. 5. Pagos. 6. Panel de administración. 7. Seguridad, cumplimiento y preparación comercial.

## Reglas que no se negocian
- Sin llamadas de pago a Venice u otros proveedores sin autorización (número de llamadas, coste máximo, objetivo).
  Por defecto: Venice simulado (`tests/fakes/`).
- Sin credenciales, datos empresariales, costes ni resultados inventados. Sin pagos reales.
- Sin desactivar moderación, control de edad ni RLS para que algo funcione.
- Rolkyn: solo referencia de lectura. Nunca su base de datos, usuarios, credenciales ni despliegues.
- Un bloqueo externo se registra en `docs/BLOCKERS.md` y se continúa con la siguiente tarea independiente.
- Preguntas al usuario agrupadas y solo para: credenciales, gastos, precios, datos fiscales, contratos,
  validación jurídica, decisiones irreversibles y autorización de lanzamiento.

## Al terminar una tarea o una sesión
Actualiza `docs/PROJECT_STATUS.md`, `docs/LAUNCH_BACKLOG.md`, `docs/TEST_RESULTS.md` y `docs/HANDOFF.md`
(siguiente tarea, estado del código, comandos para reanudar). No afirmes que se sigue trabajando en segundo plano.

## Skills relacionadas
`kascai-architecture` (código y convenciones), `kascai-business` (créditos, planes, rentabilidad),
`kascai-trust` (auth, seguridad, cumplimiento, despliegue), y de ECC: `verification-loop`, `tdd-workflow`,
`security-review`, `eval-harness`.
