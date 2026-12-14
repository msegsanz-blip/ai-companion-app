# F2: compatibilidad entre el código y la migración 0025, y secuencia de despliegue

Estado: **solo local**. No se ha aplicado ninguna migración real, ni se ha publicado ninguna Preview, ni se ha tocado Stripe. Este documento prepara la activación; no la autoriza.

## 1. Combinaciones posibles

| Código \ Esquema | Sin 0025 (estado real actual) | Con 0025 |
|---|---|---|
| **Código desplegado (anterior a F2)** | Situación actual | **Compatible**, probado en PostgreSQL (`tests/db/migration-0025.test.sh`). Ver 1.1. |
| **Código F2** | **INCOMPATIBLE**: el chat deja de funcionar. Ver 1.2. | Objetivo. Probado con simuladores (unitarias, E2E) y las funciones en PostgreSQL. |

### 1.1 Código anterior con 0025 (ventana entre aplicar 0025 y desplegar F2)

- Las 25 funciones que llama el código anterior existen, con las mismas firmas y resultados (`partner_access`, `partners_set_active`, `partners_reconcile`, `billing_chat_message`, `billing_reserve_voice`…). Probado.
- **Chat**: el código anterior sigue contando la prueba por mensajes (50) con `billing_chat_message`. La prueba de 30 min no se aplica hasta desplegar F2. Los usuarios a los que 0025 cerró la prueba (50 mensajes agotados o suscripción previa) siguen viendo el comportamiento anterior.
- **Parejas**: `partner_access` responde `inactive` para las parejas no elegidas. Con el código anterior, quien tenga más parejas que las permitidas y **ninguna elegida** ve todas como bloqueadas (antes 0019 elegía automáticamente). Puede elegir con la pantalla anterior («Elegir parejas activas» → `partners_set_active`, que 0025 redirige a la selección). No se borra ni se bloquea nada en la base de datos. **Afecta solo a cuentas con más parejas que su plan**; conviene que la ventana sea corta.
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

1. Instantánea del Supabase real (esquema + datos de las tablas afectadas) y reconsulta de los contadores de partida: usuarios con prueba a medias, con 50 mensajes, con suscripción, con más parejas que su plan.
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

- **Ventana 1.1**: cuentas con más parejas que su plan ven todas «bloqueadas» con el código anterior hasta que eligen. Mitigación: desplegar F2 justo después de 0025.
- **Autorización de voz con créditos (bloque C)**: se mantiene. Quien la activó expresamente sigue recibiendo notas extra a 1 crédito sin confirmar cada una. Es una autorización previa del usuario, no un cobro oculto, pero conviene confirmar que encaja con «no cobrar créditos automáticamente».
- **Coste de los reintentos de voz**: una nota de más de 20 s se repite una vez con texto más corto a cargo de Kascai (≈0,04 $ adicionales como máximo por nota).
- **Tarifas estimadas**: `gemma-4-uncensored` no figura en el catálogo público de Venice; su coste en `usage_events` es una estimación.
- **Guion `tests/e2e/billing-c-real-e2e.js`**: apunta al Supabase real y sigue esperando `audio_long`. No ejecutarlo tras 0025 sin actualizarlo.
- **Pruebas no ejecutables aquí**: `account-deletion-e2e` necesita Stripe y cron reales.
- **Bajadas de plan con Stripe** y purga de parejas: interfaces preparadas (`partner_retention_*`), ejecución pendiente para F4.
