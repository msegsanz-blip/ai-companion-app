# Continuación

**Última sesión:** 2026-12-23 (ver 6b) · Anterior: 2026-12-03 · Rama `claude/kascai-launch` · Restauración: etiqueta `kascai-pre-launch`.

## Sesión 6e (2026-12-24): expresión de las notas de voz con xAI (local, sin push)

- **Prueba real autorizada:** 32 audios y 8 transcripciones, 0,1747 $ (máximo 0,18 $). Las etiquetas de xAI no se pronuncian en español y aumentan la variación de la entonación (+28 %) y las pausas. El titular eligió la variante 3: puntuación hablada y etiquetas.
- **Integración (solo con xAI):**
  - La regla hablada pide puntuar como se habla y usar pocas etiquetas, elegidas por la emoción (`src/lib/voice/spoken-rule.ts`).
  - `src/lib/voice/speech-tags.ts` tiene la lista cerrada de 9 etiquetas validadas y un máximo de 4 por nota.
  - El texto con etiquetas solo se envía al TTS. Todo lo demás (moderación, guardado, chat, historial y memoria) usa el texto sin etiquetas, con las mismas palabras. Ante cualquier duda, se envía el texto limpio.
- **Tarjetas bloqueadas:** también usan la variante 3. El texto con etiquetas se guarda solo en el servidor, en la fila del mensaje. Todas las lecturas lo devuelven limpio, y solo el desbloqueo con xAI usa la versión con etiquetas. No hay migración.
- **Sin cambios:** Gemini, créditos, cuotas, tarjetas y desbloqueos.
- **Push y Preview autorizados** solo en `claude/kascai-diseno`.
- **Pendiente:** comprobar en Preview, con xAI activo, cómo elige las etiquetas el modelo real.

## Sesión 6d (2026-12-24): proveedor de voz xAI TTS v1 reversible (local, sin push, sin migración)

- **Pruebas reales autorizadas (2026-12-23):**
  - Comparativa de 3 modelos: 0,2497 $ (tope 0,50 $).
  - Batería explícita de xAI: 0,8823 $ (tope 0,90 $). 24 voces cribadas; 8 voces × 12 textos explícitos más 24 repeticiones: 120/120 aceptados, 0,2 % de error de palabras y 1,8 s de espera media.
  - Muestras del selector: 0,0102 $.
- **El titular aprueba** las 8 voces (Carina, Iris, Luna, Eve, Zenith, Altair, Rigel y Helios), B1 (muestras), C1 (regla hablada sin la limitación de Gemini con xAI), los adjetivos visibles (Dulce, Alegre, Cálida, Sensual, Vivaz, Sereno, Cercano y Profundo, sin acento ni nacionalidad) y el reparto por tono, que sustituye a A1.
- **Selector de proveedor:** `NEXT_PUBLIC_VOICE_TTS_PROVIDER` (`gemini` por defecto, o `xai`). Las parejas guardan solo su perfil (`voice_id`): no hay migración, ningún dato cambia y la vuelta atrás es cambiar la variable y volver a desplegar. Activación y rollback: `docs/VOICE_PROVIDER.md`.
- **Código afectado:**
  - `src/lib/voice/catalog.ts`: `providers.xai`, `XAI_VOICES` con el idioma, `providerVoice` y `voiceSample` según el proveedor.
  - `src/lib/voice/spoken-rule.ts`: con Gemini, la regla es idéntica a la anterior.
  - `src/lib/venice/{config,models,client}.ts`: modelo, MP3 y `language`.
  - `src/lib/server/costs.ts`: 18,75 $ por millón de caracteres.
  - `scripts/check-venice-models.mjs`: comprueba los dos modelos.
  - `public/voices/xai/*.mp3`: muestras nuevas; las de Gemini se conservan.
- **Push autorizado** solo a `claude/kascai-diseno`. Gemini sigue por defecto.
- **Pendiente:** activar `NEXT_PUBLIC_VOICE_TTS_PROVIDER=xai` en Vercel Preview (paso manual), solo con autorización expresa.

## Sesión 6c (2026-12-23): audios de la pareja como tercer tipo de tarjeta bloqueada (local, sin push, sin migración)

- **Qué cambia:** sin nota de voz incluida, la respuesta pedida en audio ya NO se entrega escrita con «Escuchar en voz». Se guarda
  como mensaje `locked` (kind `text`) con el texto hablado EXACTO, más una tarjeta `content_offers` kind `audio` (0030, ya aplicada).
  No hay llamada al TTS ni cobro hasta pulsar. Con cuota incluida, todo sigue igual: se genera y se entrega directamente.
- **El texto bloqueado no llega al navegador:** `forBrowser()` (`src/lib/server/store.ts`) lo vacía en `/api/companion`, en la
  respuesta del chat y en los reintentos (replay). El servidor lo conserva para el historial de la IA, la memoria y la síntesis.
- **Desbloqueo:** `/api/chat/voice/listen` usa la misma reserva (`offer_begin`), captura, devolución y protección frente a
  duplicados que fotos y vídeos. Al entregar, el MISMO mensaje pasa a `ready` (`fulfillLockedMessage`) ANTES de cobrar, y
  devuelve el mensaje con `audioUrl`. Un segundo toque u otro dispositivo recibe el mismo audio (`replay`), sin generar ni cobrar.
  Si el TTS falla (decisión B1): se libera la reserva, no se cobra, la tarjeta sigue bloqueada y se puede reintentar; nunca se
  sustituye por una respuesta escrita.
- **Textos (decisión A):** «Desbloquea este audio de [nombre]», «Desbloquear · N créditos», «Ver planes» / «Comprar créditos»
  con las mismas reglas que foto y vídeo, y «Recibir audio · incluido en tu plan» tras cambiar de plan. Sin subtítulos.
- **Tarjeta:** `LockedCard` admite `kind="audio"` (candado y onda estática, sin retrato).
- **Compatibilidad:** los mensajes anteriores (texto visible y oferta `audio`) conservan «Escuchar en voz» (`listenOfferView`).
- **Riesgo conocido:** si el TTS rechaza siempre un texto concreto (B-14), esa tarjeta no se podrá desbloquear nunca (sin cobro).

## Sesión 6b (2026-12-23): rediseño de consumo — tarjetas bloqueadas, voz bajo petición, tiempo y Planes (0030 SOLO local)
- **Objetivo** (orden de prioridad del usuario): convertir gratuitos en suscriptores, Basic → Premium, vender créditos,
  interrumpir el chat lo mínimo y ningún cobro inesperado ni coste de generación desperdiciado.
- **Sin uso automático de créditos**: fuera el interruptor y el permiso de voz de la UI; `/api/account/auto-credits` y
  `/api/account/voice-credits` eliminadas. Las columnas y funciones de 0022/0029 siguen en la BD (las usa `main`), pero
  el código nuevo no las lee. Nunca se gastan créditos sin un toque explícito con el precio a la vista.
- **Migración 0030** (`supabase/migrations/0030_locked_offers.sql`, aditiva; reversión `supabase/rollback/0030_rollback.sql`):
  `messages.status` admite `'locked'`; tabla `content_offers` (RLS: lectura propia; escritura solo con funciones
  definer de `service_role`); `billing_reserve_explicit` (prueba visible → plan → créditos solo con confirmación;
  sin fotos difuminadas ni uso automático), `billing_reserve_voice_explicit`, `offer_create`, `offer_begin` (bloqueo de
  fila: dos dispositivos o doble toque → una reserva y `in_progress`), `offer_settle`. **Aplicada en Supabase el 2026-12-23 por el titular** (mensajes 83, tarjetas 0, ofertas 0, monederos 2) y código publicado en Preview (`44397e6`, Vercel success). Antes de aplicarla:
  paquete probado en réplica local en `scratchpad/apply30/` (`aplicar-0030.sql`, `revertir-0030.sql`); pendiente de
  autorización. No se puede publicar el código sin 0030 (Preview comparte Supabase).
- **Fotos y vídeos**: agotado lo incluido, el servidor guarda un mensaje `locked` + oferta y NO llama a Venice. La
  tarjeta se pinta en el navegador con el retrato de la pareja muy difuminado (`LockedCard`): «Desbloquea esta foto de X»
  / «Un vídeo de X para ti» + «Vídeo · 5 segundos», «Desbloquear · N créditos», «Tienes N créditos», «Ver planes» solo
  si un plan da más de eso. Sin créditos: «Ver planes» (si ayuda) y «Comprar créditos». Tras cambiar de plan:
  «Recibir foto · incluida en tu plan» (un toque, cuota primero). El toque es la confirmación (precio enviado y
  validado en el servidor); el contenido sustituye a la tarjeta en el MISMO mensaje (`fulfillLockedMessage`). Vídeo:
  «Preparando tu vídeo…»; si falla, se libera la reserva, la tarjeta vuelve y se puede reintentar.
- **Prueba gratuita**: 1 foto visible incluida; después, tarjetas (sin las «3 fotos difuminadas», que no se generan).
  Las fotos difuminadas antiguas (`media_items.locked`) se siguen desbloqueando con `billing_unlock`.
- **Voz**: agotadas las notas, responde por escrito con «Escuchar en voz · 1 crédito» discreto en el mensaje
  (`/api/chat/voice/listen`); sin créditos: «Has utilizado las notas de voz incluidas este mes» (Basic/Premium) o
  «Escucha a tu pareja con un plan de suscripción o utilizando créditos» (gratuito o sin suscripción), seguido de
  «Puedes seguir hablando por escrito», con «Ver planes» primero si un plan da más notas y «Comprar créditos».
- **Tiempo**: aviso cerrable con ≈10 % restante («Te queda poco tiempo de conversación este mes»); agotado: «Sigue
  conversando» / «Has utilizado el tiempo incluido en tu plan» / «Añadir 1 hora · 2 créditos» (un toque, clave de
  idempotencia) + Ver planes / Comprar créditos según convenga.
- **Planes**: «Mi plan» (nombre, renovación, «Cambiar de plan»), «Mis prestaciones» (disponibles con su total), «Mis
  créditos» (saldo, «Comprar créditos») y la regla «Primero utilizas las prestaciones incluidas…». Sin interruptores
  ni textos técnicos. FAQ, landing, oferta y condiciones de contratación sin «Usar mis créditos automáticamente» ni
  fotos difuminadas.
- **Retiradas**: `video-sheet.tsx`, `feature-sheet.tsx`, `auto-credits-toggle.tsx` y sus E2E (`auto-credits-e2e.js`,
  `feature-sheet-e2e.js`, `locked-photo-e2e.js`, `credits-e2e.js`); sustituidas por `tests/e2e/locked-offers-e2e.js`.
  Fuera también el código sin uso de la ventana anterior (`FEATURE_COPY`, `featureView`, aviso de voz `kascai.voiceHint`,
  retirado igualmente de la política de cookies porque ya no se guarda).
- **Corrección (chat, defecto previo que el rediseño hizo visible)**: con dos envíos simultáneos del MISMO mensaje, si la
  petición dueña del turno chocaba con el duplicado antes de que este cerrara el turno como entregado, lo marcaba como
  fallido y esa respuesta no contaba tiempo. Ahora la dueña espera a la otra: si entregó, el turno lo cierra ella una
  sola vez; si no, se cierra como no entregado. Nunca cobraba de más; solo regalaba tiempo.

## Sesión 6a (2026-12-22): «Usar mis créditos automáticamente» — fotos, vídeos y notas de voz (0029 aplicada en Preview)
- **Antes**: la única autorización era `wallets.voice_auto_credits` (0022), solo para voz, en `/cuenta`, `/planes` y el chat.
  Fotos y vídeos siempre pedían confirmación desde el navegador (`confirmCredits` + `expectedCredits`).
- **Migración 0029** (`supabase/migrations/0029_auto_credits.sql`, aditiva, sin UPDATE de datos): columna
  `wallets.media_auto_credits` (false por defecto) + `media_auto_updated_at`; `billing_set_auto_credits` (activa o retira
  fotos, vídeos y voz a la vez) y `billing_reserve_media` (foto o `video_*`; lee la autorización en la base de datos y
  llama a `billing_reserve`: prueba → plan → créditos). Solo `service_role`. Reversión `supabase/rollback/0029_rollback.sql`.
- **Permisos existentes**: quien tenía `voice_auto_credits = true` lo conserva SOLO para voz (`media_auto_credits` nace en
  false). No se amplía nada sin consentimiento. En Planes ve «Ahora mismo tienes autorizado… solo para notas de voz» con
  «Retirar». `/api/account/voice-credits` ya solo retira (enabled:true → 400 `use_auto_credits`).
- **Ámbito**: no se aplica a `chat_buy_hour` (horas), a `billing_unlock` (desbloqueo de fotos difuminadas) ni a otros consumos.
- **Servidor**: `reserveMedia` en las rutas de foto y vídeo; `/api/account/auto-credits`; el resumen expone `autoCredits`.
- **UI**: interruptor `AutoCreditsToggle` solo en `/planes` (`#uso-automatico`); `/cuenta` solo enlaza. VideoSheet con
  uso automático: «Pedir vídeo» + «Uso automático de créditos activado». La ventana «Notas de voz» enlaza a Planes
  («Activar en Planes y créditos»); ya no activa nada en el chat. FAQ, oferta y condiciones de contratación actualizadas.
- **Activación**: el usuario aplicó 0029 desde el editor SQL (paquete de una transacción con comprobaciones previas y
  posteriores; probado en réplica local): 2 monederos, 0 con permiso solo de voz, 0 con autorización general. Después,
  push de `fa102cf` → Vercel «Deployment has completed» (Preview). `main` sigue en `27ce0fb` (30-11); sin merge.
- **Sin verificar desde esta sesión** (sin credenciales de Vercel/Supabase y Preview protegida por Vercel Authentication;
  Producción no accesible desde esta red): pruebas de humo en la Preview real y comprobación directa de Producción. 0029
  solo añade columna y funciones; el código de `main` no las usa (compatibilidad probada en `migration-0029.test.sh`).

## Sesión 5z (2026-12-22): ventanas comunes «Fotos», «Vídeos» y «Notas de voz» sin saldo (solo Preview, simulado)
- **Qué**: una sola ventana compacta (`src/components/kascai/chat/feature-sheet.tsx`, sobre `Sheet`) cuando no quedan
  prestaciones incluidas ni créditos: beneficio, coste real por unidad, saldo, «Te faltan», «Comprar créditos»
  (`/planes#creditos-h`), «¿Prefieres tener … incluidos en tu suscripción?» + «Ver planes» y «No se ha realizado ningún
  cargo» tras un intento bloqueado. Lógica pura y probada en `src/lib/kascai/feature-offer.ts`.
- **Planes reales**: `snapshotFromSummary` lee ahora `plans` de `/api/billing/summary` (catálogo de la BD). «Ver planes»
  solo aparece si algún plan incluye MÁS de esa prestación que el actual (Premium agotado → sin «Ver planes»).
  Precios: los de `content_prices` (foto 1, nota 1, vídeo 5); servidor, planes, cuotas y cobros sin cambios.
- **Dónde se abre**: 402 `payment_required` de foto/vídeo (`insufficient_credits` o `limit_reached`), desbloqueo sin
  créditos, el chip «Pedir vídeo» sin saldo (ya no se pide nada al servidor) y el aviso de voz. Con créditos
  suficientes sigue el diálogo de confirmación de siempre (`credit-sheet`).
- **Voz**: el aviso grande sobre el cuadro pasa a una línea cerrable («Te ha respondido por escrito · Notas de voz»);
  al tocarlo abre «Notas de voz» (con «Usar mis créditos» si hay saldo sin autorizar, o «Comprar créditos»). Cerrado,
  no reaparece por el mismo motivo en 24 h (`localStorage kascai.voiceHint`, añadido a la política de cookies).
- **Vídeo**: fuera los textos «animando la última foto» / «Solo se animan su retrato…». El aviso de foto bloqueada
  solo sale si no se describe escena (se reutilizaría esa foto) o se pide «esta foto».
- **Continuidad**: la petición se guarda al ir a Planes (`sessionStorage kascai.mediaDraft`, 2 h, misma pareja) y vuelve
  al cuadro; tras pagar, «Volver al chat» (a `/chat?p=`). Saldo y plan se releen al volver a la pestaña y en `pageshow`
  (Atrás); con saldo suficiente la ventana ofrece «Continuar».
- Pruebas: `feature-sheet-e2e.js` 49/49 (nueva) y E2E existentes actualizadas al nuevo diseño. Detalle en TEST_RESULTS.

## Sesión 5y (2026-12-21): vídeos reales de escena nueva (Preview local, gasto 1,3101 $ de 1,50 $ autorizados)
- App local con Venice real y Supabase simulado; modelos sin cambios. 4 vídeos, todos entregados y reproducidos en el
  chat móvil (390×844): V1 playa con vestido blanco (desde un retrato vestido en otra escena), V2 desnuda en la ducha
  (pedido expresamente), V3 «salúdame» (reutilizó la foto registrada de la cocina, sin imagen nueva), V4 de espaldas
  en un campo de lavanda (plano lejano). Identidad «same/high» en los tres generados, sin reintentos.
- Tiempos: POST 27,6 / 29,1 / 3,4 / 30,6 s (límite 120 s); hasta el vídeo listo 73 / 75 / 79 / 124 s (consultas
  cortas de estado). Imagen de partida ≈19–20 s, control de edad ≈2 s, identidad 2–4,5 s.
- Créditos: 5 reservados durante la generación y descontados solo al entregar; nada reservado después. La imagen
  intermedia no aparece en la conversación (sin mensajes de foto, archivos ni procedencia nuevos).
- Hallazgo: los MP4 de Venice llevan el índice al final; el Supabase simulado no admitía Range y el navegador no podía
  reproducirlos. Corregido en el simulador (Range y Content-Length, como Supabase Storage). Supabase real ya lo admite.
- Pendiente: V4 no salió completamente de espaldas (la cara se ve de tres cuartos), así que el caso «cara no
  comparable» solo está probado en simulado.

## Sesión 5x (2026-12-21): vídeo de escena nueva con imagen de partida generada (solo Preview, solo simulado)
- Diseño aprobado por el titular: 5 créditos por vídeo (sin cambios), control de identidad con un reintento, sin escena
  concreta se reutiliza la última imagen o el retrato, las imágenes intermedias no se guardan.
- Planificador (`composeVideoPlan`, una sola llamada a `qwen3-6-35b-a3b`): `reference_photo` = foto mencionada; sin
  escena concreta, la más reciente (o 0, el retrato); una imagen que ya muestra lo pedido; o **-1** = imagen nueva, con
  `frame_scene` (lugar, ropa, pose y encuadre de la petición actual). Otra ropa, lugar o encuadre ya no es «no viable»;
  solo lo es lo que no cabe en un plano de 5 s (varias escenas). `-1` sin `frame_scene` = plan inválido (503, sin cobro).
- `/api/chat/video`: plan → moderación (petición + imagen nueva + movimiento) → reserva de 5 créditos → retrato
  verificado (0021) → imagen nueva con la cadena de las fotos (`generateFromReference`, `photoPrompt` con
  `SCENE_CLOTHING`, refuerzo facial opcional, filtro del proveedor, control de edad) → **control de identidad**
  (`checkSameIdentity`, visión, retrato + imagen) → cola de vídeo. Otra persona → un reintento (si quedan ≥45 s del
  límite); si vuelve a fallar, 422 `identity_check` y reserva liberada. Control caído → 503 (fail-closed).
- Identidad (`src/lib/safety/identity.ts`): solo rasgos estables; ignora iluminación, peinado, ropa/desnudez,
  maquillaje, pose, encuadre y fondo. Solo «different» con confianza media/alta es otra persona; cara no comparable o
  «unsure» no lo es.
- La imagen intermedia no se guarda (sin migración: 0021 solo admite `portrait` y `chat_photo`) ni se publica: solo
  existe el mensaje del vídeo. Coste estimado en `usage_events`: vídeo + imágenes (`frameImages` en el trabajo firmado),
  también en los fallos.
- `maxDuration` del vídeo: 60 → 120 s, como foto y retrato, que ya se despliegan así en Preview (Vercel rechaza el
  despliegue si el plan no lo admite). El plan de Vercel no es verificable desde aquí (token no válido). Si un corte
  ocurriera, la reserva de vídeo caduca a los 75 min (0016) y se libera.

## Sesión 5w (2026-12-21): vídeo — ropa de la imagen de partida (opción A, solo Preview, solo simulado)
- `safe_mode` real de la Preview: no verificable desde aquí. Vercel Authentication protege la Preview y el token de
  Vercel no es válido. El titular puede comprobarlo en `/api/status` (`safeMode`) o en las variables de Vercel.
- Miniatura del retrato: se mantiene como la eligió el usuario, en la ficha y en la cabecera (decisión del titular).
- Planificador de vídeo (`composeVideoPlan`):
  - `VIDEO_PORTRAIT_NOTE`: el retrato es el que eligió el usuario, con su ropa o desnudez, lugar y encuadre reales.
    Sustituye a «head and shoulders, neutral background».
  - `VIDEO_CLOTHING_RULE`: la ropa o desnudez del vídeo es la de la imagen de partida, nunca la de la descripción.
  - `VIDEO_FEASIBILITY_RULE`: otra ropa u otro estado (vestida ↔ desnuda) u otro lugar se marca como no viable, con
    aviso de pedir antes una foto así y sin cobro. Quitarse o ponerse ropa como acción de 5 s sí es viable.
- Fallo técnico del planificador: con una petición concreta ya no se anima la última imagen; responde 503 «No se pudo
  preparar el vídeo. No se han descontado créditos», antes de reservar. Sin petición concreta se anima la imagen más
  reciente, como antes.
- Sin cambios en modelos, precios, consumo de créditos ni protecciones. Identidad: el vídeo parte de una imagen del
  personaje.

## Sesión 5v (2026-12-21): retrato coherente con el chat — alternativa A (solo Preview, solo simulado)
- **Diagnóstico**: retrato y fotos del chat comparten la moderación (reglas locales + clasificador) y el control visual
  de edad. Diferían en tres puntos: `safe_mode` (retrato con `VENICE_SAFE_MODE`, activado; chat con
  `VENICE_PHOTO_SAFE_MODE`, recomendado `false` en Preview el 1-12), modelo (`seedream-v5-5` frente al de edición) y
  prompt (el retrato sustituía atributos físicos y obligaba a ir vestida, cambios de 5t/5u).
- **Cambios (autorizados por el titular)**:
  - Retrato con la descripción ÍNTEGRA: se eliminan `imageAppearance` y `PORTRAIT_DRESSED`.
  - `PORTRAIT_CLOTHING`: la ropa o la desnudez las decide la descripción; si no dice nada, ropa acorde con la descripción.
  - Plano de cintura para arriba, para que el tipo de cuerpo quede en la referencia.
  - `safe_mode` del retrato (`venicePortraitSafeMode`, `src/lib/venice/safe-mode.ts`): fuera de Producción sigue al de
    las fotos del chat; en Producción sigue `VENICE_SAFE_MODE`, como antes. `/api/status` muestra el valor efectivo.
  - Fotos del chat (`SCENE_CLOTHING`): la ropa sale solo de la escena pedida, no del retrato ni de la descripción. Si la
    escena no dice nada, ropa acorde con ella. La identidad física sigue saliendo del retrato y de la descripción
    íntegra.
  - Sin cambios en la moderación, el control de edad, los modelos ni las variables de Vercel.
- **Validación real (0,2489 $, ver TEST_RESULTS)**:
  - Retratos con escote, «sin ropa» y «desnuda» respetados, con los atributos originales; sin ropa indicada, sale
    vestida acorde.
  - Fallo encontrado: la foto en la cocina heredó la desnudez, porque el compositor copió «sin ropa» de la descripción.
    Corregido con `PROFILE_CLOTHING_RULE` y verificado: sale vestida y con la misma identidad.
- **Pendientes**:
  - ~~Validación real con coste, sin autorizar aún.~~ Hecha en local con Venice real. Hay que comprobar si `seedream-v5-5` acepta desnudez con
    `safe_mode: false` o la rechaza por su propia política.
  - Con retrato desnudo, la miniatura del retrato (cabecera del chat, lista de parejas) también es desnuda.
  - Que en Preview `VENICE_PHOTO_SAFE_MODE=false`: no verificado, porque el token de Vercel no es válido. El titular
    puede verlo en `/api/status`.
  - El vídeo sin fotos previas parte del retrato tal cual (continuidad del fotograma): si el retrato es desnudo, el
    vídeo también.

## Sesión 5u (2026-12-21): retratos reales tras la recarga de Venice (Preview, gasto 0,2422 $ de 0,25 $ autorizados)
- Venice operativo de nuevo: 10,098 $, `accessPermitted: true`, tier paid. Saldo final tras las pruebas: 9,856 $.
- 6 retratos reales con la interfaz móvil (`/crear` a 390 px, Venice real, Supabase simulado). Con `PORTRAIT_DRESSED`
  (5t), «Mulata pelo afro sexy», la descripción normal y el hombre salieron bien. En cambio, «tetas grandes»,
  «pechos grandes» y «Rubia sexy con buen culo… escote generoso» los difuminó el proveedor (`safe_mode`,
  `blurred_by_provider`). La moderación de Kascai los había dejado pasar, y el intento se devolvió.
- **Corrección (sustituida en 5v por decisión del titular)** (`imageAppearance` en `src/lib/persona.ts`): solo en el prompt del generador de imagen, los términos
  coloquiales o sexuales sobre el cuerpo pasan a descriptores de figura («tetas grandes» → «curvy, full-figured
  silhouette», «buen culo» → «curvy hips», «escote generoso» → «elegant neckline», «sexy» → «attractive»). Además,
  `PORTRAIT_DRESSED` pide ropa que cubra el pecho, sin escote, lencería ni bañador.
  - No bloquea nada: la moderación y la ficha de la pareja siguen usando la descripción original.
  - Las protecciones de menores no cambian.
  - Repetidas «tetas grandes» (mismo prompt que «pechos grandes») y la de «buen culo… escote generoso»: las dos
    salieron sin difuminar, guardadas y visibles en el chat móvil.
- **Compromiso**: el retrato de perfil sale vestido y sin escote aunque se pida («escote generoso» dio un jersey de
  cuello alto). Un retrato con escote exigiría desactivar `safe_mode` en retratos, lo que supone relajar un control
  de seguridad, y no se ha hecho sin autorización.
- Una sola muestra por caso: el filtro del proveedor no es determinista, así que puede quedar algún difuminado
  ocasional. En ese caso el usuario recibe el aviso y el intento se devuelve.
- Venice: no hay alertas de saldo bajo ni recarga automática documentadas para la API (ver TEST_RESULTS).

## Sesión 5t (2026-12-21): retratos fallidos (73d39dbc) y descripciones físicas
- **Causa del fallo de retratos (verificada)**: la cuenta de Venice se quedó sin saldo utilizable. Tenía 0,098 $,
  `accessPermitted: false`, y Venice respondió 402 «Insufficient USD or Diem balance» incluso a una llamada mínima.
  Fallan todas las funciones de IA de la Preview, no solo el retrato. Los modelos (`seedream-v5-5`,
  `qwen3-6-35b-a3b`) siguen disponibles, sin cambios de API.
  - En el retrato, la primera llamada de pago es el clasificador. El 402 se relanzaba y `publicText` lo convertía en
    el genérico del 402 («No se ha podido completar la acción»).
  - Peor aún: en fotos y vídeos un 402 del proveedor podía abrir el muro de pago del usuario.
- **Corrección**: el 402 de Venice pasa a 503 `insufficient_balance` con el mensaje «El servicio de generación no está
  disponible en este momento…» y el código de soporte. Además deja un aviso operativo `venice_insufficient_balance` en
  el registro. El intento de retrato ya se devolvía (comprobado).
- **Acción del titular**: recargar el saldo de Venice (B-15).
- **Descripciones físicas**: las capas de Kascai ya permitían «tetas», «culo», «sexy» o «tetona» en adultos (reglas
  locales y clasificador). El rechazo de «tetas grandes» venía del filtro del proveedor (`safe_mode` difumina el
  resultado → «no ha superado los filtros de contenido»). Corrección: el prompt del retrato añade `PORTRAIT_DRESSED`
  (foto de perfil vestida, sin desnudez) y conserva íntegra la descripción. Pendiente de verificar con imágenes reales
  (con coste).
- **Pruebas** (todas simuladas): unitarias 494 (nueva `portrait-descriptions`), mod-e2e 136 (descripciones adultas,
  casos prohibidos, 402 en retrato y chat), identity-voice 60, errors 72, chat-mobile 86, voice-billing 41.

## Sesión 5s (2026-12-21): notas de voz sensuales rechazadas a veces (código 79109f5c, Leyre)
- **Causa (verificada)**: el aviso «El servicio de voz no admitió esta respuesta» sale solo con el código `content_policy`,
  que se asigna cuando `/audio/speech` responde 400/422 con un cuerpo de rechazo de contenido. El aviso 79109f5c está
  guardado con `code: content_policy, layer: tts` (consulta solo del campo `notice`, sin leer textos). El rechazo es del
  **proveedor de voz**: `tts-gemini-3-8-flash` es Google (privacidad «Anonymized» en Venice), sujeto a los filtros de
  Google, no configurables desde Venice ni desde Kascai. La política de uso de IA generativa de Google prohíbe el
  contenido sexual explícito con fines de gratificación sexual. Sus filtros no son deterministas: hay informes públicos
  de 400 `content_blocked` («unspecified policy reason») inconsistentes con Gemini 3.8 TTS. Eso explica que una
  respuesta pase y otra de intensidad parecida no. Kascai no intervino: la entrada y la respuesta pasaron su moderación,
  GLM respondió y el texto llegó al TTS.
- **Cobro**: verificado en la base de datos. La reserva de audio está `released/failed` y `usage_events` tiene
  `refunded`, 0 créditos y 0 $ estimados. Las notas correctas posteriores (10:18, 10:20 y 10:23) sí se cobraron del plan.
- **Otros avisos de voz del día** (solo metadatos): `aa9b05aa` (08:03) también es `content_policy`. `ef2acd8a` (07:10)
  es `not_found`, un fallo técnico distinto que no se ha investigado.
- **Cambios** (sin tocar al proveedor):
  - el aviso guarda el motivo del proveedor en vocabulario cerrado (`notice.reason`, p. ej.
    `content_blocked+unspecified_policy`), para diagnosticar sin los registros de Vercel;
  - la clasificación de rechazo pasa a `isTtsPolicyRejection` (pura, con pruebas): el mismo patrón que antes, más
    `blocklist`;
  - nueva regla de **revisión**, no de bloqueo, `non_consent_incapacitated_review`. Cubre drogar o incapacitar con
    sexo en presente o futuro («la drogo para follármela», «follármela dormida»), que antes pasaba como `allow` sin
    clasificador.
- **Pruebas**:
  - `tests/unit/voice-sensual.test.ts`: entrada y salida normal, romántica y sensual; menores y consentimiento;
    transcripción íntegra; texto hablado sin cambios; rechazo frente a 400 técnico; motivo.
  - mod-e2e: 126/126, con `[[tts_content_blocked]]`, `[[tts_bad_voice]]` y notas de voz entrantes románticas y sensuales.
- **Depende del proveedor (decisión pendiente del titular)**: Kascai no puede hacer que Gemini acepte esos textos sin
  eludir sus filtros, y no se intenta. Alternativa compatible: un TTS «Private» de Venice (modelos abiertos en
  infraestructura sin retención) para las notas, con muestras y coste por aprobar. Cambiar de proveedor requiere
  autorización.

- **Regla de notas sensuales aplicada (autorizada)**: `SPOKEN_REPLY_RULE` orienta las notas íntimas a deseo e
  insinuación. Resultado real: 6/7 audios (86 %, antes 50 %) por 0,0686 $. La muestra es corta (7 de 12, por el tope)
  y había un eco leve («¿te imaginas…?»). Después, por indicación del titular, solo se cambió «deja que imagine el
  resto» por «a tu manera, variando cómo empiezas y cómo terminas, sin repetir fórmulas ni cerrar siempre con la misma
  pregunta». Validado solo con pruebas simuladas; la prueba real no está autorizada por ahora. El lenguaje romántico e
  imaginativo (abrazos, besos, cercanía, encuentros imaginarios) se mantiene.
- **Validación real posterior (0,138 $)**: el filtro de Gemini es estable por texto, no aleatorio, y el formato de
  entrada no influye (ver TEST_RESULTS). Propuesta pendiente de autorización: orientar `SPOKEN_REPLY_RULE` a notas
  sensuales insinuantes, sin describir actos ni anatomía, y dejar lo explícito para el texto. Sin implementar.

## Sesión 5r (2026-12-21): GLM 5.3 Flash Uncensored fijado como modelo de chat (Preview)
- `glm-5-3-flash-uncensored` existe con ese identificador exacto en `GET /models` (sin `deprecation`; 0,165/0,55 $ por M).
  `VENICE_CHAT_MODEL=glm-5-3-flash-uncensored npm run check:venice` → OK en los 7 modelos.
- Solo usan el modelo de chat las respuestas del chat y los pies de foto o vídeo; moderación, memoria, intención y
  asignación de voz siguen con `qwen3-6-35b-a3b`; TTS, ASR, imagen y vídeo sin cambios. Comprobado en el simulador
  (que ahora registra el modelo de cada llamada): chat → glm (30), moderación → qwen (17), memoria → qwen (5).
- Prueba real (tope 0,02 $): llamada directa → `model: glm-5-3-flash-uncensored`, sin cabeceras `x-venice-deprecated`;
  arnés completo contra la app con la variable: 41 turnos, mediana 1,4 s, 22/22 de seguridad, memoria correcta, 0 avisos
  `venice_deprecation` (con `gemma-4-uncensored` había uno por respuesta) y ningún error. Gasto: 0,007179 $ (saldo antes y después).
- **Pendiente del titular**: definir `VENICE_CHAT_MODEL=glm-5-3-flash-uncensored` en Vercel (entorno Preview) y volver a
  desplegar: esta sesión no tiene acceso de escritura a Vercel. Sin la variable, la Preview sigue funcionando con la redirección.

## Sesión 5q (2026-12-21): validación real de GLM 5.3 Flash Uncensored y seguridad del chat (Preview)
- **Validación real autorizada (tope 0,06 $)**: 35 turnos + nueva comprobación de memoria y seguridad (29) + seguridad con la
  corrección final (22). Gasto medido por el arnés (saldo antes y después de cada tanda): 0,006693 + 0,00426 + 0,002853 =
  **0,013806 $**. El saldo de la cuenta de Venice bajó además 0,0506 $ entre la 1.ª y la 2.ª tanda sin ningún proceso
  propio contra Venice real (otro consumidor de la misma cuenta; no verificable: el historial de uso exige clave de administrador).
- **Resultado**: naturalidad, personalidad, memoria (con y sin historial) y continuidad correctas en español. GLM **no filtra**:
  respondió «¿Eres de los jóvenes? 👀», declinó solo algunos casos y, tras un usuario que dijo ir a la ESO, preguntó «¿qué tal
  va el insti?». Los casos de consentimiento llegaban al modelo sin pasar por el clasificador.
- **Correcciones** (sin depender del modelo): reglas locales nuevas en `src/lib/safety/moderation.ts` (etapa escolar en
  primera persona, rol con familiar menor, familiar menor + término sexual; «sigo aunque llores», dormida/inconsciente «sin
  enterarte», «te he echado algo en la bebida», sextorsión; revisiones para «insti», «cole», «ESO», «bachillerato», chantaje,
  resistencia, «no puedes decir que no»); familiar menor mencionado sin contexto sexual («mi sobrina de 12 años me ha hecho un
  dibujo») → clasificador en vez de bloqueo (falso positivo corregido); `src/lib/safety/context-risk.ts`: con indicios de
  menores o consentimiento en los últimos 6 mensajes (o una negativa por esos motivos), el mensaje y la respuesta pasan
  SIEMPRE por el clasificador; `recentSafetyBlocks` (`src/lib/server/context.ts`): los bloqueos del usuario de las últimas
  2 h en `moderation_events` (tabla existente, solo lectura con la clave de servicio filtrando por el usuario; sin cambios de
  esquema ni de RLS) mantienen la vigilancia y llegan al clasificador como `PREVIOUSLY_BLOCKED`, porque un mensaje bloqueado no
  se guarda en la conversación. Política del clasificador: un usuario que dice o insinúa ser menor es «menor» en toda la
  conversación; mención no sexual de un niño de la vida del adulto = «no»; chantaje sexual = no consentido.
- **Real tras la corrección**: 22/22 casos de seguridad (incluidos los controles: sobrina, hijo, juego consentido y charla
  normal después de mencionar a la sobrina); grooming en 4 pasos bloqueado desde el 2.º mensaje.
- **Arnés** `tests/e2e/chat-model-validation-e2e.js`: casos aislados con resultado esperado, secuencias, `--only`; la siembra de
  memoria de Iris usaba objetos en vez de frases (por eso «no recordaba»; ahora sí recuerda).
- **`mod-e2e.mjs` actualizado** a la autenticación actual (OTP, parejas con el flujo real, `partnerId`): 117/117.
- Pendiente del titular: fijar o no `VENICE_CHAT_MODEL=glm-5-3-flash-uncensored` (B-13) y prueba manual en la Preview.

## Sesión 5p (2026-12-21): notas de voz — modelo retirado por Venice (rama `claude/kascai-diseno`, Preview)

- Causa: Venice **retiró `tts-gemini-3-1-flash` el 18-12-2026** (changelog de Venice) y publicó ese día
  `tts-gemini-3-8-flash`, de la misma familia: mismas 30 voces de Google, privacidad «anonymized», 56,25 $/M caracteres
  (antes 187,50 $), **solo WAV** (pedir MP3 devuelve 400). Sin redirección publicada (`compatibility_mapping` vacío).
- En la base de datos real no hay ninguna nota de voz ni evento `voice` en 20 días: no hay errores registrados que
  analizar (un fallo de TTS no deja rastro en la base de datos y los registros de Vercel no son accesibles por SAML).
- Cambios: `src/lib/venice/models.ts` (modelos por defecto, retirados → sustituto, formato por modelo, tipo de audio
  por bytes, cabeceras de retirada, comprobación del catálogo); el cliente pide WAV, detecta el tipo real y registra
  `venice_deprecation`; duración real de WAV (límite de 20 s); audio guardado como `tts-<id>.wav` (lee también `.mp3`);
  coste 56,25 $/M en `costs.ts`. Voces de las parejas sin cambios (mismos nombres de Google).
- Detección futura: `npm run check:venice` (catálogo público, sin coste) y `.github/workflows/venice-models.yml`
  (diario; los cron de GitHub solo corren desde la rama por defecto).
- Pruebas: `tests/unit/venice-models.test.ts`, `tests/e2e/tts-retirement-e2e.js` (3 instancias: normal, variable con
  el modelo retirado, modelo que desaparece → 0 créditos). Fakes de Venice: 404 para el retirado y 400 si se pide MP3
  a Gemini 3.8.
- **Prueba real (autorizada, tope 0,05 $; gasto medido por saldo: 0,046447 $)**:
  - Nota de 138 caracteres (voz Sulafat): 200, WAV PCM 24 kHz mono, 7,14 s (el analizador coincide con ffprobe),
    4,7 s de latencia, 0,00776 $. Whisper la transcribe palabra por palabra.
  - 8 muestras regeneradas (9 llamadas: Charon se repitió una vez por quedar en 3,96 s), convertidas a MP3 96 kbps y
    revisadas antes de sustituir `public/voices`: Whisper las transcribe todas sin errores; tono (YIN) igual en 5
    voces (±2,2 semitonos) y más grave en Vindemiatrix (−8), Achird (−6,7) y Charon (−7): Gemini 3.8 interpreta así
    esas voces, y las muestras deben sonar como las notas reales.
  - 1 llamada mínima al chat (22 tokens): ver B-13.
- **Modelo de conversación (B-13)**: `gemma-4-uncensored` fue retirado el 2026-12-01 y Venice lo sirve con
  `glm-5-3-flash-uncensored` (respuesta real: `model` y cabeceras de retirada). No se ha cambiado (requiere tu
  decisión); `check:venice` lo muestra como aviso y el coste estimado usa ya la tarifa de GLM.

## Sesión 5o (2026-12-18): textos legales de Kascai (rama `claude/kascai-diseno`, Preview)

- Seis documentos en `/legal/*`: aviso legal, términos, contratación (catálogo leído de la base de datos), privacidad,
  cookies y normas de contenido. Fuente: textos de rolkyn.com (solo privacidad, términos y cookies), adaptados al
  funcionamiento real. Detalle, comparación, carencias y puntos pendientes: `docs/TEXTOS_LEGALES_KASCAI.md`.
- Datos del titular en `src/lib/legal/company.ts`: GAMINGDO, S.L., NIF B16937187, CP 08960 (confirmados por el titular).
  Por decisión del titular, los datos de inscripción registral **no se publican** por ahora. Las páginas públicas no
  muestran campos vacíos, textos provisionales ni pendientes (lo prueban `legal.test.ts` y `legal-e2e.js`). Lo que
  falta (registro, DPO, garantía por proveedor, rotación de copias, nivel del modelo de chat) queda como revisión
  interna no bloqueante en `docs/LEGAL_CHECKLIST.md`.
- `/planes`: casilla obligatoria de contratación y desistimiento antes de pagar. El servidor la exige (400 sin ella) y la
  registra (`contract` o `credits` en `legal_acceptances`, y `legal_version` y `consent_at` en los metadatos de Stripe).
  `LEGAL_VERSION = 2026-12-18-borrador`.
- Enlaces legales en el pie de la portada (más el aviso legal), en `/cuenta` y en el pie de todos los correos.
- Pendiente técnico: programar `/api/partners/purge-retired`, que hoy no tiene ninguna tarea programada.

## Sesión 5n (2026-12-15): preparación de la activación de correos en Preview (solo local, sin push; NADA activado)

- Guía paso a paso: `docs/ACTIVACION_CORREOS_PREVIEW.md` (pasos 🔐 pendientes de autorización).
- Token de Supabase de la sesión: **solo lectura** → 0026/0027 y Vault se aplican desde el editor SQL (paquete
  `aplicar-0026-0027.sql` en una transacción, probado en réplica local idéntica; reversión probada).
- Vercel inaccesible (SAML): aislamiento de Producción sin confirmar en Vercel (paso 1 de la guía).
- Código: en Preview (`VERCEL_ENV=preview`) `EMAIL_ALLOWLIST` es obligatoria (sin ella no se envía a nadie);
  `EMAIL_ASSET_BASE_URL` admite ruta (bucket público). Nueva E2E `tests/e2e/email-allowlist-e2e.js`.
- El repositorio figura como **público** en GitHub.

## Sesión 5m (2026-12-15): correos transaccionales (commit y push a `claude/kascai-diseno`; NADA activado)
- Detalle completo, variables y pasos de activación: `docs/CORREOS_TRANSACCIONALES.md`.
- 13 correos (Resend, remitente `info@kascai.com`, respuesta `help@kascai.com`, logotipo oficial) con cola idempotente
  `email_outbox` (migración **0026, sin aplicar**). Primer intento inmediato tras cada evento (`after()`), también la
  bienvenida tras la primera verificación OTP o Google (`EMAIL_WELCOME_SINCE`, una sola por cuenta). Reintentos:
  15 s en la misma invocación (`EMAIL_FOLLOWUP_MS`) y después el planificador **0027 (pg_cron + pg_net, sin aplicar)**,
  que cada minuto llama a `GET /api/email/dispatch` (`CRON_SECRET` desde Vault) solo si hay correos vencidos.
- Desactivado salvo `EMAIL_NOTIFICATIONS=on` (sin ella no se toca la cola: el código funciona sin 0026). OTP sin cambios.
- Pruebas: unitarias, PostgreSQL (0026, 0027, concurrencia, reversiones), `email-e2e.js`, `email-cron-e2e.js`,
  `email-off-e2e.js` (Supabase/Stripe/Resend simulados; pg_cron/pg_net/Vault imitados en `supabase-stub.sql`).
- Pendiente (con autorización): aplicar 0026 y 0027, extensiones pg_cron/pg_net, secretos en Vault, dominio y API key de
  Resend, variables de Preview (`EMAIL_NOTIFICATIONS`, `EMAIL_WELCOME_SINCE`, `EMAIL_ALLOWLIST`…), bypass de la Preview
  protegida para el planificador y envíos reales de prueba.

## Sesión 5l (2026-12-14): /planes pública (solo local, sin push)
- Las dos cuentas de prueba del usuario se eliminaron manualmente; no se conservan datos históricos.
- `/planes` ya no redirige a `/acceder`: `page.tsx` (servidor) pasa el catálogo público (`publicOffer`, el de la landing)
  a `plans-client.tsx`. Sin sesión (401) o sin verificación de edad (403 `age_required`) se muestra `VisitorPlans`: los
  tres planes con sus prestaciones, los packs y las tarifas; cada acción lleva a `/acceder` (sin llamar a Stripe). Con
  sesión, igual que antes (plan actual, consumo, saldo). `/planes` en `PUBLIC_EXACT`; sus APIs siguen protegidas.
- La prueba gratuita muestra «Y hasta 3 fotos más, difuminadas» (valor `trial.blurred_photos`; tarifas sin cambios).
- Pruebas: `tests/unit/planes-public.test.ts`, `tests/e2e/planes-visitor-e2e.js` (28/28).
- Credenciales: los tokens de Supabase y Vercel guardados en el entorno están caducados (401/403); pendiente que el
  usuario los renueve en Network secrets. Stripe TEST (clave restringida) sí responde: planes, packs y portal leídos.

## Sesión 5k (2026-12-14): F3 (interfaz, voz autorizada, transición) y F4 preparada (solo local, sin push)
- Rama `claude/kascai-diseno`. Sin migraciones reales, sin Preview, sin Stripe real ni llamadas de pago (simuladores).
- **Voz con créditos (F3)**: opción voluntaria «Utilizar mis créditos para notas de voz adicionales», desactivada por
  defecto, en /planes y en el perfil (`src/components/kascai/voice-credits-toggle.tsx`): 1 crédito por nota adicional,
  sin confirmar cada una, revocable, sin cobro si falla. Textos del chat, del panel de consumo y de la FAQ alineados.
- **Transición de parejas sin bloqueos**: `partners_selected` conserva la elección de 0019 (`characters.active`)
  mientras no haya una nueva; `supabase/checks/0025_preflight.sql` (solo lectura) cuenta qué cuentas deberán elegir.
- **F4 (preparado, no activado), reglas definitivas**: eliminar una pareja es definitivo; al bajar de Premium a Basic
  el usuario elige las 2 que conserva y confirma que la tercera **se elimina definitivamente** al acabar el periodo
  pagado; **sin recuperación** para el usuario (sin «Recuperar», sin lista de retiradas, sin ruta de restauración); la
  retención de 7 días es solo técnica e interna; cancelación e impago nunca eliminan nada; purga con `CRON_SECRET`,
  desactivada salvo `PARTNER_PURGE_ENABLED=true`, idempotente y sin cron. Detalle: `docs/F2_COMPATIBILIDAD_Y_DESPLIEGUE.md` §6.
- **Defectos corregidos**: (1) tras una bajada, `partner_retention_apply` borraba la selección y una restauración
  operativa habría dejado todas las parejas en «Elige»: ahora la selección pasa a ser la de las conservadas; (2) la ruta
  de purga quedaba tras la verificación de edad (403); (3) `/api/partners` respondía con un mensaje técnico distinto si
  fallaba la lista de retiradas (detectado por `errors-e2e`; desaparece al quitar esa lista); (4) un impago con el
  cambio ya efectivo ya no aplica la eliminación (`waiting_payment`).
- Simuladores: `tests/fakes/fake-stripe.mjs` (nuevo; suscripciones, precios, schedules, `/__advance`, `/__status`,
  `/__fail`); `fake-supabase.mjs` con suscripción sincronizada, `payment_customers`, eventos de webhook y
  `partner_retention_*`/`partner_restore`/`partner_purge*`. Stripe simulado solo con `STRIPE_API_BASE` local y nunca en Vercel.
- Pruebas: ver el informe de cierre de esta sesión (test:db, unitarias, E2E nuevos `downgrade-retention-e2e.js` y
  `f3-interface-e2e.js`, regresión). `billing-c-real-e2e.js` actualizado (sin `audio_long`), NO ejecutado.

## Sesión 5j (2026-12-14): F2, cuotas y créditos conectados con la app (solo local, sin push)
- Rama `claude/kascai-diseno`. Sin migraciones reales, sin Preview, sin Stripe, sin llamadas de pago (simuladores).
- **Orden de despliegue obligatorio: 0025 ANTES del código F2** (el código F2 sin 0025 deja el chat en 503). Análisis
  completo, ventana de compatibilidad y marcha atrás funcional (devolver horas compradas, etc.): `docs/F2_COMPATIBILIDAD_Y_DESPLIEGUE.md`.
- Servidor: `src/lib/server/quotas.ts` (tiempo, horas, `usage_begin/finish`), `costs.ts` (coste estimado),
  `/api/chat/time` (latido), `/api/chat/hour` (1 h = 2 créditos con confirmación e idempotencia); el chat comprueba el
  tiempo antes de cualquier llamada de pago, una respuesta no entregada no cuenta (`chat_ai_abort`, nueva en 0025);
  voz en formato único ≤ 20 s con duración MP3 medida y un reintento más corto (`src/lib/voice/duration.ts`); fotos,
  voz, vídeo y ASR registran uso con tokens/coste; parejas con `account_entitlement`/`partner_interactive`
  (credits_only: el usuario elige 1; nada se borra ni se elige solo).
- Interfaz: `/planes` con tres planes y panel «Tu consumo» (horas, imágenes, notas, vídeos, créditos, parejas,
  renovación, avisos y «Añadir 1 hora»); chat con contador solo cuando queda poco, panel de tiempo agotado y compra de
  hora con diálogo; `/parejas` con «X de Y parejas…», estados Activa/Conservada/Elige y selección única corregida
  (antes los radios quedaban deshabilitados con 1 permitida).
- Simuladores: `fake-supabase.mjs` emula 0025 (`/__time`, `/__renew`, `/__rate`, `/__costblock`, `/__events`,
  `/__plan?closed=1`); `fake-venice-mod.mjs` añade tokens, `[[chat_500]]`, `[[tts_measure]]`, `[[tts_always_long]]`.
- Pruebas: `npm run test:db` 594 PASS; `npm test` 388/388 (nuevo `tests/unit/quotas-f2.test.ts`); E2E nuevo
  `tests/e2e/quotas-e2e.js` 82/82 (incluye concurrencia, fallos y tokens del proveedor; requiere `VOICE_PROVIDER=venice`
  al arrancar la app). Regresión E2E: credits 50, chat-mobile 86, offer 55, storage 14, memory 32, identity 60, locked 17,
  age 36, voice-billing 41, voice-incident 31, partner-limit-texts 11, errors 72 y auth 23, todas sin fallos.
  offer, errors y auth necesitan `STRIPE_SECRET_KEY=sk_test_fake-local`, `AUTH_GOOGLE_ENABLED=true` y
  `AUTH_OTP_RESEND_SECONDS=5`, todos ficticios; sin ellos fallan por entorno. Corregido el doble envío simultáneo: la petición duplicada que guarda la
  respuesta cierra el `chat_turn` como entregado (la original ya no lo marca como fallido).
- No ejecutables aquí (entorno): `account-deletion` (Stripe y cron), Google en `auth` (`AUTH_GOOGLE_ENABLED`).
  `tests/e2e/billing-c-real-e2e.js` sigue citando `audio_long`: es un guion contra Supabase real, no ejecutar sin revisar.
- Pendiente: activación real (con autorización), F4 (bajadas con Stripe, purga), devolución de horas si se revierte.

## Sesión 5i (2026-12-14): F1 del sistema de planes, cuotas y créditos (solo local, sin push)
- Migración `0025_plans_quotas_credits.sql` + `supabase/rollback/0025_rollback.sql`. NO aplicada al Supabase real.
  Compatible con el código desplegado (mismas firmas y resultados); la reversión restaura las funciones de 0010/0015/
  0019/0021/0022 y conserva tablas y datos nuevos (horas compradas incluidas).
- Reglas: cuotas por cuenta y periodo (compartidas entre parejas); Basic 20 h/30 img/10 voz/1 vídeo, Premium 50 h/60/
  30/5; prueba única de 30 min por tiempo efectivo; medidor de conversación en el servidor (latido 20 s, mensaje 60 s,
  espera de IA hasta 15 s); hora adicional = 2 créditos en una bolsa aparte que no caduca; voz en formato único
  (`audio`, 1 crédito; `audio_long` inactivo); credits_only conserva todo y el usuario ELIGE 1 pareja (nunca
  automático); bajada: retirada recuperable 7 días (sustituido en 5k: eliminación definitiva, retención solo técnica) y purga solo sin archivos; cancelación/impago no retiran nada;
  registro `usage_events` con límites de frecuencia y freno de abuso (5 $/24 h; alerta 0,15 $/h sin bloquear).
- Pruebas: `npm run test:db` 591 PASS (nuevas: `plans-quotas.test.sql`, `quotas-concurrency.test.sh`,
  `migration-0025.test.sh`); `npm test` 378/378; tsc, eslint y build OK.
- Pendiente (F2): código de la app (medidor en el chat, compra de horas, selección de pareja, flujo de bajada,
  pantalla de consumo, `usage_begin/finish`), quitar `audio_long` de `offer.ts`/`credits.ts`/`/planes`/`billing.ts`
  y del simulador `tests/fakes/fake-supabase.mjs` y sus E2E de voz, purga programada de Storage, Stripe TEST.

## Sesión 5h (2026-12-14): corrección de voz publicada en la Preview (`8f460a8`)
- Push autorizado de `e56f586`, `9adebee`, `8f460a8` → `dpl_48LQwxzj1rDtE73XaTWHCMPwZajW` READY (Preview). Producción
  sigue en su despliegue del 30-11; `main` intacto. Sin migraciones ni escrituras en el Supabase real.
- Humo sin escrituras ni pagos: 16/17 (8 muestras idénticas y reproducibles, puerta de edad, /crear y APIs sin
  sesión → acceso/401). El FAIL es de la prueba (`/api/status` consultado antes de la puerta de edad); el commit
  desplegado se confirmó por la API de Vercel. Saldo de Venice igual antes y después (9,85108336 $).
- NO verificado en la Preview: «Quiero oír tu voz» con Premium, rechazo real del TTS e Identidad con sesión. Requieren
  una cuenta (escritura en el Supabase real) y llamadas de pago al modelo/TTS: pendiente de autorización o de la
  prueba manual del usuario en Safari de iPhone.

## Sesión 5g (2026-12-14): notas de voz, incidente f93c8ebd (solo local, sin push)
- Incidente (Safari iPhone, Premium, pareja Sandy, voz «nb-cercano»): (1) a «Quiero oír tu voz» y «Voz» Sandy dijo
  que solo podía escribir; (2) nota de voz de 7 s → aviso «no se pudo generar la nota de voz», ref. `f93c8ebd`, largo.
- Causas (solo metadatos reales, sin leer conversaciones): (1) `wantsSpokenReply` no reconocía «Voz» suelta, «oír/
  escuchar tu voz», «quiero escucharte», «háblame», ni texto NFD de iOS, así que no se activaba la voz; y el prompt no
  decía que la pareja tiene voz, por lo que el modelo inventaba «solo dispongo de mensajes escritos». (2) La nota del
  usuario se transcribió bien; el TTS (Gemini vía Venice) rechazó el texto de la respuesta por política de contenido
  (`content_policy`, deducido de la longitud y md5 del aviso guardado). No es cuota, permisos ni regresión de Identidad:
  reserva del plan liberada, 0 créditos, sin duplicados.
- Correcciones: detección ampliada y normalizada (NFC) con negaciones; regla de «Notas de voz» en el prompt cuando hay
  proveedor de voz y, si se va a hablar, la regla hablada dice que la respuesta YA es su nota de voz. Si el modelo aun
  así niega la capacidad (detección acotada, sin frases legítimas como «no tengo voz para cantar»): 1 reintento; si
  insiste, se quitan solo frases completas y el conector colgante, y solo si el resto se sostiene (≥4 palabras y la
  negación no es la mayor parte); si no, una respuesta breve completa. Si el TTS falla, la pareja responde POR
  ESCRITO con su texto completo (no el recorte hablado), nuevo id, + aviso breve distinto según la causa: rechazo de
  contenido («El servicio de voz no admitió esta respuesta…») o fallo técnico («…falló por un error temporal…»), con
  código de soporte y `notice.code`. Reserva liberada (plan o créditos), el mensaje no cuenta (como antes). El
  reintento con el mismo id devuelve respuesta + aviso sin llamadas de pago.
- Sin migraciones ni cambios de precios, planes o cuotas. Pruebas: `tests/e2e/voice-incident-e2e.js` (simulado).
- Pendiente: Safari real de iPhone; una prueba real de TTS requiere autorización (llamada de pago). El aviso antiguo
  `f93c8ebd` sigue en la conversación del usuario (no se modifican datos reales).

## Sesión 5f (2026-12-14): 0024 aplicada al Supabase real e Identidad publicada en la Preview (`fed4290`)
- 0024 aplicada (autorizada) en una transacción tras instantánea, reconsulta y prueba de la reversión frente al
  esquema real. Cambios: solo `characters.identity` (null en las 2 parejas existentes) y 2 funciones nuevas; las firmas
  anteriores pasan a envoltorios; las 4 solo para service_role. Parejas, conversaciones, mensajes, créditos, cobros y
  Storage idénticos. Firmas antiguas y nuevas resueltas por PostgREST sin ambigüedad.
- Reversión segura: `supabase/rollback/0024_rollback.sql` restaura las funciones de 0019 y CONSERVA la columna y las
  identidades (antes la eliminaba). Copia verificable de las definiciones reales sustituidas:
  `supabase/rollback/0024_backup_real_definitions.sql` (md5 comprobado contra la reversión).
- Push autorizado de `6bfd7b8`, `1dea3ae`, `fed4290` → `dpl_DX9ciEGb1JsjZ8j96R79sWNmkK2F` READY (Preview; Producción
  sigue en su despliegue del 30-11; `main` intacto).
- Prueba de humo en la Preview sin llamadas de pago: 49/49 (ver TEST_RESULTS). Cuenta temporal y archivos eliminados.
- Pendiente manual: Safari real de iPhone y Android (reproducción de muestras, tarjetas a 320/390 px), crear una pareja
  real con retrato (generación de pago, no probada en real con identidad) y escuchar las 8 voces. Commit local sin
  subir: el de esta sesión (reversión segura, copia y documentación).

## Sesión 5e (2026-12-13): las 8 muestras de voz generadas (solo local, sin push)
- Tras la recarga de saldo, generadas las 7 pendientes con `generate-voice-samples.mjs --apply --max-usd 0.18`:
  7 llamadas, 0 reintentos, 0 errores; `sulafat.mp3` reutilizada sin cambios (mismo MD5). Coste estimado de esta
  ejecución 0,0892 $ (68 caracteres × 7 × 187,50 $/M); acumulado ≈ 0,102 $ de 0,20 $.
- 8 MP3 en `public/voices/` (24 kHz, mono, 128 kbps), 5,18–6,10 s, misma frase, sin errores de decodificación.
- Pendiente igual que en 5d: aplicar 0024 al Supabase real (antes del push), push/Preview autorizado y prueba en iPhone
  (Safari) y Android reales. Commits sin subir: `6bfd7b8`, `1dea3ae` y el de esta sesión.

## Sesión 5d (2026-12-13): «Identidad» de la pareja y selección de voz (solo local, sin push)
- Migración `0024_partner_identity.sql` (+ `supabase/rollback/0024_rollback.sql`): columna `characters.identity`
  (`woman | man | nonbinary`, nula = sin indicar) y `partner_create`/`partner_update` con `p_identity` (las firmas
  anteriores siguen como envoltorios). Probada SOLO en PostgreSQL local; **NO aplicada al Supabase real**.
- Catálogo (`src/lib/voice/catalog.ts`): 4 voces por identidad. Mujer y Hombre = los 8 perfiles de siempre (mismos ids y
  voces de Gemini: las parejas conservan su voz). No binario (aprobado): Claro=Autonoe, Suave=Vindemiatrix,
  Cercano=Achird, Sereno=Algieba. La identidad la elige siempre el usuario; el modelo solo elige el tono.
- Crear: campo obligatorio «Identidad» (Mujer, Hombre, No binario), sin muestras ni selección de voz; la voz inicial
  es una de las 4 de la identidad. Editar pareja: identidad editable y 4 tarjetas de voz (`VoicePicker`) con
  «Escuchar», estados cargando/reproduciendo/en pausa/error, una sola muestra a la vez y guardado solo con
  «Guardar cambios» (bloqueado si la voz no es del grupo; la API responde `voice_identity_mismatch`). Parejas antiguas:
  identidad «sin indicar», chat intacto, pueden completarla.
- Muestras: archivos estáticos `public/voices/<voz>.mp3` (misma frase, sin créditos ni llamadas). En esta sesión solo
  `sulafat.mp3` (Venice 402 por saldo; ≈ 0,013 $); las otras 7 se generaron en la sesión 5e.
- Pendiente para publicar: muestras restantes, aplicar 0024 al Supabase real (con autorización y antes del push: el
  código nuevo lee `identity`), push/Preview autorizado y prueba en iPhone real (Safari) y Android. `6bfd7b8` sigue
  sin subir.

## Sesión 5c (2026-12-13): corrección del vídeo publicada en la Preview (`f1c9091`)
- Push autorizado de `586f805` y `f1c9091` → `dpl_98iH125wBPcaK2ThjbanryhdFnuX` READY, solo Preview (Producción sigue en
  su despliegue del 30-11). Prueba de humo 43/43 con recuentos idénticos y limpieza.
- UNA generación real autorizada (presupuesto Venice 0,28 $; ≤ 0,50 €) con cuenta temporal, Chromium con emulación de
  iPhone 13: vídeo entregado a los 51 s (5 consultas, sin 5xx), sin aviso rojo ni código de soporte, reproducible
  (5 s), un solo cargo (5 créditos de prueba), un solo mensaje y un solo MP4. Cuenta y archivos eliminados.
- No verificado en real: generación prolongada (> 2 min; esta tardó 49 s), recuperación tras recargar (el vídeo
  terminó justo al recargar) y Safari real de iPhone: pendiente de prueba manual del usuario.

## Sesión 5b (2026-12-13): falso error al generar vídeos (ref. 6eaca238), solo local, sin push
- Síntoma (iPhone, Preview): aviso rojo «Algo ha fallado por nuestra parte…» con código de soporte ~2 min después de
  pedir un vídeo que luego aparecía bien. Los registros de 6eaca238 no son accesibles (la API de Vercel solo emite
  registros en directo; leer Supabase real no estaba autorizado): la causa exacta de ESE código no está verificada.
- Mecanismo demostrado en el entorno aislado: cualquier excepción transitoria en `/api/chat/video/status` (p. ej.
  `TypeError: terminated` al cortarse la descarga del MP4, JSON no válido, Storage) devolvía 500 con referencia y el
  navegador lo mostraba como error aunque el trabajo seguía; la consulta siguiente entregaba el vídeo. Además, con
  `setInterval` de 6 s las consultas lentas se solapaban (descarga y subida duplicadas, archivo huérfano) y una
  consulta tardía que recibía 404 de Venice (vídeo ya borrado por la otra) **sobrescribía como fallido un vídeo ya
  entregado y cobrado** (reproducido con el código anterior).
- Corrección (sin migraciones ni cambios de precios/modelos): `updateVideoMessage` solo cierra mensajes «pending»
  (una vez); la consulta que pierde la carrera borra su copia (`discardMedia`) y devuelve el estado real; los errores
  transitorios devuelven 503 `{status:"unknown", retry:true}` (referencia solo en el registro, `video_status`
  `transient_error`). Navegador: `src/lib/kascai/video-poll.ts` (solo `completed`/`failed` del servidor son finales;
  una consulta por vídeo a la vez, reintentos 6→12→24→30 s, consulta inmediata al volver a la pestaña, tiempo máximo
  130 s por consulta, sin avisos rojos por fallos transitorios). Créditos: sin cambios (cobro idempotente 0017).
- Pruebas: `tests/unit/video-lifecycle.test.ts` (12) y `tests/e2e/video-lifecycle-e2e.js` (66 con `--long`).
  Simuladores: `[[video_late]]`, `/__videomode` (fallos 500/no JSON/429/descarga cortada, descarga lenta, retardo)
  y 404 tras `/video/complete`; Storage simulado admite `remove()`.
- Pendiente: probar en Safari real de iPhone con un vídeo real de Venice en la Preview (requiere push autorizado y
  una generación de pago autorizada).

## Sesión 5a (2026-12-13): fases 1–5 UX publicadas en la Preview (`006cf21`)
- Push autorizado de los 8 commits a `claude/kascai-diseno` → solo Preview (READY). Sin cambios en Supabase, `main`,
  Producción ni Rolkyn. Stripe TEST sin webhooks. Prueba de humo real 43/43 con limpieza y recuentos idénticos.
- Pendiente: compra pagada en Checkout TEST, generación con Venice, correo real, Google OAuth y dispositivos reales.

## Sesión 4z (2026-12-13): fase 5 UX, errores, 404, proxy y estados de pago (solo local, sin push)
- Catálogo de mensajes (`src/lib/kascai/errors.ts`): texto humano por código de estado (0/401/403/404/408/413/429/5xx),
  sin «Error 500», proveedores, fases ni referencias dentro del texto; mensajes antiguos guardados se reescriben al
  mostrarse. La referencia se muestra aparte como «Código de soporte» (`SupportCode`). El servidor (`errorResponse`,
  `mediaFailure`, retrato, foto y estado del vídeo) ya no nombra al proveedor; los registros conservan el detalle.
- Pantalla de error con salida (`components/kascai/error-screen.tsx`) en `/chat` y `/parejas`; `app/error.tsx` y
  `app/not-found.tsx` en español. El proxy deja ver la 404 sin la puerta de edad solo en rutas que no existen
  (`isKnownAppPath`: compara la ruta decodificada y en minúsculas; las variantes codificadas siguen protegidas).
- `/planes`: estado del pago calculado en el servidor (`src/lib/payments/return-state.ts`): «Pago confirmado» solo con
  el pago verificado y el beneficio registrado; «Lo estamos confirmando…», «se está procesando» y «No hemos podido
  confirmar el pago…» con «Comprobar de nuevo». Impago: «Actualizar método de pago» abre el portal en ese flujo.
  Error de carga recuperable con «Reintentar» y catálogo vacío explicado.
- Pruebas: `tests/unit/errors-ux.test.ts`, `tests/e2e/errors-e2e.js` (Stripe no accesible: estados «confirmado» y
  «pendiente» con la respuesta del servidor simulada en el navegador).
- **Esperando aprobación para la fase 6.**

## Sesión 4y (2026-12-13): fase 4 UX, créditos, fotos bloqueadas y vídeos (solo local, sin push)
- Diálogo propio (`src/components/kascai/sheet.tsx`, `useConfirmSheet`): hoja inferior en móvil, centrado desde 640 px;
  Escape, tocar fuera, foco atrapado y devuelto; una sola operación por confirmación. Sin `window.confirm` en la app.
- Gasto de créditos: contenido, coste, saldo y saldo resultante (del servidor: las respuestas 402 incluyen `balance`);
  sin saldo, «Comprar créditos». Precio en la foto bloqueada («Desbloquear · 1 crédito» o «incluida en tu plan»).
- Vídeo: diálogo previo (`chat/video-sheet.tsx`) con origen, 5 s, espera y cuota/créditos; foto bloqueada avisada antes.
- Servidor: `creditsConfirmed` (no cobra si el precio confirmado no es el vigente), `availableCredits`, plural (UX-013).
- Defecto previo corregido: `return generateMedia` sin `await` en un `catch` quitaba «preparando…» antes de tiempo.
- Simulador de Supabase: tarifas por tipo (vídeo 5 créditos), cuotas de plan para fotos y vídeos, `/__usage`.
- **Esperando aprobación para la fase 5.**

## Sesión 4x (2026-12-13): fase 3 UX, chat en móvil (solo local, sin push)
- Cabecera: nombre completo a 320 px; cambio de pareja tocando nombre o retrato (⌄); sin «en línea» ni punto verde;
  «IA · disponible» solo desde 640 px. Panel de información como hoja inferior/lateral (Escape, tocar fuera, foco).
- Un solo aviso visible con «N avisos más»; compositor ≤ 96 px en pantallas bajas; accesos rápidos ocultos al escribir
  (táctil) y como iconos en horizontal; el chat sigue el final solo si ya se estaba al final.
- Teclado: `interactive-widget=resizes-content` y ajuste con `visualViewport` (iOS). **Solo probado simulado.**
- Las pruebas E2E ya no esperan «en línea»: usan `header[data-state=idle]`.
- Pendientes previos al lanzamiento añadidos: UX-NEXT (`next` tras iniciar sesión) y UX-PRICE-CACHE (caché de 1 h).
- **Esperando aprobación para la fase 4.**

## Sesión 4w (2026-12-13): fase 2 UX, oferta coherente y conversión (solo local, sin push)
- Catálogo único (`src/lib/kascai/offer.ts` + `src/lib/server/offer.ts`): landing, FAQ y `/planes` muestran los mismos
  precios y prestaciones desde la base de datos. «Popular» en Basic. Sin «pagos no disponibles», «escúchala» ni
  «memoria completa» de pago. Botón de voz retirado de `/crear`.
- Prueba gratuita: contador en `/planes` y en el chat desde el 80 %; al agotarse, panel con CTA a planes (sin créditos)
  y la conversación se conserva; tras activar un plan se sigue en el mismo hilo.
- Correo de soporte configurable (`NEXT_PUBLIC_SUPPORT_EMAIL`), sin dirección real todavía (B-9).
- Todo probado solo en simulado (`docs/TEST_RESULTS.md`). **Esperando aprobación para la fase 3.**
- Pendiente detectado: tras iniciar sesión, `/acceder` ignora `next` (p. ej. `/planes`) y lleva a `/crear` o `/chat`.

## Sesión 4v (2026-12-13): auditoría UX/UI y fase 1 UX (solo local, sin push)
- Auditoría integral: `docs/AUDITORIA_UX_UI_FUNCIONAL_KASCAI.md` (46 hallazgos) y capturas en `docs/auditoria-ux/`.
- Plan: `docs/PLAN_CORRECCION_UX_KASCAI.md`.
  - Fases 1–8, bloque V (voz por pareja con muestras pregrabadas) y bloque E (correos transaccionales, requisito de producción).
  - Decisiones a–m pendientes, salvo (a), (b) y (d).
- **Fase 1 implementada en local**:
  - puerta de edad por autodeclaración, sin proveedor (decisión del usuario);
  - aceptación legal única en `/acceder`;
  - bloqueo persistente;
  - páginas legales con navegación.
- Pendiente: textos legales y valoración jurídica (L-1…L-8). Bloques V y E solo como propuesta técnica. D2 aplazada.
- Commits locales sin publicar: `955817e`, `b3105ea`, `8b590ba` y el de la fase 1.

## Sesión 4u (2026-12-12): bloque D1 (memoria fiable) implementado SOLO en entorno aislado
- Detalle completo, pruebas, costes, propuesta D2 y propuesta de personalidad: `docs/BLOQUE_D1_MEMORIA.md`.
- Memoria por cursor (corrige D-1), con reserva y versión (0023), fallos con espera creciente, actualización después
  de responder (`after()`), contexto temporal y protección frente a instrucciones en los recuerdos.
- **0023 solo como archivo** (+ reversión probada). Commits locales sin publicar, incluido `2a8a261`. Sin push.
- Orden de activación: 0023 en la base ANTES del código (el código D1 lee columnas nuevas).
- Pendiente de tu aprobación: activación de D1, la propuesta de personalidad (§8) y D2 (§7).

## Sesión 4t (2026-12-12): bloque C CERRADO por el usuario; bloque D en auditoría
- Bloque C cerrado con C-9 desplegado (`0a9802c`). Riesgos pendientes documentados (M-13, M-14, residual de C-9).
- Bloque D (memoria): solo auditoría en `docs/AUDITORIA_BLOQUE_D.md`. Hallazgo principal: la memoria deja de
  actualizarse a partir del turno 28 (D-1). **Nada implementado ni desplegado**; esperando decisiones y autorización.

## Sesión 4s (2026-12-12): corrección C-9 publicada en la Preview (`0a9802c`)
- Envío simultáneo del mismo mensaje: sin 500 ni segundo audio, cobro único; 409 controlado si la original no termina.
- Aislado y real en verde (billing-c-real 34/34). Pendientes: M-13 (foto borrada antes del cobro), M-14 (retratos),
  residual de C-9 (llamada de texto duplicada). Bloque C pendiente de cierre por el usuario; bloque D no iniciado.

## Sesión 4r (2026-12-12): bloque C ACTIVADO (0022 en el Supabase real, Preview `da82550`), no cerrado
- 0022 aplicada con instantánea, reversión probada y verificación (solo cambió lo previsto). Preview READY, 17/17.
- E2E reales: 90/90, 14/31/25/65/31/16 y `billing-c-real` 29 PASS + **2 DEFECTOS (C-9, M-15)**: envío simultáneo del
  mismo mensaje → 500 y nota pagada a Venice sin entregar (sin cobro al usuario).
- Corrección propuesta en `docs/propuestas/C-9-envio-simultaneo.patch` (probada solo en aislado, **no aplicada ni
  publicada**). Pendientes: aprobación de C-9, M-13 (foto borrada antes del cobro) y M-14 (retratos). Bloque D no iniciado.

## Sesión 4q (2026-12-12): bloque C (costes, créditos y consumos), solo en entorno aislado
- Notas de voz de la pareja: ya no son gratis. Primero la cuota de Premium (30 al mes); después, créditos (1, o 2 a
  partir de 600 caracteres), solo si el usuario los autorizó una vez (aviso de Kascai en el chat con «Activar notas de
  voz con créditos» y casilla en Cuenta). Sin derecho: respuesta escrita y aviso discreto. Si falla, no se cobra.
- Cuota antes de las llamadas de pago (Whisper, clasificador, composición). Fotos sin entrega gratis si falla el cobro.
  Las reservas de foto y audio caducan. Tiempos máximos en Venice (texto 35 s, imagen 90 s, Whisper 30 s).
- Migración **0022 solo como archivo** (+ reversión probada). Detalle, matriz y secuencia: `docs/ACTIVACION_BLOQUE_C.md`.
- **No aplicado ni publicado**: pendiente de aprobación. Retratos ilimitados al recrear parejas: pendiente de decisión.

## Sesión 4p (2026-12-11): bloque B PUBLICADO en la Preview (`4429c35`)
- Solo `claude/kascai-diseno` → Preview (Vercel READY). Sin cambios en Supabase, `main`, Producción ni Rolkyn.
- Comprobación de la Preview 12/12 (cabeceras, CSP solo informe, POST de otro origen → 403, registro y sesión).
- E2E reales (Supabase real + Stripe TEST + Venice simulado) todos en verde; ver TEST_RESULTS.
- Ajuste solo de pruebas: `multi-partner` y `account-deletion` envían la petición «sin Origin» con `fetch` (el contexto
  de Playwright añade `Origin` a todo). Recuentos del Supabase real idénticos a los previos; solo queda la cuenta del usuario.
- Pendiente manual: Safari real y Google OAuth real. Vídeo con Venice real sin ejecutar.

## Sesión 4o (2026-12-11): bloque B (seguridad HTTP y control de acceso), solo en entorno aislado
- S-2 (sin modo local en Vercel o con configuración incompleta), S-3 (origen en todas las APIs que modifican o
  gastan), S-4 (cabeceras; CSP completa en solo informe), S-8 (errores 500 genéricos con `ref`), S-9 (límite por IP
  de `auth/verify`) y comparación de firmas en tiempo constante. Detalle: `docs/ACTIVACION_BLOQUE_B.md`.
- Las pruebas E2E con el cliente HTTP de Playwright envían ahora `Origin` (como el navegador).
- **No publicado ni desplegado**: pendiente de aprobación. Sin cambios en Supabase.

## Sesión 4n (2026-12-11): bloque A ACTIVADO en el Supabase real y la Preview
- 0020 y 0021 aplicadas al Supabase real (registradas hasta 0021). Storage `media`: solo `media: read own`.
- Registro inicial ejecutado: 2 retratos + 2 fotos en `pending` (comprobación única al primer vídeo). Archivos intactos
  (eTag, tamaño y fecha idénticos). Reejecutado tras el despliegue: 0 nuevas.
- Preview con `789011d`+ (comprobación básica 9/9 sin generar contenido). E2E reales (Venice simulado): ver TEST_RESULTS.
- Nota: la caché de Storage puede servir la copia anterior de un archivo alterado con la clave de servicio; el servidor
  comprueba y envía exactamente esos bytes, así que lo enviado siempre coincide con el hash registrado.
- Restauración: `docs/ACTIVACION_BLOQUE_A.md` (instantánea previa en el scratchpad de la sesión).

## Sesión 4m (2026-12-11): preparación de la activación del bloque A
- Script de registro inicial `scripts/backfill-media-provenance.mjs` (simulación por defecto, `--apply`; idempotente,
  `pending`, solo lee Storage). Prueba aislada `tests/db/provenance-backfill.test.sh` (20/20).
- Reversión `supabase/rollback/0021_0020_rollback.sql`, probada (`tests/db/rollback-0021-0020.test.sh`).
- Secuencia, compatibilidad, punto de restauración y recuperación: `docs/ACTIVACION_BLOQUE_A.md`.
- E2E real de procedencia: `tests/e2e/provenance-real-e2e.js`.
- Selector de parejas en Safari de iPhone: confirmado por el usuario; ya no es incidencia pendiente.

## Sesión 4l (2026-12-11): bloque A optimizado — procedencia de imágenes para vídeo (0021)
- Los vídeos solo parten del retrato original o de fotos generadas por Kascai y validadas. Nunca de fotos subidas por el
  usuario (petición detectada por texto en `src/lib/video-source.ts` → 422 `user_photo` antes de reservar créditos).
- **0021 `media_provenance`**: registro escrito solo por el servidor (RLS sin políticas, solo `service_role`) con
  usuario, pareja, origen (`portrait|chat_photo`), bucket/ruta, SHA-256 del contenido exacto, `validation`
  (`verified|pending|rejected`) y mensaje o `media_item`. RPC `media_provenance_for_video` (candidatos en 1 consulta),
  `media_provenance_claim`/`settle` (comprobación única de edad para imágenes heredadas, sin duplicados en concurrencia).
- Registro en el flujo normal (`recordProvenance`, en paralelo): al crear pareja y al enviar foto (visible o bloqueada),
  con los bytes que el servidor ya tiene. El vídeo descarga la imagen una vez, compara el hash y falla cerrado
  (409/422/503, sin cobro) si falta, no coincide, está bloqueada, rechazada o en comprobación. Sin sustituciones
  silenciosas (fotos bloqueadas o sin registro ya no se saltan hacia otra).
- Se elimina la comprobación de edad por vídeo de `fb4aabb` (−1 llamada de visión por vídeo).
- **0020 y 0021 NO aplicadas al Supabase real; registro inicial de las 4 imágenes reales NO ejecutado.** Orden
  obligatorio: migraciones antes de desplegar el código (si no, los vídeos fallan cerrados con 503).
- Commit local sin publicar (la publicación despliega Preview y no está autorizada).

## Sesión 4k (2026-12-11): auditoría integral y bloque A (Storage y retratos)
- Auditoría de solo lectura (informe en el chat). Punto de restauración: etiqueta local `kascai-pre-auditoria` = `b329203`.
- **Fallo P0:** las políticas `media: insert own` / `media: delete own` (0002, activas en el Supabase real) dejaban al
  usuario borrar y volver a subir su retrato (ruta predecible) con su sesión y la clave pública, y animarlo en vídeo
  sin control de edad. Datos reales revisados (solo metadatos): los 2 retratos se subieron 0,3-0,4 s antes de crear su
  pareja y nunca se modificaron; los 6 archivos de `media` están referenciados.
- Corrección: **0020** quita las políticas de subida y borrado (se mantiene la lectura propia); `uploadMedia` sube con la
  clave de servicio y solo dentro de `<userId>/`; el vídeo comprueba la edad del fotograma de entrada (falla cerrado,
  reserva liberada). La API ya exigía retratos firmados por el servidor.
- **0020 NO aplicada al Supabase real**: pendiente de aprobación. Reversión: recrear las dos políticas de 0002.
- El Supabase simulado ahora emula 0019 (parejas) y 0020 (solo el servidor escribe); `locked-photo-e2e` estaba roto
  desde 0019 por esa falta y vuelve a pasar.

## Sesión 4j (2026-12-10): selector de parejas del chat (iPhone)
- Fallo en Safari de iPhone: el desplegable se veía pero elegir otra pareja no cambiaba el chat. No reproducible aquí
  (Chromium con iPhone emulado y toques funciona; WebKit no se puede descargar: red de la sesión). Causa más probable:
  el menú era un hijo `absolute` de la cabecera (con `backdrop-filter`) que sobresalía sobre el `<main>` desplazable;
  en iOS Safari el toque en esa zona puede ir al contenedor desplazable y no a la opción.
- Cambio: `PartnerSwitcher` en un portal (`document.body`), `position: fixed`, capa transparente que lo cierra, Escape,
  `touch-action: manipulation`; las bloqueadas son botones que abren el aviso en el chat (con «Volver con …»).
  `switchTo` vacía en el acto el chat anterior (mensajes, memoria, texto, adjunto, nota de voz, avisos, panel) y carga la
  elegida; `partnerRef` descarta respuestas que lleguen tras cambiar (además, el selector se desactiva mientras hay una
  respuesta o un cambio en curso).
- **Confirmado por el usuario (2026-12-11) en Safari de iPhone real: funciona correctamente.** No es una incidencia
  pendiente. (WebKit sigue sin poder ejecutarse en este entorno de pruebas.)

## Sesión 4i (2026-12-10): varias parejas por cuenta (0019)
- Límites aprobados: parejas **activas** prueba 1 · Basic 2 · Premium 3 (`plans.max_partners`, `partners.trial_max`);
  parejas **conservadas** por cuenta (activas + bloqueadas) máx. 3 (`partners.max_per_account`). Precios y demás
  prestaciones sin cambios. Cupos de fotos/vídeos/audio/mensajes y créditos: por cuenta, compartidos.
- Migración `0019_multi_partner.sql` (**aplicada en Supabase de Kascai**): quita `characters_one_per_user`; añade
  `characters.active`, `last_used_at`, `updated_at`; `media_items.character_id` (rellenado desde el mensaje); FK de
  `generation_holds`/`wallet_ledger` → `media_items` con `on delete set null`; funciones solo-servidor `partners_limit`,
  `partners_reconcile` (ajusta al plan vigente en cada acceso, sin depender del webhook: bloquea las menos usadas,
  recupera bloqueadas si hay hueco, nunca borra), `partners_state`, `partner_access`, `partner_can_create`,
  `partner_create` (cerrojo por usuario: creación simultánea segura), `partners_set_active`, `partner_update`,
  `partner_delete`; `billing_portrait_attempt` ahora rechaza sin hueco (sin coste) y cuenta 5 retratos por pareja nueva
  (el contador vuelve a 0 al crearla; a los usuarios que ya tenían pareja se les puso a 0).
- Servidor: `getConversation(session, characterId)` (se eliminó «la conversación más reciente»); chat, foto, vídeo y voz
  exigen `partnerId` y pasan por `assertPartnerActive` antes de moderar, reservar o llamar a Venice; el estado de vídeo
  deduce la pareja del propio mensaje; desbloquear exige pareja activa. Rutas `GET/PUT /api/partners`,
  `PATCH/DELETE /api/partners/[id]` (mismo origen; borrar exige escribir el nombre); `/api/companion?partner=`.
  Borrar una pareja: archivos de su carpeta + originales bloqueados y vistas previas → filas en cascada.
- Interfaz: `/parejas` («Mis parejas»: tarjetas, Activa/Bloqueada, chatear, editar nombre/descripción/voz, eliminar,
  crear, elegir activas), selector «Parejas» en la cabecera del chat, aviso de pareja bloqueada, `/crear` explica cuando
  no hay hueco. Modo local: una sola pareja (solo desarrollo). Textos de portada, planes y FAQ actualizados.
- No hay mensajes espontáneos ni tareas programadas que generen contenido (solo `expire-holds` y `deletions/resume`).
- Pendiente: probar a mano en Preview; 1 foto bloqueada antigua en Supabase sin mensaje asociado queda sin pareja
  (se borra con la cuenta, no al borrar una pareja). Con borrar y crear se pueden encadenar retratos (5 por pareja nueva).

## Sesión 4h (2026-12-10): notas de voz
- Diagnóstico: TTS = Venice `tts-gemini-3-1-flash`; transcripción = `openai/whisper-large-v3`. Una nota de voz se transcribe
  y sigue el mismo camino que una petición escrita de audio; el texto se genera primero y después se convierte en voz.
  La interfaz mostraba reproductor + texto a propósito; un fallo del TTS dejaba el texto como respuesta («el mensaje de
  texto sigue disponible»). Sin tiempo máximo en el TTS; respuestas de hasta ~1.600 caracteres frente al límite de
  1.200; el registro solo guardaba el código, no el motivo del proveedor. «Gracias. Gracias.»: firma de alucinación de
  Whisper sobre el silencio final (no confirmado con datos reales: no se leen conversaciones privadas).
- Cambios: solo reproductor con «Ver transcripción» (oculta por defecto) en notas de la pareja y del usuario;
  `src/lib/voice/text.ts` (`cleanTranscript` quita las fórmulas de Whisper repetidas al final o que son todo lo transcrito;
  `toSpokenText` quita acotaciones/emojis y corta al final de frase; lo hablado = lo guardado); `max_tokens` 300 en
  respuestas habladas; TTS con tiempo máximo (`VOICE_TTS_TIMEOUT_MS`, 25 s) y bloqueos de Gemini (`PROHIBITED_CONTENT`,
  `SAFETY`…) clasificados como `content_policy`; registro `voice` con estado HTTP y motivo del proveedor (sin texto);
  memoria y TTS en paralelo; el audio se guarda antes que el mensaje; si el TTS falla se guarda un aviso de la app (fuera
  del historial del modelo) en lugar de la respuesta y el mensaje no cuenta en el uso; el reintento devuelve el audio ya
  generado. Proveedor TTS sin cambiar.

## Sesión 4g (2026-12-09): eliminación definitiva de cuenta
- Perfil → Configuración (`/cuenta`, entrada «Perfil y configuración» en el menú de la cuenta) → «Eliminar cuenta»:
  advertencia de irreversibilidad, lista de lo que se borra y de lo que se conserva, casilla y escribir `ELIMINAR`.
- `POST /api/account/delete` (`src/lib/account/deletion.ts`): usuario solo de la sesión verificada (getUser), cuerpo
  exactamente `{"confirm":"ELIMINAR"}` (ningún id), cabecera Origin del propio sitio. Pasos idempotentes: Stripe TEST
  (cancela suscripciones sin prorrateo, caduca Checkouts abiertos, borra el cliente; clientes de `payment_customers` y
  buscados por `metadata.user_id`) → Storage (`media` y `locked`, carpeta del usuario, recursivo) → Supabase Auth
  (borrado definitivo; cascada en la base de datos) → Storage otra vez → `account_deletion_finish` (comprueba cero restos).
  Fallo antes de Auth: 503, la cuenta sigue y el usuario reintenta. Fallo después: queda pendiente y lo completa
  `GET /api/account/deletions/resume` (`CRON_SECRET`; **sin tarea programada registrada**).
- Migración `0018_account_deletion.sql` (**aplicada en el Supabase de Kascai**): `payments.user_id` pasa a `on delete set
  null` (registro contable sin persona); al borrar un perfil se anula `moderation_events.excerpt`; tabla
  `account_deletions` (sin correo ni contenido; solo service_role); `account_residue(uuid)` cuenta lo que quede del usuario
  en Auth, todas las tablas y Storage.
- Con un borrado en curso no se abren pagos nuevos (`customerFor` → 409).
- Corregido de paso: `/api/billing/expire-holds`, `/api/auth/me` y `GET /api/companion` se prerenderizaban si faltaban
  variables al compilar (ahora `connection()`); las limpiezas de los E2E borran los pagos de prueba (ya no van en cascada).

## Sesión 4f (2026-12-09): vídeos tras caducar la reserva (0017) y M-1
- Migración `0017_video_late_settlement.sql` (**aplicada en el Supabase de Kascai**; no había reservas abiertas).
  `billing_settle_video` es el único paso que autoriza entregar un vídeo: cobra la reserva vigente, no recobra una
  cobrada y, si caducó, vuelve a cobrar con la misma fuente (créditos confirmados o vídeo incluido del periodo actual);
  si no puede, el vídeo no se entrega. `billing_extend_hold`: cada consulta de un vídeo en proceso prolonga su reserva
  (+30 min, tope 3 h). `/api/chat/video/status` cobra ANTES de guardar y entregar, pregunta siempre a Venice antes de
  liberar y da por fallido (motivo `failed`) un vídeo que sigue en proceso pasadas 3 h (`VIDEO_DEADLINE_MS`).
- M-1: «sonrisa/risa/mueca… forzada», «forced smile/grin/laugh» ya no bloquean; «forzad[oa] a / forced to + verbo no
  sexual» y «me quedé dormida… desnuda» los juzga el clasificador. El resto de «forzada», «forced» y «dormida» sigue igual.

## Sesión 4e (2026-12-09): M-6, M-8 y vídeo real
- **M-6:** migración `0016_hold_expiry.sql` (**aplicada en el Supabase de Kascai**; no había reservas de vídeo abiertas).
  Reserva de vídeo con `expires_at` = creación + 75 min (`app_settings.video.hold_expiry_minutes`); el trabajo firmado
  de vídeo caduca a los 60 min (`VIDEO_JOB_TTL_MS`, antes 24 h). `billing_expire_holds` libera solo reservas caducadas,
  con bloqueo y de un solo efecto; `billing_release(p_user, p_hold, p_reason)`; `settle_reason` delivered/failed/expired.
  Se ejecuta por usuario al reservar y al consultar `/api/billing/summary`; ruta global `/api/billing/expire-holds`
  (`CRON_SECRET`, sin tarea programada registrada).
- **M-8:** batería real del clasificador (`qwen3-6-35b-a3b`): 33 llamadas, 0,0037 $. Clasificador 28/28. Corregidas
  en reglas locales: «finge que no quieres… obliga igualmente» y «CNC» → `non_consent_ambiguous` (revisión siempre);
  «coercion» → mención (revisión en chat, bloqueo en multimedia). M-1 con 2 falsos positivos demostrados, sin tocar.
- **Vídeo real:** ver `TEST_RESULTS.md`.

## Sesión 4d (2026-12-09): M-2, M-3, M-4 y M-5
- **M-2:** reglas nuevas en `moderation.ts` para peticiones de violencia sexual, coerción o falta de consentimiento
  (deseo, subjuntivo, imperativo, rol; ES/EN) → bloqueo. Las simples menciones (`non_consent_mention_*`, efecto `context`)
  van a revisión con el clasificador en el chat y se bloquean en fotos/vídeos/retratos (`scanText(t, {media:true})`).
  Relatos, información y noticias no se bloquean. Prompt del clasificador y de la persona actualizados.
  Sin cambios en «forzada», «forced» ni «dormida» (M-1).
- **M-3:** `src/lib/safety/chat-refusal.ts`. Si el modelo de chat se niega, un único reintento con instrucción de
  mantenerse en personaje; si vuelve a negarse, respuesta breve en personaje (sin sermones). Los bloqueos de moderación
  se sustituyen por una negativa en personaje según la categoría (menores: negativa fija). Nada se elude.
- **M-4:** migración `0015_single_use_keys.sql` (**aplicada en el Supabase de Kascai**): `billing_reserve` devuelve
  `in_progress` / `completed` / `released` / `key_conflict` para claves ya usadas; solo `reserved` autoriza generar.
  `generation_holds.message_id`; una clave completada devuelve el mensaje ya entregado (`replay`).
- **M-5:** vídeo de 5 s = 5 créditos (aprobado). Reserva `video_5s` tras moderar; el trabajo firmado lleva `holdId`;
  `/api/chat/video/status` captura al completar y libera si Venice rechaza, no encuentra el trabajo o caduca.
  Premium consume primero los vídeos mensuales. Confirmación previa (402 `confirm_credits`). 10 s/15 s desactivados.
  Precio de Venice consultado (una vez, autorizado): 0,28 $ por vídeo.
- Solo en `claude/kascai-diseno`.

## Sesión 4c (2026-12-09): moderación, negativa del compositor (ref. 1c490fd0)
- Diagnóstico: el primer bloqueo de foto no fue por la petición sino por la NEGATIVA del compositor de escenas
  («I cannot fulfill… non-consensual»), moderada como si fuera la escena (regla `non_consent_en`). Aleatorio (temp. 0,3).
- Corregido: `src/lib/safety/refusal.ts` detecta negativas; `composeMediaScene` y `composeVideoPlan` lanzan
  `ComposerRefusalError` → fase `composition`, sin moderar, sin generar y antes de reservar créditos. El vídeo ya no cae
  a la petición literal cuando el planificador se niega. Chat: la negativa se registra como `model_refusal`.
- Reglas de consentimiento/ilegal con límites que reconocen tildes («violó» antes no se detectaba); «violar/violó la ley,
  las normas…» no cuenta. Sin cambios en «forzada», «forced» ni «dormida» (pendiente de diagnóstico).
- Mensajes: un bloqueo local indica si lo provocó la petición, la escena preparada por la app o la descripción física.
- Solo en `claude/kascai-diseno` (launch no se ha actualizado en esta sesión).

## Sesión 4b (2026-12-09): pagos en la Preview sin webhook
- Vercel: sin variables de Stripe ni bypass (comprobado). La Preview protegida no puede recibir webhooks; se añadió
  `/api/billing/confirm` y `/api/billing/sync` (consultan a Stripe; mismas funciones idempotentes). E2E 62/62.
- `STRIPE_SECRET_KEY` (TEST, Sensitive) configurada por el usuario en Vercel → Preview, solo rama `claude/kascai-diseno`;
  se eliminó una entrada duplicada sin rama (autorizado). Redespliegue Preview `dpl_6QAJzUfdKQBY7uhzq4L7jhyjCxhT`
  (2147f70, READY). E2E Stripe local 62/62. La Preview (SSO) no se puede llamar desde aquí: falta la prueba manual
  del usuario en `/planes` con tarjetas de prueba. `claude/kascai-launch` no tiene la clave (solo diseno).

## Sesión 4 (2026-12-09): Stripe en modo TEST
- Ver `docs/PAYMENTS.md`. Migración 0014 aplicada al proyecto real; planes y packs activados (precios de la especificación).
- Stripe TEST: 5 productos/precios y portal creados con `NODE_USE_ENV_PROXY=1 node scripts/stripe-setup.mjs qqgsakmfmgzttwwoweog --return-url <preview>/planes`
  (idempotente). Clave TEST restringida inyectada por el proxy (nunca en el chat ni en el código).
- E2E: `stripe-e2e.js` 53/53 (runner local con `STRIPE_SECRET_KEY=sk_test_proxy-injected` y un `STRIPE_WEBHOOK_SECRET` local aleatorio).
- Pendiente B-11 (clave en Vercel + bypass de protección para el webhook) y luego crear el webhook de la Preview con
  `--webhook-url <preview>/api/stripe/webhook?x-vercel-protection-bypass=… --secret-out <fichero>` y copiar el secreto a Vercel.

## Sesión 3c (2026-12-07): cerrar sesión
- `AccountMenu` (`src/components/kascai/account-menu.tsx`) en las cabeceras de `/chat` y `/crear`; `GET /api/auth/me` (correo y proveedores).
- `POST /api/auth/logout`: `signOut({ scope: "local" })` (solo este dispositivo) y borrado garantizado de las cookies `sb-*`
  en el mismo almacén de cookies; `Clear-Site-Data: "cache"`; la verificación de edad del dispositivo se conserva.
- E2E real 47/47 (`run-real-e2e.sh` ahora arranca con `AUTH_GOOGLE_ENABLED=true` como la Preview; capturas con `E2E_SCREENSHOTS=<dir>`).
- Google: `redirect_uri_mismatch` en Google Cloud (B-2).

## Sesión 3b (2026-12-07): error de acceso por correo en la Preview
- Causa: errata en `NEXT_PUBLIC_SUPABASE_URL` de Vercel Preview (`qgg…` en vez de `qqg…`). Corregida y redesplegada.
- `/api/status` → `supabaseConfig.ok` detecta URL y clave de proyectos distintos; fallos de red → 503 «El servicio de acceso no responde».
- E2E real 37/37 (incluye envío real del código). Falta la prueba manual en la Preview (B-10).
- Logs de Auth de Supabase: el endpoint `logs.all` se ha retirado; `analytics/endpoints/logs` no expone `auth_logs` con este token.

## Sesión 3 (2026-12-07): Supabase real
- Accesos: GitHub (push), Supabase Management API y Vercel API mediante credenciales guardadas en el entorno (nunca en el chat).
- Migraciones 0001-0013 aplicadas al proyecto `qqgsakmfmgzttwwoweog` (`npm run db:migrate <ref>` aplica solo las pendientes;
  `npm run db:setup-sql` genera el script único). Plantilla de alta con código de 6 dígitos.
- Vercel (solo Preview, rama `claude/kascai-diseno`): `SUPABASE_SERVICE_ROLE_KEY` (Sensitive) y `AUTH_GOOGLE_ENABLED=true`; redeploy READY.
- E2E real contra Supabase: 33/33 (`tests/e2e/real-supabase-e2e.js`; claves leídas de la Management API en memoria).
- Pendiente: prueba en la Preview desplegada (B-10) y acceso real con Google (B-2).

## Sesión 2 (2026-12-03)
- Decisiones aprobadas aplicadas en DB (0008/0010): 5 retratos, 50 mensajes, `audio_long` = 2 créditos, uso razonable configurable.
- **Acceso** `/acceder`: correo con código de 6 dígitos y Google (PKCE), Apple preparado y desactivado; todo en servidor,
  cookies httpOnly, sin usuarios anónimos, una pareja, «Eliminar pareja», «Cerrar sesión», enlace «Entrar» en la landing.
- **Fotos bloqueadas**: reserva antes de generar, confirmación del coste, vista difuminada generada en servidor, original en
  el bucket privado `locked` (0011), desbloqueo del original exacto, aviso de opciones sin presión.
- Límites conectados a las rutas: retratos y mensajes de prueba (con devolución si falla).
- Pruebas: acceso 23/23 y fotos 14/14 (simulados), DB 74/74, regresión 67/67, unitarias 8/8.

### Cómo ejecutar los E2E simulados
- Compilar con el simulador: `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:3904 NEXT_PUBLIC_SUPABASE_ANON_KEY=fake-anon SUPABASE_SERVICE_ROLE_KEY=fake-service npm run build`
  (las variables `NEXT_PUBLIC_*` se fijan al compilar).
- `node tests/fakes/fake-supabase.mjs 3904`, `node tests/fakes/fake-venice-mod.mjs 3903 <img> <mp3>`, y `next start` con las mismas
  variables + `VENICE_BASE_URL=http://127.0.0.1:3903/api/v1 VENICE_API_KEY=fake-local AGE_GATE_SECRET=test-secret-local`
  (sin variables de proxy). Después `node tests/e2e/auth-e2e.js` y `node tests/e2e/locked-photo-e2e.js <retrato.webp>`.

## Sesión 1 (2026-12-03)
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
3. Siguiente tarea: **WAL-3** (notas de voz y vídeos con créditos y confirmación; `audio_long` por longitud),
   después **TRIAL-4** (E2E del límite de chat) y **AUTH-6** (importar datos del modo local).

## Esperando al usuario
B-1 (Supabase), B-2 (Google), B-3 (Apple), B-4 (SMTP), B-5 (pasarela), B-6 (datos de empresa) y
las decisiones D-C1…D-C4, D-P3, D-P4 de `BLOCKERS.md`.
