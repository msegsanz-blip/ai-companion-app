# Proveedor de voz de las parejas: Gemini ↔ xAI

Kascai puede generar las notas de voz de la pareja con dos modelos, ambos a través de Venice:

| Proveedor | Modelo | Formato | Privacidad en Venice | Precio |
|---|---|---|---|---|
| `gemini` (por defecto) | `tts-gemini-3-8-flash` | WAV | anonymized | 56,25 $ por millón de caracteres |
| `xai` | `tts-xai-v1` | MP3 | private | 18,75 $ por millón de caracteres |

El proveedor se elige con **una sola variable**, `NEXT_PUBLIC_VOICE_TTS_PROVIDER`:
- **Sin definir, o con cualquier valor distinto de `xai`:** se usa Gemini, exactamente como antes del cambio.
- **`xai`:** se usa xAI TTS v1.

Es pública (`NEXT_PUBLIC_`) porque el selector de voces del navegador necesita saber qué muestras reproducir. No es un secreto. Next.js la fija **al compilar**, así que cualquier cambio exige un despliegue nuevo.

## Por qué el cambio es reversible

- **Las parejas no guardan la voz del proveedor.** Guardan su perfil (`characters.voice_id`, por ejemplo `f-calida`). La traducción de perfil a voz real está en `src/lib/voice/catalog.ts`, y cada perfil tiene las dos voces:

  | Perfil (`voice_id`) | Gemini (etiqueta) | xAI (etiqueta visible) | Idioma xAI |
  |---|---|---|---|
  | `f-calida` | Sulafat (Cálida) | luna (Cálida) | es-ES |
  | `f-serena` | Vindemiatrix (Serena) | carina (Dulce) | es-ES |
  | `f-alegre` | Autonoe (Alegre) | iris (Alegre) | es-ES |
  | `f-profunda` | Gacrux (Profunda) | eve (Sensual) | sin ajuste |
  | `m-calido` | Achird (Cálido) | rigel (Cercano) | es-ES |
  | `m-sereno` | Algieba (Sereno) | altair (Sereno) | es-ES |
  | `m-alegre` | Puck (Alegre) | zenith (Vivaz) | es-ES |
  | `m-grave` | Charon (Grave) | helios (Profundo) | sin ajuste |
  | `nb-claro` | Autonoe (Claro) | iris (Claro) | es-ES |
  | `nb-suave` | Vindemiatrix (Suave) | carina (Suave) | es-ES |
  | `nb-cercano` | Achird (Cercano) | rigel (Cercano) | es-ES |
  | `nb-sereno` | Algieba (Sereno) | altair (Sereno) | es-ES |

  - **Reparto de xAI:** por tono, aprobado el 2026-12-24. Cada tono va a la voz cuyo adjetivo lo describe, así que la voz inicial que se elige según la descripción de la pareja sigue siendo coherente.
  - **Etiquetas:** con xAI, Mujer y Hombre muestran el adjetivo aprobado de su voz (sin acento ni nacionalidad); No binario conserva las suyas. Con Gemini se muestran las etiquetas de siempre.

- **No hay migración ni cambio de datos.** Activar o desactivar xAI no modifica ninguna fila. Cada pareja vuelve a su voz anterior en cuanto vuelve Gemini.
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
- **Unitarias:** `tests/unit/voice-provider.test.ts` (equivalencias, idioma, muestras, regla hablada, coste y catálogo).
- **E2E simuladas, sin coste:**
  - `tests/e2e/tts-provider-e2e.js`, en los dos modos. Compila con `NEXT_PUBLIC_VOICE_TTS_PROVIDER=xai`, o sin la variable, y pasa la misma variable a la prueba.
  - `tests/e2e/identity-voice-e2e.js`: muestras del proveedor activo.
