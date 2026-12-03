# Skills de terceros (Everything Claude Code)

Copiadas sin modificar de <https://github.com/affaan-m/ECC> (licencia MIT, © 2026 Affaan Mustafa),
versión 2.2.3, commit `4adeee6` (19-11-2026). Solo contienen instrucciones: ningún script, hook ni dependencia.

| Skill | Uso en Kascai |
| --- | --- |
| `verification-loop` | Puerta de calidad antes de cada commit: build, tipos, lint, pruebas, búsqueda de secretos y revisión del diff. |
| `tdd-workflow` | Prueba primero en lógica de negocio (créditos, prestaciones, moderación). |
| `security-review` | Revisión de seguridad de auth, RLS, pagos y archivos privados. |
| `eval-harness` | Evaluación de comportamiento de la IA (moderación, intención, personalidad) con criterios explícitos. |

Descartadas (ver `docs/DECISIONS.md`): `continuous-learning-v2` (hooks de shell en cada herramienta y un
proceso observador en segundo plano: riesgo y coste sin beneficio en sesiones efímeras), `continuous-agent-loop`
(depende de otras 6 skills no instaladas; sus principios están en `kascai-launch`), `backend-patterns` y
`frontend-patterns` (genéricas y largas; las convenciones de Kascai están en `kascai-architecture`),
`multi-workflow` (no existe en la versión actual).
