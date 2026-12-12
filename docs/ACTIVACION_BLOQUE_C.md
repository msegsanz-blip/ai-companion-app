# Bloque C: control de costes, créditos y consumos

Estado: **implementado y probado solo en entorno aislado** (PostgreSQL local, Supabase/Venice/Stripe simulados).
Sin cambios en el Supabase real ni en la Preview. **Cero llamadas reales a Venice.** Pendiente de aprobación para activar.

Precios, planes y modelos **sin cambios**. Única regla nueva, decidida por el usuario el 2026-12-12: la autorización
única (y revocable) para usar créditos en las notas de voz.

## 1. Matriz de costes y consumos (después del bloque C)

Los costes vienen de `docs/UNIT_ECONOMICS.md`, medidos o tomados de Venice; no se ha inventado ninguna tarifa.

| Operación | Modelo Venice | Coste | Cuota / créditos | Comprobación previa | Reserva | Confirmación | Si falla |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mensaje de chat | `gemma-4-uncensored` (+ `qwen3-6-35b-a3b` si hace falta clasificar) | ≈0,0001-0,0002 $ | Prueba: 50 mensajes por cuenta. Plan: uso razonable diario | `billing_chat_message`, **antes** de cualquier llamada de pago (C) | Contador | Al responder | Se devuelve (`billing_chat_refund`), también si se bloquea, no se entiende o caduca el tiempo |
| Nota de voz del usuario | `openai/whisper-large-v3` | 0,0001 $/s (máx. 1 min) | **Cuenta como un mensaje** (decisión 2026-12-12) | Cuota de mensajes **antes** de transcribir (C) | Contador | Al responder | Se devuelve |
| Nota de voz de la pareja | `tts-gemini-3-1-flash` | 187,50 $/M caracteres (≈0,03-0,05 $; máx. 1.200 caracteres ≈0,23 $) | Premium 30/mes → créditos **solo si están autorizados** (1; 2 si ≥600 caracteres) | `billing_reserve_voice` **antes** del TTS (C) | Sí (caduca a los 5 min) | Al guardar audio y mensaje | Se libera; aviso de la app; el mensaje no cuenta |
| Retrato | `seedream-v5-5` + visión de edad | ≈0,026 $ | 5 por pareja nueva | `billing_portrait_attempt` **antes** del clasificador (C) | Contador | Al generarlo | Se devuelve |
| Foto del chat | `seedream-v5-5-edit` + composición + clasificador + visión | ≈0,027 $ | Prueba (1 visible + 3 difuminadas) → plan → créditos con confirmación | `billing_reserve` **antes** de la composición (C) | Sí (caduca a los 10 min, C) | Al guardar el mensaje; si el cobro falla, nunca se regala (C) | Se libera |
| Desbloqueo de foto | — (la imagen ya existe) | 0 | Plan → créditos con confirmación | `billing_unlock` atómico | No hace falta | Inmediata | Idempotente (`already_unlocked`) |
| Vídeo 5 s | `wan-2.6-flash-image-to-video` + plan + clasificador | ≈0,28 $ | Plan → créditos con confirmación | `billing_reserve` tras composición y moderación (**sin cambios**) | Sí (75 min, 0016) | `billing_settle_video` al entregar (0017) | Se libera |
| Compra de créditos / Basic / Premium / renovación / cancelación | — (Stripe TEST) | — | Cartera separada de las cuotas mensuales (`wallets` frente a `usage_counters` por periodo) | Webhook firmado e idempotente (0014) | — | — | Sin cambios (65/65 en Stripe TEST real, bloque B) |

## 2. Hallazgos

| Id | Gravedad | Hallazgo | Corrección |
| --- | --- | --- | --- |
| C-1 (IA-1) | **Alta** | Las notas de voz de la pareja se generaban sin consumir cuota ni créditos: uso ilimitado y gratuito para cualquier cuenta. | Reserva antes del TTS, cobro al entregar y liberación si falla. Prioridad: cuota de Premium y, después, créditos autorizados una vez. Sin derecho: respuesta escrita y aviso de Kascai con «Activar notas de voz con créditos». |
| C-2 (S-7) | **Alta** | Foto: si el cobro fallaba después de guardarla, se liberaba la reserva y la foto quedaba entregada gratis. | `billing_bind_message` anota el mensaje antes de guardarlo. `captureDelivered` reintenta y nunca libera. La caducidad cobra si el mensaje existe. |
| C-3 | **Media** | Las reservas de foto (y las nuevas de audio) no caducaban: si la función se cortaba, los créditos quedaban retenidos para siempre. | Caducidad de 10 min para fotos y 5 min para audio, con la misma lógica de un solo efecto que 0016. |
| C-4 (S-5) | Media | Llamadas de pago antes de comprobar el derecho: Whisper y el clasificador antes de la cuota del chat, la composición y el clasificador antes de reservar la foto, y el clasificador antes del límite de retratos. | Se comprueba primero y se devuelve si el mensaje no sigue adelante. |
| C-5 (IA-3) | Media | Sin tiempo máximo en chat, clasificador, imagen y Whisper: si Venice no responde, Vercel corta la función sin devolver el mensaje contado ni la reserva. | `AbortSignal.timeout`: texto 35 s, imagen 90 s, Whisper 30 s (el TTS ya tenía 25 s). El vídeo no cambia. |
| C-6 (S-6) | Media (coste) | Retratos sin límite real borrando y recreando parejas (≈0,026 $ cada uno). | **Sin cambios**: es una regla comercial pendiente de tu decisión. |
| C-7 | Baja | `usage.ts` decía limitar la voz y no limitaba nada. | Comentario corregido; los límites reales están en la base de datos. |
| C-8 | Baja | El vídeo compone y modera antes de reservar (≈0,0002 $ por intento sin saldo). | **Sin cambios** para preservar la lógica validada. Recomendación para otro bloque. |

Revisado sin defectos:
- Desbloqueo: atómico e idempotente.
- Cobro tardío del vídeo (0017).
- Cartera frente a cuotas: separadas por periodo de facturación.
- La cancelación mantiene el plan hasta el final del periodo, y el impago (`past_due`) también.
- Cambios de plan con prorrateo de Stripe: las cuotas usadas se conservan dentro del periodo.

## 3. Migración `0022_voice_billing.sql` (solo como archivo)

| Cambio | Detalle |
| --- | --- |
| Autorización de voz | `wallets.voice_auto_credits` (por defecto `false`) y su fecha. Solo la cambia el servidor (`billing_set_voice_auto`); el navegador solo puede leerla. |
| Reserva de voz | `billing_reserve_voice(p_user, p_chars, p_key, p_message)`: en una sola llamada libera las reservas caducadas, elige `audio` o `audio_long` según `audio.long_threshold_chars` y usa la autorización como confirmación. Reutiliza `billing_reserve` (0015) sin cambiarla. |
| Mensaje anotado | `generation_holds.pending_message_id` y `billing_bind_message`, que rechaza el vídeo y las reservas ajenas. |
| Caducidad | Fotos 10 min y audio 5 min (`app_settings`). Las reservas de foto abiertas reciben su caducidad. |
| Cierre de reservas caducadas | `billing_expire_holds`: una foto o audio caducado se cobra solo si su mensaje anotado existe, es de la pareja (`assistant`) y está en una conversación del mismo usuario; en cualquier otro caso se libera. El vídeo no cambia. |
| Permisos | Funciones nuevas solo para `service_role`. |
| Reversión | `supabase/rollback/0022_rollback.sql`, probada: esquema idéntico a 0021 y saldos intactos. |

## 4. Pruebas (todas aisladas)

| Prueba | Resultado |
| --- | --- |
| `tests/db/voice-billing.test.sql` (nueva) | 30/30 |
| `tests/db/voice-concurrency.test.sh` (nueva): 15 notas simultáneas con 4 créditos, 15 de un Premium con 2 notas de cuota, 10 cobros simultáneos, y caducidad y cobro a la vez | 4/4 |
| `tests/db/rollback-0022.test.sh` (nueva) | 3/3 |
| `tests/db/bloque-c-checks.test.sql` (verificación previa): evidencia de entrega, doble cobro, cuotas por cuenta y ciclo, autorización | 19/19 |
| `tests/db/migration-0022-data.test.sh` (verificación previa): esquema hasta 0021 con datos, aplicar 0022 y comparar | 5/5 |
| `npm run test:db` completo, con el 0016 adaptado: las fotos ahora caducan | 385 PASS, 0 fallos |
| `voice-billing-e2e.js` (nueva, SIMULADO): las 3 situaciones de saldo, autorización, 1 y 2 créditos, reintento, fallo del TTS, cobro fallido, cuota de Premium, revocación, cuota antes de Whisper, Venice colgado, fotos sin derecho, foto con cobro fallido y aviso en iPhone emulado | 30/30 |
| Regresión simulada: `http-security` / `video-provenance` / `storage-writes` / `locked-photo` / `csp-report` / `auth` | 23 / 26 / 14 / 16 / 8 / 23 |
| Regresión en modo local: `mod-e2e` / `video-ref-test` / `voice-e2e2` / `misconfig` ×2 | 101 / 12 / 10 / 14 / 14 |
| `npm test`, `tsc`, `eslint`, `build` | 305/305, OK |
| Supabase real, Stripe TEST real, Preview | **No ejecutado** (prohibido en esta fase). `voice-supabase-e2e.js` ya está adaptado a las nuevas reglas para la activación. |

## 5. Rendimiento

| Medición | Resultado |
| --- | --- |
| Base de datos local (500 operaciones) | `billing_reserve_voice` 0,37 ms; `billing_bind_message` 0,04 ms; `billing_capture` 0,11 ms; `billing_expire_holds` sin nada caducado 0,007 ms (usa el índice parcial `generation_holds_expiring`) |
| Aplicación con simuladores (medianas, 3 × N=15, antes → después) | Texto 13-18 → 15-20 ms; voz 14-19 → 19-25 ms; foto 17-23 → 23-26 ms |

**Llamadas añadidas en real**:
- Chat de texto: 0 en el camino normal (la cuota solo se adelanta).
- Nota de voz: +1 viaje a Supabase antes del TTS. El cobro va en paralelo con el guardado de la memoria.
- Foto: el anotado va en paralelo con la subida a Storage.

## 6. Ahorro estimado (con los costes de `UNIT_ECONOMICS.md`)

| Caso | Antes | Después |
| --- | --- | --- |
| Prueba gratuita o Basic que pide notas de voz | 0,03-0,05 $ por nota (máx. 0,23 $), sin límite | 0 $ si no autoriza créditos; si los autoriza, se pagan a 1-2 créditos (≈0,12-0,29 € netos) |
| Premium | Sin límite | 30 notas incluidas (≈1,4 $/mes previstos) y, después, créditos |
| Usuario sin derecho que insiste | Por intento: Whisper (≤0,006 $) + clasificador (≈0,0001 $), o composición + clasificador en fotos (≈0,0002 $) | 0 $ por intento |
| Foto entregada con cobro fallido | Gratis | Se cobra |
| Reservas cortadas | Créditos retenidos sin límite | Se devuelven en 5-10 minutos |

## 7. Riesgos

| Riesgo | Detalle |
| --- | --- |
| Cambio de comportamiento visible | Las cuentas de prueba y Basic dejan de recibir notas de voz gratis. Es la regla aprobada, pero hoy la tienen. |
| `voice-supabase-e2e` | Asume la nueva regla (añade créditos de prueba a su cuenta temporal). |
| Retratos ilimitados (C-6) | Pendiente de tu decisión comercial. |
| Vídeo sin precomprobación (C-8) | Coste bajo; queda para otro bloque. |
| Caducidad con un cobro fallido | Si falla el cobro tras entregar, el cobro se aplaza hasta la caducidad (≤10 min) y el saldo disponible queda retenido mientras tanto. |
| Tiempos máximos | Una llamada de Venice cortada por tiempo puede cobrarla Venice igualmente; no ahorra dinero, pero devuelve la reserva y el mensaje. |
| Reservas de foto abiertas en el real | Consulta de solo lectura del 2026-12-12: 0 abiertas. Repetir la consulta justo antes de aplicar 0022. |
| Mensaje borrado antes de caducar | Si el cobro tras la entrega falla dos veces y el usuario borra la conversación antes de la caducidad, la foto se libera sin cobrar (pérdida pequeña para Kascai, nunca un cobro indebido). |
| Venice cobra y Kascai no entrega | Kascai asume el coste del proveedor; el usuario no paga. Sin reintentos automáticos de operaciones de pago. |

## 8. Secuencia de activación propuesta (solo con aprobación expresa)

1. **Instantánea de solo lectura del Supabase real**: recuentos, `generation_holds` abiertas por tipo, saldos y `app_settings`.
2. **Aplicar `0022_voice_billing.sql`** en una transacción y registrarla en `supabase_migrations`.
3. **Verificar la migración**: funciones, permisos (`service_role`), columnas y caducidades.
4. **Publicar en la Preview**: push de `claude/kascai-diseno` y estado READY en Vercel.
5. **E2E reales** con cuentas temporales y Venice simulado:
   - `voice-supabase-e2e` (adaptado);
   - `real-supabase`, `stripe`, `multi-partner`, `partner-switch`, `account-deletion`, `provenance-real`;
   - comprobación básica de la Preview.
6. **Limpieza y comparación**: borrar solo los datos de prueba y comparar con la instantánea.
7. **Revisión manual en iPhone/Safari**: el aviso de voz y el interruptor de Cuenta.

**Reversión**:
1. Volver a desplegar el código anterior.
2. Aplicar `supabase/rollback/0022_rollback.sql`.

## 9. Verificación previa a la activación (2026-12-12)

| Punto | Resultado |
| --- | --- |
| 1. Cobro automático al caducar una foto | Solo con evidencia: el mensaje anotado existe, es `assistant` y es de una conversación del mismo usuario. Sin mensaje, mensaje ajeno, mensaje del usuario o mensaje borrado: se libera. `billing_capture` y `billing_release` solo actúan sobre `status = 'reserved'` con la cartera bloqueada, así que repetir caducidad, cobro o liberación no cobra dos veces (probado: 1 asiento en el libro, saldo 19/0). |
| 2. Tiempos y reintentos de Venice | Texto 35 s, imagen 90 s, Whisper 30 s, TTS 25 s (ya existía), vídeo sin cambio. El cliente no reintenta nada. Solo se repite, por diseño, la llamada de texto (corrección de envío simulado y un reintento por negativa), que es la más barata. TTS, imagen y Whisper no se reintentan. Las claves de idempotencia y el id del mensaje impiden una segunda generación; un chat duplicado simultáneo obtiene `in_progress` en la reserva de voz y no llama al TTS. |
| 2b. Venice cobra y Kascai no entrega | Corte por tiempo, error o cierre: la reserva se libera, el usuario no paga, recibe respuesta escrita o un error, y Kascai asume el coste de esa llamada. No hay reintento automático que genere un segundo coste. |
| 3. Reservas abiertas en el Supabase real (solo lectura) | 0 reservas abiertas. Histórico: 9 fotos y 1 vídeo de 5 s, todos cobrados. 1 cartera (saldo 45, reservado 0). 0022 no afecta a ninguna reserva existente. |
| 4. Cuota Premium y créditos | `usage_counters` es por `(user_id, period_start, kind)`, sin pareja: 30 notas por cuenta y ciclo, y la renovación empieza en 1. Los créditos solo se usan con `voice_auto_credits = true`; sin ella, `confirmation_required`. La autorización de voz no sirve para fotos ni vídeos. |
| 5. Aviso de voz | No se guarda: el servidor inserta solo el mensaje del usuario y la respuesta; el aviso es un campo JSON de la respuesta HTTP. Comprobado al recargar la conversación (E2E). La autorización empieza en `false`. |
| 6. Conservación de datos | Prueba con datos previos: saldos, libro, contadores, prueba gratuita, reservas cerradas, suscripciones, precios y planes idénticos. Solo se añaden 2 ajustes y la caducidad de las fotos abiertas. |
| 7. Retratos ilimitados al borrar y recrear parejas | Pendiente de decisión comercial; sin cambios. |

## 10. Activación real (2026-12-12, autorizada)

| Paso | Resultado |
| --- | --- |
| Commits `9e362a0` y `da82550` | Solo archivos del bloque C; 0020/0021, seguridad HTTP, moderación, edad, procedencia y foto bloqueada intactas |
| Compatibilidad del código desplegado (`0f1c4be`) con 0022 | 9/9 en base aislada (foto, cobro tardío, vídeo, chat); `main` no usa las funciones de cobro |
| Instantánea del Supabase real | Solo lectura: recuentos, huellas por tabla, copia de las tablas de cobro, esquema, permisos y definiciones reemplazadas (SHA-256) |
| Reversión | Base aislada idéntica al real (columnas, disparadores, RLS y las 47 funciones); 0022 + reversión vuelve al estado actual |
| Reconsulta inmediatamente antes | Idéntica (0 reservas abiertas, cartera 45/0) |
| 0022 en el real | Una transacción, registrada como `0022`. Solo cambió lo previsto; funciones idénticas byte a byte a las probadas; permisos solo `service_role` |
| Preview | `da82550`, READY (solo Preview). Comprobación 17/17 con cabeceras del bloque B y autorización de voz |

## 11. Validación posterior (pruebas reales con cuentas temporales)

| Prueba | Resultado |
| --- | --- |
| `real-supabase` (expectativa corregida: reserva creada y liberada, saldo final, nada retenido y movimientos netos 0) | 90/90 |
| `billing-c-real` (cada paso mide su propio movimiento) | 29 PASS, 0 FAIL, **2 DEFECTOS** (C-9) |
| `provenance-real` / `multi-partner` / `partner-switch` / `stripe` / `account-deletion` / `voice-supabase` | 14 / 31 / 25 / 65 / 31 / 16, sin fallos |
| Acceso directo desde el navegador a las funciones de 0022 | 403 en las 4; nada cambia |
| Reserva de otra cuenta (servidor) | `hold_not_found` (P0001) sin datos de la reserva; la app lo traduce a un 503 genérico y no acepta ids de reserva del navegador (el de vídeo va en un token firmado) |
| Tu cuenta tras las pruebas | Saldo, movimientos, cuotas, suscripción, reservas, conversaciones (2/20 mensajes) y archivos idénticos. Solo quedan estadísticas de moderación anónimas y registros de cuentas temporales eliminadas |

### Defecto C-9: envío simultáneo del mismo mensaje

- **Reproducido en real** con el código desplegado: dos peticiones con el mismo id de mensaje. Una reserva y sintetiza la nota; la otra recibe `in_progress`, responde por escrito y guarda primero. La primera choca al guardar (`23505`, el id de su respuesta es distinto) y devuelve **500**. La nota se pagó a Venice y no se entregó; al usuario no se le cobra.
- También en solo texto: la petición que pierde la carrera devuelve 500.
- **Corrección propuesta** (`docs/propuestas/C-9-envio-simultaneo.patch`, sin migración, **no aplicada ni publicada**):
  1. Si la reserva de voz devuelve `in_progress` o `completed`, la petición no sintetiza ni guarda: devuelve su recuento, espera (máx. 50 s) a que la otra guarde y devuelve lo guardado como reintento; si no llega, 409 controlado.
  2. Si al guardar el mensaje del usuario ya existe con otra respuesta (`DuplicateMessageError`), lo mismo en lugar de un 500.
- **Probada solo en aislado**: con el código actual, los casos nuevos de `voice-billing-e2e` fallan 6/6; con el parche, 36/36. Regresión 23/26/14/16/8/23, `npm test` 305/305, `tsc`, `eslint`, `build` OK.
- **Residual**: la segunda petición sigue haciendo la llamada de texto antes de detectar el duplicado (fracción de céntimo). Evitarla del todo exige reclamar el id del mensaje antes de llamar a Venice, lo que necesita una migración.

### Pruebas mal planteadas (corregidas)

| Prueba | Problema | Corrección |
| --- | --- | --- |
| `real-supabase`: fotos bloqueadas | Exigía que no existiera ninguna reserva; desde el bloque C se reserva antes de componer y se libera | Exige saldo igual, nada retenido, a lo sumo una reserva liberada y movimientos netos 0 |
| `billing-c-real` (1.ª versión) | Saldos absolutos que arrastraban el efecto de un paso anterior | Cada paso mide su propio movimiento y el neto de su reserva |
| `billing-c-real`: reserva ajena | Esperaba una respuesta y la función lanza una excepción | Exige rechazo `hold_not_found` sin datos de la reserva y reserva intacta |
| Simulador de Supabase | Ignoraba `gt` y `order` y no listaba Storage | Emulación ampliada (como el real) |

## 12. Corrección C-9 publicada (2026-12-12, autorizada) · commit `0a9802c`

- Aplicado exactamente `docs/propuestas/C-9-envio-simultaneo.patch` (2 archivos; comprobado línea a línea).
- **Aislado**: `voice-billing-e2e` 40/40 (duplicado de voz y de texto, dos mensajes distintos a la vez, duplicado con
  otro mensaje en medio, original que nunca guarda → 409 a los ~50 s sin TTS ni cobro); regresión 23/26/14/16/8/23,
  modo local 101/12/10/14/14, `test:db` 385, `npm test` 305/305, `tsc`, `eslint`, `build` OK.
- **Preview** `0a9802c` READY (solo Preview): 17/17.
- **Real** (cuentas temporales, Supabase real, Stripe TEST, Venice simulado): `billing-c-real` 34/34, 0 defectos
  (simultáneos: 200/200, 1 TTS, el mismo audio en las dos respuestas, Δ−1; mensajes distintos: Δ−2; original sin
  terminar: 409 a los 51 s, Δ0); `real-supabase` 90, `provenance-real` 14, `multi-partner` 31, `partner-switch` 25,
  `stripe` 65, `account-deletion` 31, `voice-supabase` 16.
- Cuenta real intacta (saldo, movimientos, cuotas, suscripción, reservas, conversaciones y archivos).
- Residual: la petición duplicada aún hace la llamada de texto antes de detectarse (fracción de céntimo).
