# Proveedor de voz de las parejas: Gemini ↔ xAI ↔ ElevenLabs

Kascai puede generar las notas de voz de la pareja con tres modelos: dos a través de Venice y uno directamente en ElevenLabs:

| Proveedor | Modelo | Formato | Privacidad en Venice | Precio |
|---|---|---|---|---|
| `gemini` (por defecto) | `tts-gemini-3-8-flash` | WAV | anonymized | 56,25 $ por millón de caracteres |
| `xai` | `tts-xai-v1` | MP3 | private | 18,75 $ por millón de caracteres |
| `elevenlabs` | `eleven_v4` (ElevenLabs, sin Venice) | MP3 | la de ElevenLabs (no pasa por Venice) | 80 $ por millón de caracteres (0,08 $ por 1.000, `GET /v1/models`; el coste efectivo depende del plan de ElevenLabs) |

El proveedor se elige con **una sola variable**, `NEXT_PUBLIC_VOICE_TTS_PROVIDER`:
- **Sin definir, o con cualquier valor distinto de `xai`:** se usa Gemini, exactamente como antes del cambio.
- **`xai`:** se usa xAI TTS v1.
- **`elevenlabs`:** se usa Eleven v4. Necesita además la clave `ELEVENLABS_API_KEY` (secreta, solo servidor). Sin ella, la nota no se genera, la respuesta va escrita y no se cobra nada.

Es pública (`NEXT_PUBLIC_`) porque el selector de voces del navegador necesita saber qué muestras reproducir. No es un secreto. Next.js la fija **al compilar**, así que cualquier cambio exige un despliegue nuevo.

## Por qué el cambio es reversible

- **Las parejas no guardan la voz del proveedor.** Guardan su perfil (`characters.voice_id`, por ejemplo `f-calida`). La traducción de perfil a voz real está en `src/lib/voice/catalog.ts`, y cada perfil tiene las tres voces:

  | Perfil (`voice_id`) | Gemini (etiqueta) | xAI (etiqueta visible) | Idioma xAI | ElevenLabs (voz; etiqueta visible) |
  |---|---|---|---|---|
  | `f-calida` | Sulafat (Cálida) | luna (Cálida) | es-ES | Belén (Dulce) |
  | `f-serena` | Vindemiatrix (Serena) | carina (Dulce) | es-ES | Veronica (Latina) |
  | `f-alegre` | Autonoe (Alegre) | iris (Alegre) | es-ES | Raquel (Alegre) |
  | `f-profunda` | Gacrux (Profunda) | eve (Sensual) | sin ajuste | Sara Martin (Sensual) |
  | `m-calido` | Achird (Cálido) | rigel (Cercano) | es-ES | Martin Osborne (Cercano) |
  | `m-sereno` | Algieba (Sereno) | altair (Sereno) | es-ES | Efrayn (Sereno) |
  | `m-alegre` | Puck (Alegre) | zenith (Vivaz) | es-ES | Antonio (Latino) |
  | `m-grave` | Charon (Grave) | helios (Profundo) | sin ajuste | Gabo (Profundo) |
  | `nb-claro` | Autonoe (Claro) | iris (Claro) | es-ES | Raquel (Claro) |
  | `nb-suave` | Vindemiatrix (Suave) | carina (Suave) | es-ES | Belén (Suave) |
  | `nb-cercano` | Achird (Cercano) | rigel (Cercano) | es-ES | Martin Osborne (Cercano) |
  | `nb-sereno` | Algieba (Sereno) | altair (Sereno) | es-ES | Efrayn (Sereno) |

  - **Reparto de xAI:** por tono, aprobado el 2026-12-24. Cada tono va a la voz cuyo adjetivo lo describe, así que la voz inicial que se elige según la descripción de la pareja sigue siendo coherente.
  - **Etiquetas:** con xAI, Mujer y Hombre muestran el adjetivo aprobado de su voz (sin acento ni nacionalidad); No binario conserva las suyas. Con Gemini se muestran las etiquetas de siempre.

  - **Voces de ElevenLabs** (biblioteca de voces de ElevenLabs, verificadas para v4 en español), aprobadas por el titular el 2026-12-24 tras escuchar sus muestras. La interfaz muestra **solo** la descripción aprobada, sin texto secundario ni etiqueta de acento, país o proveedor:

    | Descripción | Voz de ElevenLabs | `voice_id` de ElevenLabs | Acento |
    |---|---|---|---|
    | Dulce | Belén – Kind and soft | `KDG2CWzkFgcZz4Vqbu8m` | España |
    | Alegre | Raquel – Young, Bright and Cheerful | `1eHrpOW5l98cxiSRjbzJ` | España |
    | Sensual | Sara Martin – Light, Intimate and Tender | `Ir1QNHvhaJXbAGhT50w3` | España |
    | Latina | Veronica – Warm, Soft and Inviting | `9EU0h6CVtEDS6vriwwq5` | Latinoamérica |
    | Cercano | Martin Osborne – Intimate and Warm | `W5JElH3dK1UYYAiHH7uh` | España |
    | Sereno | Efrayn – Breathy, Serene and Expressive | `1MxuWc12WPRxDkgfT3kj` | España |
    | Profundo | Gabo – Deep, Evocative and Resonant | `o0SveC0zgHFuCsEO3vHR` | España |
    | Latino | Antonio – Confident, Gentle and Clear | `htFfPSZGJwjBv1CL0aMD` | Latinoamérica |

    - **Reparto:** se mantiene la etiqueta de xAI donde coincide (Alegre, Sensual, Cercano, Sereno, Profundo). Dulce va al perfil por defecto (`f-calida`) y las voces latinoamericanas a `f-serena` y `m-alegre`.
    - **Voz inicial automática:** Kascai nunca asigna sola una voz latinoamericana (el tono «calm» de Mujer y «bright» de Hombre caen en la primera voz del grupo, Dulce o Cercano). Esas dos voces solo suenan si el usuario las elige.
    - **Orden del selector:** las tres voces de España y después la latinoamericana. «No binario» conserva sus etiquetas y reutiliza voces de España.
    - **Licencia de las voces de la biblioteca:** cada una tiene un aviso de retirada de 730 días; si su autor la retira, ElevenLabs la mantiene disponible durante ese plazo.

- **No hay migración ni cambio de datos.** Activar o desactivar xAI o ElevenLabs no modifica ninguna fila. Cada pareja vuelve a su voz anterior en cuanto vuelve Gemini.
- **No se borra nada.**
  - Se conservan las muestras de Gemini (`public/voices/*.mp3`); las de xAI están aparte, en `public/voices/xai/*.mp3`.
  - Se conservan el modelo de Gemini y su variable `VENICE_TTS_MODEL`.
- **Los audios ya enviados no cambian.** Son archivos guardados, cada uno con su formato (`.wav` de Gemini, `.mp3` de xAI), y se siguen reproduciendo con cualquier proveedor.
- **No cambia nada más.** Cuotas, créditos, tarjetas bloqueadas, desbloqueo, reservas y devoluciones usan el mismo código con los dos proveedores.

## Qué cambia con xAI

- Modelo, voz, formato (MP3) y ajuste de idioma `language` (es-ES en seis voces; Eve y Helios sin ajuste, tal como se aprobaron en la prueba del 2026-12-23).
- **Regla de las respuestas habladas (decisión C1).**
  - Con Gemini, la nota «insinúa en lugar de detallar», porque Gemini rechaza textos sexuales explícitos.
  - Con xAI esa limitación desaparece: la nota puede ser tan explícita como el chat escrito.
  - Las protecciones de menores, consentimiento y coerción no dependen de esta regla y siguen activas.
  - El texto está en `src/lib/voice/spoken-rule.ts`. Con Gemini es idéntico, carácter a carácter, al anterior.
- **Muestras del selector:** `public/voices/xai/<voz>.mp3`, con la misma frase neutra que las de Gemini.
- **Expresión de las notas (aprobada el 2026-12-24 tras la prueba de 32 audios, variante 3).**
  - La regla hablada de xAI pide puntuar como se habla y permite unas pocas etiquetas elegidas por la emoción de cada respuesta. Prohíbe ponerlas por costumbre.
  - Lista cerrada, en `src/lib/voice/speech-tags.ts`, con las etiquetas validadas en español a través de Venice:
    - puntuales: `[pause]`, `[sigh]`, `[chuckle]`, `[giggle]` y `[exhale]`;
    - envolventes: `<soft>`, `<slow>`, `<emphasis>` y `<lower-pitch>`.
    - Como mucho cuatro por nota. En la prueba ninguna se pronunció literalmente.
  - **Solo llegan al audio.** La moderación, el texto guardado, la transcripción visible, la respuesta escrita de respaldo, el historial y la memoria usan el texto sin etiquetas, con las mismas palabras.
  - **Por seguridad, se envía el texto limpio** cuando:
    - hay una etiqueta desconocida, mal cerrada o anidada;
    - hay demasiadas etiquetas;
    - el texto se recortó por longitud;
    - el resultado no coincide exactamente con el texto visible.
  - **Tarjetas bloqueadas (audios pendientes de desbloqueo):** también usan la variante 3.
    - La fila del mensaje guarda en el servidor el texto con etiquetas. El navegador nunca lo recibe: la tarjeta bloqueada viaja sin texto.
    - Todas las lecturas de la app (`toMessage` en `src/lib/server/store.ts`) devuelven el texto sin etiquetas: chat, historial del modelo y memoria.
    - Solo `getLockedSpeech` lee la versión con etiquetas, al desbloquear con xAI. Antes de usarla, comprueba que tenga exactamente las mismas palabras.
    - Al desbloquearse, la fila queda con el texto limpio.
    - No hay migración ni columna nueva.
    - **Mensajes antiguos sin etiquetas:** se leen y se locutan igual que antes.
    - **Si se vuelve a Gemini:** se ignoran las etiquetas guardadas y se locuta el texto limpio.
  - El registro técnico cuenta las etiquetas (`tags`) sin guardar el texto.
  - **Con Gemini:** ni la regla ni el texto enviado cambian.

## Qué cambia con ElevenLabs

- **Llamada:** `POST https://api.elevenlabs.io/v1/text-to-dialogue?output_format=mp3_44100_128` con una sola entrada (`text` y `voice_id`) y `model_id` `eleven_v4`, que es la forma en que ElevenLabs ofrece v4 y la misma que se probó (18 audios en español, ninguno rechazado). Código: `src/lib/elevenlabs/client.ts`.
- **Clave:** `ELEVENLABS_API_KEY`, solo en el servidor (cabecera `xi-api-key`). Nunca lleva `NEXT_PUBLIC_`, nunca llega al navegador y nunca se registra.
- **Regla hablada:** la misma libertad que con xAI (tan explícita como el chat escrito) y la misma forma de expresión, con las etiquetas de v4 validadas en español: `[warmly]`, `[softly]`, `[breathy]`, `[whispers]`, `[sighs]`, `[exhales]`, `[laughs]` y `[chuckles]`. Van delante de la frase a la que afectan, o al final si son un sonido como la risa. Las de xAI no se envían a ElevenLabs, ni al revés.
- **Igual que con xAI:** como mucho cuatro etiquetas, solo en el audio, texto limpio si algo no cuadra, y tarjetas bloqueadas con las etiquetas guardadas solo en el servidor.
- **Errores:** se traducen a los mismos códigos que el resto de proveedores. Un rechazo por contenido es `content_policy`; si se agota la cuota de la clave, `insufficient_balance`. En todos los casos la respuesta va escrita y no se cobra la nota.
- **Muestras del selector:** `public/voices/elevenlabs/<voice_id>.mp3`, con la misma frase neutra que las demás. Generadas con autorización del titular el 2026-12-24: 8 audios de 4,4 a 4,8 s, 216 créditos de ElevenLabs (≈0,044 $), ninguno rechazado.
- **Si falla una nota bloqueada al desbloquearla** (con cualquier proveedor): la respuesta es un error genérico sin el texto del audio, la tarjeta sigue bloqueada y sin texto, no se crea ninguna respuesta escrita, la reserva se libera (0 créditos) y el mismo botón permite reintentarlo. Lo comprueba `tests/e2e/tts-provider-e2e.js` (paso 4a, con un fallo transitorio del simulador).
- **Coste estimado** en el registro de consumo: 0,08 $ por 1.000 caracteres (`src/lib/server/costs.ts`). No cambia ningún precio ni crédito de Kascai.

## Activar ElevenLabs en Preview (pasos manuales en Vercel)

1. Vercel → proyecto Kascai → **Settings → Environment Variables**.
2. **Add New**, la clave secreta:
   - Key: `ELEVENLABS_API_KEY`
   - Value: una clave de ElevenLabs con permiso de **Text to Speech** (y nada más). Conviene ponerle un límite de créditos en ElevenLabs.
     Es el valor secreto que empieza por `sk_` y que ElevenLabs muestra solo al crear o rotar la clave; **no** el identificador de la clave que aparece en la lista.
   - Environments: **solo Preview**. Marca **Sensitive**.
3. Cambia `NEXT_PUBLIC_VOICE_TTS_PROVIDER` a `elevenlabs`, **solo en Preview**.
4. **Redeploy** de la rama.
5. Comprueba:
   - **Selector de voz:** las muestras se cargan desde `/voices/elevenlabs/…` y se ven solo las ocho descripciones.
   - **Registro del servidor:** la primera nota de voz muestra `"model":"eleven_v4"`.

**Si todas las notas fallan («error temporal»):** busca en los registros `elevenlabs_unauthorized` o una línea `"op":"tts"` con `"code":"unauthorized"`. Significa que la clave no es válida, está caducada, no tiene permiso de Text to Speech o tiene restricción de IP. Caso real del 2026-12-24: la variable llevaba el identificador de la clave y ElevenLabs respondía 400 `api_key_id_used_as_api_key`; se resolvió poniendo la clave `sk_…` y haciendo Redeploy. Que la clave no pueda leer modelos ni voces (`missing_permissions`) es normal si solo tiene permiso de Text to Speech.

**Volver atrás:** cambia `NEXT_PUBLIC_VOICE_TTS_PROVIDER` a `xai` (o bórrala para Gemini) y haz **Redeploy**. La clave de ElevenLabs puede quedarse o borrarse: sin el proveedor activo no se usa. Los audios de ElevenLabs ya enviados (MP3) se siguen reproduciendo.

## Activar xAI en Preview (paso manual en Vercel)

1. Vercel → proyecto Kascai → **Settings → Environment Variables**.
2. **Add New:**
   - Key: `NEXT_PUBLIC_VOICE_TTS_PROVIDER`
   - Value: `xai`
   - Environments: **solo Preview**. No marques Production.
   - Si Vercel lo permite, limítala a la rama `claude/kascai-diseno`.
3. Guarda y vuelve a desplegar la rama: **Deployments → el último de la rama → Redeploy**, o con el siguiente push.
4. Comprueba:
   - **Selector de voz** (crear pareja o editarla): las muestras se cargan desde `/voices/xai/…`.
   - **Registro del servidor:** la primera nota de voz muestra `"model":"tts-xai-v1"`.

## Volver a Gemini (rollback)

1. Vercel → **Settings → Environment Variables** → `NEXT_PUBLIC_VOICE_TTS_PROVIDER` → borrarla, o cambiar su valor a `gemini`.
2. **Redeploy** de la rama. La variable se fija al compilar, así que sin un despliegue nuevo no cambia nada.
3. Resultado inmediato, sin tocar la base de datos:
   - Cada pareja vuelve a su voz de Gemini (su `voice_id` nunca cambió).
   - El selector vuelve a las muestras de Gemini.
   - La regla hablada vuelve a la de Gemini.
4. Los audios de xAI ya enviados siguen reproduciéndose (MP3 guardados).

Alternativa si el despliegue anterior con Gemini sigue disponible: Vercel → Deployments → ese despliegue → **Promote / Redeploy**.

### Copia opcional de las asignaciones (solo lectura)

No hace falta, porque el cambio no modifica ninguna asignación. Si quieres una copia de seguridad igualmente, ejecútala en el SQL Editor de Supabase (es una consulta de solo lectura) y guarda el resultado:

```sql
select id, voice_id, identity from public.characters order by created_at;
```

## Comprobaciones automáticas

- `npm run check:venice`: comprueba gratis, contra el catálogo público de Venice, que existen los dos modelos y todas sus voces (roles `tts` y `ttsXai`).
- **Unitarias:** `tests/unit/voice-provider.test.ts` (equivalencias, idioma, muestras, regla hablada, coste y catálogo) y `tests/unit/voice-elevenlabs.test.ts` (las ocho voces, descripciones, reparto, etiquetas y coste).
- **E2E simuladas, sin coste:**
  - `tests/e2e/tts-provider-e2e.js`, en los tres modos. Compila con `NEXT_PUBLIC_VOICE_TTS_PROVIDER=xai` o `elevenlabs`, o sin la variable, y pasa la misma variable a la prueba. Con ElevenLabs, arranca la app con `ELEVENLABS_API_BASE` apuntando al simulador (`tests/fakes/fake-venice-mod.mjs`) y una clave de prueba cualquiera.
  - `tests/e2e/identity-voice-e2e.js`: muestras del proveedor activo.
