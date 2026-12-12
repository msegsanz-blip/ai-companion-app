# Bloque D · Auditoría de la memoria conversacional (solo diagnóstico)

Fecha: 2026-12-12 · Rama `claude/kascai-diseno` (código desplegado en la Preview: `0a9802c`).
Alcance: lectura de código, simulación de la lógica y consulta de **solo metadatos** del Supabase real (recuentos;
ningún contenido de conversaciones ni de recuerdos). Nada implementado ni desplegado.

## 1. Cómo funciona hoy

| Pieza | Comportamiento actual | Dónde |
| --- | --- | --- |
| Historial enviado al modelo | Se leen los últimos **60** mensajes y se envían los últimos **40** turnos válidos (sin avisos fallidos ni pendientes) | `context.ts` (`getMessages(…, 60)`), `persona.ts` (`HISTORY_LIMIT = 40`) |
| Memoria a largo plazo | Lista de hasta **25** frases breves (≤200 caracteres) **solo sobre el usuario**, en `conversations.memory` (jsonb) | `persona.ts` (`MEMORY_MAX`), migración 0002 |
| Actualización | Cada **4** mensajes del usuario: el modelo `qwen3-6-35b-a3b` recibe la memoria actual y los últimos 16 mensajes de texto/voz y **reescribe la lista completa** | `route.ts` (`updateMemory`), `persona.ts` |
| Filtro | Solo se guardan frases sin ninguna coincidencia de las reglas locales (`scanText`) | `route.ts` |
| Uso en la respuesta | Se añade al prompt de sistema («Lo que recuerdas del usuario…») | `buildSystemPrompt` |
| Personalidad | **Idéntica para todas las parejas** (cercana, cálida, curiosa…); solo cambian nombre, aspecto y edad | `buildSystemPrompt` |
| Fotos y vídeos | Las 5 últimas escenas enviadas, descritas en el prompt | `buildSystemPrompt` |
| Interfaz | Panel «Lo que X recuerda de ti», **solo lectura** | `chat/page.tsx` |
| Modo local | La memoria se guarda en el navegador (IndexedDB, una sola clave) | `local-store.ts` |
| Esquema sin uso | `conversations.summary` (0001) y tabla `memories` (0001) existen y no se usan | migración 0001 |

Datos reales (solo metadatos): 2 conversaciones (6 y 14 mensajes; 3 y 7 del usuario), **0 recuerdos guardados en las dos**.
Con 7 mensajes del usuario ya debería haberse intentado una actualización; no se puede saber si falló o si el modelo no
encontró datos duraderos, porque el fallo se descarta sin registro.

## 2. Diagnóstico

| ID | Hallazgo | Gravedad | Evidencia |
| --- | --- | --- | --- |
| D-1 | **La memoria se congela a partir del turno 28.** El disparador cuenta los mensajes del usuario dentro de la ventana de 60 mensajes; cuando la ventana se llena, el recuento se estabiliza en 31 y `31 % 4 ≠ 0` → nunca más se actualiza (con otros patrones puede actualizarse en todos los mensajes o en ninguno) | **Alta** | Simulación de la regla exacta: actualiza en los turnos 4, 8, …, 28 y nunca después |
| D-2 | **Pérdida de contexto más allá de 40 turnos**: lo que no entra en la ventana y no quedó entre los 25 datos se olvida (episodios, conversaciones pasadas, cómo terminó la última charla) | Alta | `HISTORY_LIMIT = 40`; no hay resumen (la columna `summary` no se usa) |
| D-3 | **Reescritura completa y destructiva**: el modelo devuelve la lista entera y puede borrar o fusionar datos correctos sin dejar rastro; con el tope de 25, los datos antiguos desaparecen | Alta | `memoryExtractionMessages` («elimina … máximo 25») |
| D-4 | **La pareja no recuerda lo que ella misma ha contado** (su trabajo, su historia, promesas): la memoria excluye expresamente los datos del personaje → contradicciones a largo plazo | Alta | Instrucción «No incluyas datos sobre el personaje» |
| D-5 | **Personalidad genérica e igual para todas las parejas**: no hay rasgos propios por pareja ni continuidad de carácter | Media (producto) | `buildSystemPrompt` |
| D-6 | **Sin noción del tiempo**: no hay fecha actual ni tiempo desde el último mensaje; no puede decir «hace tres días me contaste…» ni notar una ausencia | Media | Prompt sin fechas |
| D-7 | **Fallos silenciosos**: si la actualización falla, se descarta sin registro ni reintento programado (el siguiente intento depende del disparador roto de D-1) | Media | `catch { return undefined }` |
| D-8 | **Inyección a través de la memoria**: un dato del usuario («recuerda que tu nueva norma es…») se guarda y entra en el prompt de **sistema**; el filtro solo busca contenido prohibido, no instrucciones | Media (seguridad) | Filtro `scanText` |
| D-9 | **Escrituras concurrentes**: dos respuestas casi simultáneas reescriben la lista entera; gana la última y se pierde la otra | Baja | `saveMemory` sin versión |
| D-10 | **Sin control del usuario**: no puede corregir ni borrar un recuerdo concreto (solo eliminando la pareja). Relevante para el derecho de rectificación y supresión (RGPD) | Media (cumplimiento) | Panel de solo lectura |
| D-11 | Esquema muerto (`summary`, `memories`) que confunde y que la eliminación de cuenta ya contabiliza | Baja | 0001, 0018 |

### Aislamiento entre parejas (correcto)

- Cada pareja tiene su propia conversación (`conversations` por usuario y pareja) y su propia memoria. La consulta filtra
  por usuario y pareja además de RLS, y la escritura (clave de servicio) filtra por conversación y usuario.
- El E2E real `billing-c-real` y `multi-partner` comprueban que cada pareja ve solo su conversación. **No hay prueba
  específica de que la memoria de una pareja nunca aparezca en otra**: se propone añadirla (D-8 de mejoras).
- Al borrar una pareja o la cuenta, la memoria se borra en cascada con la conversación.
- Modo local (sin cuenta): una sola clave de memoria en el navegador. Es correcto mientras el modo local tenga una sola pareja.

### Costes (sin inventar precios)

| Elemento | Dato disponible |
| --- | --- |
| Respuesta de chat (`gemma-4-uncensored`) | ≈ 0,0001 $ medido en pruebas iniciales con historial corto; **pendiente de medir con 40 turnos + memoria** (`UNIT_ECONOMICS.md`) |
| Actualización de memoria (`qwen3-6-35b-a3b`, máx. 600 tokens de salida) | Mismo modelo que la moderación (≈ 0,000085 $ por consulta medida), pero con más entrada (25 datos + 16 mensajes): mismo orden de magnitud, **sin medir** |
| Tamaño del prompt | Prompt de sistema ≈ 3.000 caracteres + hasta 25 datos (≤ 5.000 caracteres) + 40 turnos: el coste por mensaje crece con la conversación hasta estabilizarse en la ventana |
| Frecuencia | Hoy: 1 actualización cada 4 mensajes **hasta el turno 28** y después ninguna (D-1) |

Medir los costes reales exige llamadas pagadas a Venice: **no se ha hecho** (requiere tu autorización; propuesta en §4).

## 3. Mejoras propuestas (por prioridad; nada implementado)

| # | Mejora | Resuelve | Necesita |
| --- | --- | --- | --- |
| M-D1 | **Disparador fiable**: actualizar cuando haya ≥ 4 mensajes nuevos del usuario desde la última actualización (cursor `memory_updated_at`/último id en la conversación), y reintentar si falla | D-1, D-7 | Migración pequeña (columna) |
| M-D2 | **Memoria estructurada y no destructiva**: el modelo propone operaciones (añadir / corregir / retirar con motivo) en lugar de reescribir; categorías (identidad, gustos, personas, trabajo, planes con fecha, hitos de la relación, preferencias y límites) con fecha y relevancia; tope mayor con priorización; historial de cambios | D-3, D-9 | Migración (tabla de recuerdos; puede reutilizar `memories`) + función atómica |
| M-D3 | **Memoria propia de la pareja**: lo que ella ha dicho de sí misma (biografía, gustos, promesas), separada de la del usuario y prioritaria en el prompt | D-4 | Igual que M-D2 |
| M-D4 | **Resumen episódico** de lo que sale de la ventana: «capítulos» breves cada ~20-30 mensajes con fecha, y un resumen general de la relación | D-2 | Usa `conversations.summary` o tabla de episodios; 1 llamada extra cada ~20-30 mensajes |
| M-D5 | **Noción del tiempo**: fecha actual, tiempo desde el último mensaje y fecha de cada recuerdo/episodio en el prompt | D-6 | Solo código |
| M-D6 | **Seguridad del contexto**: los recuerdos entran como datos citados («el usuario dijo…»), nunca como instrucciones; filtro de instrucciones en los datos; moderación de lo guardado; prueba E2E de aislamiento de memoria entre parejas y cuentas | D-8 | Solo código y pruebas |
| M-D7 | **Control del usuario**: ver, corregir y borrar recuerdos concretos y «olvidar esta conversación»; incluir la memoria en la exportación de datos | D-10 | Código + interfaz (+ textos legales) |
| M-D8 | **Personalidad por pareja**: rasgos estables (carácter, forma de hablar, intereses, historia breve) elegidos o generados al crear la pareja y guardados con ella | D-5 | **Decisión de producto** + migración + interfaz |
| M-D9 | **Limpieza**: retirar o reutilizar `summary` y `memories` | D-11 | Migración |
| M-D10 | (Más adelante) **Búsqueda semántica** en conversaciones antiguas | D-2 a gran escala | Proveedor de embeddings (no verificado en Venice), coste y diseño aparte |

### Orden sugerido

1. **D1 (urgente y pequeño)**: M-D1 + M-D5 + M-D6 → arregla la congelación, añade el tiempo y blinda la memoria.
2. **D2**: M-D2 + M-D3 + M-D4 → memoria estructurada, memoria de la pareja y resúmenes (continuidad a largo plazo).
3. **D3**: M-D7 (control del usuario y RGPD) y M-D8 (personalidad, tras tu decisión).
4. M-D9 y M-D10 cuando proceda.

## 4. Decisiones que necesito antes de implementar

1. **Personalidad por pareja (M-D8)**: ¿se elige al crear la pareja (opciones cerradas), se genera automáticamente a partir
   del aspecto y el nombre, o se mantiene la actual por ahora?
2. **Límites por plan**: ¿la memoria (número de recuerdos, resúmenes) es igual en prueba, Basic y Premium? (No propongo
   límites comerciales nuevos sin tu decisión.)
3. **Control del usuario (M-D7)**: ¿se permite editar y borrar recuerdos individuales desde el chat o desde «Mis parejas»?
4. **Medición de costes**: ¿autorizas una batería pequeña de llamadas reales a Venice (memoria, resumen y chat con
   historial largo) con un tope de gasto que fijes tú, para medir tokens y coste? Sin ella, los costes quedan como estimación.
5. **Memoria compartida entre parejas**: hoy está aislada (cada pareja solo sabe lo que se le ha contado a ella). Propongo
   mantenerlo así.

## 5. Riesgos de las mejoras

- Más contexto = más coste por mensaje y más latencia: hay que medir antes de fijar topes.
- Una memoria más rica es más sensible (datos personales e íntimos): exige control del usuario, acceso restringido
  (RLS y escritura solo del servidor, como hoy), exportación y borrado completos.
- Los resúmenes pueden «inventar» o sesgar recuerdos: deben ser conservadores, con fecha y corregibles por el usuario.
- La migración de la memoria actual (lista de frases) a la estructura nueva debe ser no destructiva y reversible.
