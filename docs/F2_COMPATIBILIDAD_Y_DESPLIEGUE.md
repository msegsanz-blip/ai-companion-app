# F2–F4: compatibilidad entre el código y la migración 0025, y secuencia de despliegue

Estado: **solo local**. No se ha aplicado ninguna migración real, ni se ha publicado ninguna Preview, ni se ha tocado Stripe. Este documento prepara la activación; no la autoriza.

## 1. Combinaciones posibles

| Código \ Esquema | Sin 0025 (estado real actual) | Con 0025 |
|---|---|---|
| **Código desplegado (anterior a F2)** | Situación actual | **Compatible**, probado en PostgreSQL (`tests/db/migration-0025.test.sh`). Ver 1.1. |
| **Código F2** | **INCOMPATIBLE**: el chat deja de funcionar. Ver 1.2. | Objetivo. Probado con simuladores (unitarias, E2E) y las funciones en PostgreSQL. |

### 1.1 Código anterior con 0025 (ventana entre aplicar 0025 y desplegar F2)

- Las 25 funciones que llama el código anterior existen, con las mismas firmas y resultados (`partner_access`, `partners_set_active`, `partners_reconcile`, `billing_chat_message`, `billing_reserve_voice`…). Probado.
- **Chat**: el código anterior sigue contando la prueba por mensajes (50) con `billing_chat_message`. La prueba de 30 min no se aplica hasta desplegar F2. Los usuarios a los que 0025 cerró la prueba (50 mensajes agotados o suscripción previa) siguen viendo el comportamiento anterior.
- **Parejas (F3, transición sin bloqueos)**: mientras el usuario no guarde una selección nueva, `partners_selected` usa la que ya tenía en 0019 (`characters.active`, que 0019 mantenía y 0025 no modifica). Por tanto, al aplicar 0025 **cada cuenta conserva exactamente las parejas con las que podía hablar el día anterior**, con el código anterior y con el nuevo. No es una elección automática nueva: es la del sistema anterior. Probado en PostgreSQL (`tests/db/migration-0025.test.sh`, cuenta D).
- **Única excepción (cuentas ya incoherentes antes de 0025)**: si la selección anterior no cabe en lo permitido (p. ej. 2 activas sin plan, como la cuenta E de la prueba), no vale y el usuario elige; las parejas se conservan. `supabase/checks/0025_preflight.sql` (solo lectura, solo recuentos) cuenta estas cuentas **antes** de aplicar 0025: `sin_cambios`, `conserva_eleccion` y `debera_elegir`. Si `debera_elegir` no es 0, decidir antes (p. ej. ejecutar el `partners_reconcile` de 0019 para esas cuentas, que requiere tu autorización).
- **Prueba con varias parejas**: 0025 deja 1 pareja interactiva en la prueba. Una cuenta en prueba que hoy tenga 2 o más parejas (posible con datos antiguos) tendrá que elegir con cuál sigue; las demás se conservan. Contar estas cuentas en el paso 1 de la sección 2.
- **Voz**: `billing_reserve_voice` cobra siempre `audio` (1 crédito); el código anterior puede pedir notas largas, pero ya no se cobra el precio de «audio largo».
- **Horas adicionales y `usage_events`**: el código anterior no las usa. Nada se cobra.

### 1.2 Código F2 sin 0025 — NO DESPLEGAR EN ESTE ORDEN

- `/api/chat` llama primero a `chat_time_status`. Sin 0025 la función no existe: **todas las peticiones de chat responden 503** («No se pudo comprobar tu tiempo de conversación»). No se cobra ni se llama a Venice, pero el servicio queda inutilizable.
- `/api/partners`, `/api/companion` y `/planes` llaman a `account_entitlement`, `partners_selected` y `partner_interactive`: también fallan (503).
- `offer.ts` y Stripe leen `plans.monthly_chat_seconds`: sin la columna, la oferta no carga.
- `usage_begin`/`usage_finish` sin 0025 fallan **en abierto**: no bloquean (por diseño), pero esto no compensa lo anterior.

**Conclusión: 0025 debe aplicarse antes de desplegar el código F2.**

## 2. Secuencia segura de activación (cuando se autorice)

1. Instantánea del Supabase real (esquema + datos de las tablas afectadas) y reconsulta de los contadores de partida: usuarios con prueba a medias, con 50 mensajes, con suscripción, con más parejas que su plan. Ejecutar `supabase/checks/0025_preflight.sql` (solo lectura) y anotar `debera_elegir`.
2. Verificar en real que `plans` tiene Basic y Premium con los precios vigentes (0025 solo cambia `monthly_chat_seconds`, `monthly_audio` y `monthly_videos` de Basic).
3. Aplicar 0025 (idempotente, probado dos veces seguidas).
4. Comprobar con consultas de solo lectura: funciones nuevas, `content_prices.chat_hour = 2`, ajustes nuevos, transición de `trial_state`, ninguna pareja ni mensaje modificado.
5. Publicar el código F2 en la **Preview** (nunca Producción sin autorización) lo antes posible para acortar la ventana 1.1.
6. Pruebas de humo en la Preview con cuentas de prueba (sin llamadas de pago de Venice salvo autorización expresa y con importe máximo).
7. Vigilar los registros `quota` y `usage_events` (errores de `chat_time_status`, `rate_limited`, `cost_blocked`), y que no queden eventos en `started` más de unos minutos (indicaría una petición cortada sin cierre).
8. Variables de entorno sin cambios en F2: no hay variables nuevas. Las pruebas locales usaron valores ficticios (`STRIPE_SECRET_KEY=sk_test_fake-local`, `AUTH_GOOGLE_ENABLED`, `AUTH_OTP_RESEND_SECONDS=5`) solo para habilitar pantallas; no se contactó con Stripe.

## 3. Marcha atrás: el SQL solo no basta

Orden obligatorio: **primero el código** (volver al commit anterior), **después** `supabase/rollback/0025_rollback.sql`. Al revés, el código F2 quedaría sin sus funciones (1.2).

Lo que la reversión SQL **no** devuelve por sí sola:

- **Horas compradas**: `chat_time.extra_seconds` se conserva, pero el código anterior no las usa. Quien haya pagado 2 créditos por una hora la pierde funcionalmente: hay que **devolver los créditos** (consulta de `usage_events` con `op = 'chat_hour'` y `outcome = 'ok'` menos el tiempo ya usado) antes o justo después de revertir. Requiere tu autorización: es una operación sobre saldos reales.
- **Prueba gratuita**: el código anterior vuelve a contar 50 mensajes. Quien ya agotó los 30 minutos podría tener mensajes de prueba de nuevo, y quien tenía la prueba cerrada por 0025 depende de `trial_closed_at`, que el código anterior no lee.
- **Selección de parejas**: `partner_selection` queda guardada; la reversión restaura las funciones de 0019, que vuelven a decidir por `characters.active` (0025 no lo tocó). Las cuentas con más parejas que su plan recuperan el bloqueo automático anterior. No se pierde ninguna pareja.
- **Parejas eliminadas en bajadas y aún no purgadas (F4)**: la reversión conserva la columna `deleted_at`, pero las políticas de 0019 no la filtran, así que esas parejas **volverían a verse**. Si hubiera bajadas aplicadas, purgarlas o revisarlas antes de revertir (con autorización).
- **Cuotas de Basic**: Basic vuelve a 0 notas de voz y 0 vídeos al mes; lo consumido en el periodo se conserva en `usage_counters`.
- **`usage_events`**: se conserva (solo registro).
- **Notas largas**: 0025 desactiva la tarifa `audio_long` y la reversión la reactiva; el código anterior vuelve a cobrar 2 créditos por las notas de 600 caracteres o más (comportamiento previo a F2).

La reversión está probada en PostgreSQL (esquema igual a 0024 salvo tablas y columnas nuevas conservadas; ningún dato perdido; reaplicar 0025 recupera la funcionalidad sin volver a cobrar). Lo anterior es la parte funcional que la prueba SQL no cubre.

## 4. Garantías verificadas con simuladores (no con servicios reales)

- **Una sola anotación con peticiones simultáneas**:
  - El mismo mensaje enviado dos veces a la vez produce un registro `chat_turn` y cuenta el tiempo una vez. Corregido en esta fase: la petición duplicada que guarda la respuesta cierra el turno como entregado, y la original ya no lo marca como fallido.
  - Dos fotos con la misma clave generan una sola imagen y consumen una unidad de cuota o un crédito.
  - Dos dispositivos que compran una hora a la vez con saldo para una sola compran solo una, y el saldo nunca queda negativo.
  - Cuatro latidos de dos dispositivos cuentan una vez.
  - La voz simultánea hace un TTS y un cobro.
- **Los fallos no consumen nada**:
  - Venice 500 en el chat: 0 s.
  - Foto rechazada: ni cuota ni créditos, registro `failed`.
  - Vídeo fallido: reserva devuelta.
  - TTS fallido o demasiado largo: respuesta escrita sin cargo.
  - Transcripción caída: nada guardado.
- **Costes**: `usage_events` guarda los tokens que informa el proveedor (`usage.prompt_tokens` y `completion_tokens` de la respuesta de chat) y un coste en USD **estimado** con las tarifas configuradas en `src/lib/server/costs.ts`. El simulador no informa importes en USD, así que no se ha verificado si Venice los devuelve; si lo hiciera, F3 debería preferir ese importe a la estimación.

## 5. Riesgos y decisiones pendientes

- **Ventana 1.1**: resuelta en F3 (se conserva la selección de 0019). Solo las cuentas que el preflight cuente como `debera_elegir` tendrán que elegir; ninguna pierde datos.
- **Autorización de voz con créditos (F3)**: opción voluntaria «Utilizar mis créditos para notas de voz adicionales», desactivada por defecto, en /planes y en el perfil; 1 crédito por nota adicional, sin confirmar cada una, revocable en cualquier momento y sin cobro si la nota falla. Quien ya la activó en el bloque C la conserva (es la misma columna `wallets.voice_auto_credits`).
- **Coste de los reintentos de voz**: una nota de más de 20 s se repite una vez con texto más corto a cargo de Kascai (≈0,04 $ adicionales como máximo por nota).
- **Tarifas estimadas**: `gemma-4-uncensored` no figura en el catálogo público de Venice; su coste en `usage_events` es una estimación.
- **Guion `tests/e2e/billing-c-real-e2e.js`**: actualizado en F3 (formato único, 1 crédito, sin `audio_long`). Apunta al Supabase real: **no ejecutado**; requiere autorización.
- **Pruebas no ejecutables aquí**: `account-deletion-e2e` necesita Stripe y cron reales.
- **Bajadas de plan con Stripe** y purga de parejas: preparadas en F4 (sección 6), solo con Stripe simulado.

## 6. F4: gestión de parejas (reglas definitivas), preparado en local y NO activado

Reglas (decisión del usuario, 2026-12-14):

1. **Eliminación voluntaria = definitiva.** «Eliminar» en «Mis parejas» advierte que se borran la pareja, la conversación, los recuerdos y los archivos, que no se puede deshacer, y exige escribir el nombre. Borra archivos y datos al momento.
2. **Bajada Premium → Basic**: el usuario elige expresamente las 2 parejas que conserva (nunca se preselecciona ninguna). La tercera **se elimina definitivamente** cuando termina el periodo Premium pagado.
3. **Advertencia y confirmación expresa** antes de programar la bajada: «se eliminará definitivamente … perderás esa pareja, vuestras conversaciones, sus recuerdos y sus archivos … No se podrá recuperar» y la casilla «Entiendo que … no podré recuperarla». El servidor exige la confirmación (`confirm_retire`).
4. **Sin recuperación para el usuario**: no hay botón «Recuperar», ni lista de parejas retiradas, ni ruta de restauración (`/api/partners/[id]/restore` eliminada). `/api/partners` ya no devuelve `retired` ni `retentionDays`.
5. **Retención técnica interna de 7 días**: al ser efectiva la bajada, la pareja se oculta al instante (`deleted_at`, RLS) y se purga pasados 7 días. Es solo una protección ante errores operativos (p. ej. un webhook erróneo). `partner_restore` existe únicamente para el servicio (revocada a `anon` y `authenticated`, probado) y solo se usaría ante un error operativo, con autorización expresa.
6. **Cancelación o impago: nunca se elimina nada.** Cancelada o caducada → la petición se anula (`subscription_ended`) y se conservan todas las parejas. Impago (`past_due`) → no se aplica nada, ni siquiera si el cambio a Basic ya llegó (`waiting_payment`): se aplica cuando vuelve a estar activa.
7. **Purga segura**: `GET /api/partners/purge-retired` exige `Authorization: Bearer $CRON_SECRET` (comparación en tiempo constante; sin secreto configurado responde 404) y está fuera de la verificación de edad por ser una tarea programada. Sin `PARTNER_PURGE_ENABLED=true` solo informa. Borra primero los archivos y después la fila (`partner_purge` solo borra eliminadas vencidas y sin archivos), y es idempotente. **No está programada en ningún cron.**

Flujo técnico:

- Orden seguro: petición `pending` → Stripe programa el cambio (Subscription Schedule: fase actual hasta `current_period_end`, después Basic; `proration_behavior: none`, `end_behavior: release`) → petición `confirmed`. Si Stripe falla, se anula y no cambia nada.
- Hasta la fecha, /planes y /parejas muestran el cambio programado y «Anular el cambio» (libera el schedule y cancela la petición).
- Al ser efectivo, el webhook `customer.subscription.updated` o la sincronización al abrir /planes aplican la eliminación (`partner_retention_apply`, idempotente). La selección pasa a ser la de las conservadas.

Pruebas: `tests/e2e/downgrade-retention-e2e.js` 47/47 (Stripe simulado), `tests/db/plans-quotas.test.sql` y `tests/unit/downgrade-f4.test.ts`.

Activación (requiere autorización expresa en cada paso):

- 0025 aplicada (incluye las correcciones de esta fase).
- **Stripe TEST**: suscribir el webhook a `subscription_schedule.released` y `subscription_schedule.canceled` y **quitar del portal de cliente el cambio inmediato a un plan inferior** (si no, una bajada desde el portal sería inmediata y sin elegir parejas). Nada de esto se ha tocado.
- Variables: `CRON_SECRET` (ya existe) y, solo cuando se autorice borrar de verdad, `PARTNER_PURGE_ENABLED=true` y una tarea programada diaria. `STRIPE_API_BASE` es solo para pruebas locales: se ignora en Vercel y solo acepta 127.0.0.1/localhost.
- Pruebas en la Preview con cuentas de prueba y Stripe TEST (relojes de prueba para adelantar el fin del periodo).

Riesgos F4: el simulador de Stripe reproduce el subconjunto de la API que usa la app, no Stripe; hay que validar los schedules con Stripe TEST (fechas de fase, liberación y eventos). Una bajada hecha fuera de Kascai (panel de Stripe) no pasa por la elección: sin petición confirmada no se elimina nada (las parejas de más se conservan y el usuario elige con cuál hablar).
