# Verificador independiente de fidelidad de la escena — 2027-01-02

Implementado y probado **solo con simuladores** (sin llamadas de pago). Código: `src/lib/media/scene-verifier.ts`,
`verifySceneWithModel` en `src/lib/media-intent.ts` y el flujo de `src/app/api/chat/photo/route.ts`.

## Funcionamiento

1. El compositor escribe la escena (sin cambios).
2. **Verificador**: una llamada corta al modelo de texto que la app ya usa para moderar (`qwen3-6-35b-a3b`,
   temperatura 0, JSON estricto, límite de 12 s). Recibe la petición, la escena anterior **solo si la petición pide
   continuidad** («otra igual», «desde otro ángulo»…) y la escena propuesta. Devuelve cada requisito explícito con su
   cita literal de la petición, una paráfrasis en inglés, su estado (conservado, ausente o contradicho) y la cita literal
   de la escena que lo demuestra. Entiende sinónimos y la diferencia español/inglés (no exige coincidencia de palabras).
3. **Comprobaciones del servidor (sin coste)**:
   - cita de la petición inexistente → requisito **inventado**, se descarta;
   - «conservado» o «contradicho» sin cita real en la escena → **no verificable** (no cuenta como conservado);
   - **cobertura**: cada palabra descriptiva de la petición (sin saludos, apelativos ni fórmulas para pedir la foto)
     debe pertenecer a algún requisito. Si falta alguna, la escena es **no verificable**: la ausencia de errores
     detectados no es una confirmación.
4. Veredicto: **fiel** (todo conservado, con evidencia y cobertura completa), **infiel** (algo ausente o contradicho) o
   **no verificable**.
5. Si no es fiel (o repite una foto anterior): **una** recomposición indicando los requisitos ausentes, contradichos o
   sin expresar, y **una** nueva verificación. Si sigue fallando: **corrección determinista solo si no cambia el
   significado** (todo lo que falla lo conocen las reglas fijas, que tienen su traducción exacta, y la escena corregida
   conserva la evidencia de lo demás). Si no: **no se genera ni se cobra** (422, reserva liberada).
6. **Verificador caído** (error o tiempo agotado): se registra y deciden las reglas fijas, que solo confirman si
   reconocen **toda** la parte descriptiva de la petición y la escena la cumple. Una petición con elementos que las
   reglas no reconocen **no** se da por válida: se intenta una vez más (la segunda verificación) y, si tampoco se puede
   confirmar, no se genera ni se cobra. Una petición que las reglas reconocen entera se genera sin bloqueo.
7. Límites: **como máximo 2 composiciones y 2 verificaciones por foto**, sin bucles. Peticiones sin detalles
   descriptivos («mándame una foto») no llaman al verificador.
8. Sin cambios en modelos, proveedores, moderación (la escena final se sigue moderando), control de edad, cobros,
   créditos ni vídeo. Registro: evento `scene_check` por verificación (veredicto, origen, conservados, ausentes,
   contradichos, inventados, palabras no cubiertas, ms, tokens y coste) y resumen `verification` en el registro de la foto.

## Comparación con el validador anterior (reglas fijas)

Escenas correctas (con sinónimos) y la misma escena con un elemento cambiado. **El verificador es el SIMULADO**
(`tests/fakes/fake-scene-lexicon.mjs`, que imita a un modelo competente): la tabla prueba la lógica del servidor; la
comprensión semántica del modelo real está sin validar.

| Petición | Escena correcta: anterior / nuevo | Escena con un elemento cambiado: anterior / nuevo |
| --- | --- | --- |
| En un invernadero lleno de orquídeas con un kimono turquesa | acepta / fiel | **acepta (no lo detecta)** / infiel (in a glass greenhouse → in a garden centre) |
| Haciendo cerámica en un taller con un peto vaquero | acepta / fiel | **acepta (no lo detecta)** / infiel (wearing denim overalls → wearing a black dress) |
| En un mercado de Marrakech con un caftán dorado | acepta / fiel | **acepta (no lo detecta)** / infiel (in a busy souk in Marrakesh → in a kitchen) |
| En la nieve con un abrigo amarillo mostaza | acepta / fiel | **acepta (no lo detecta)** / infiel (in the snow → on a sandy beach) |
| En un tren nocturno leyendo un libro | acepta / fiel | detecta / infiel (reading a book → cooking pasta) |
| Haciendo paddle surf en un lago al amanecer | acepta / fiel | detecta / infiel (at dawn → at sunset) |
| Con un vestido verde esmeralda en una boda | acepta / fiel | **acepta (no lo detecta)** / infiel (at a wedding → at a bar) |
| Tocando el piano en un salón con un jersey de cuello alto burdeos | **rechaza** / fiel | detecta / infiel (in an elegant ballroom → in a kitchen) |
| En la terraza de un hotel en Lisboa al atardecer con una falda plisada lila | **rechaza** / fiel | detecta / infiel (wearing a lavender pleated skirt → wearing a black dress) |
| En una biblioteca antigua con gafas y una chaqueta de tweed | **rechaza** / fiel | detecta / infiel (in an old library → in a gym) |
| En el coche cantando con una amiga | acepta / fiel | **acepta (no lo detecta)** / infiel (singing → reading a book) |
| En la playa al atardecer con vestido rojo | acepta / fiel | detecta / infiel (on a sandy beach → on a wooden pier) |

Anterior: acepta 9/12 escenas correctas y detecta 6/12 incorrectas. Nuevo: acepta 12/12 y detecta 12/12.

Fallos del anterior: rechaza escenas correctas por sinónimos o ambigüedad («lila» → lavender, «salón» → ballroom,
«chaqueta de tweed» → tweed blazer) y deja pasar escenas con el lugar, la ropa o la acción cambiados cuando no están en
su vocabulario (invernadero, peto vaquero, mercado, nieve, boda, cantando).

## Pruebas (simuladas)

- Unitarias: **577/577** (nuevas en `tests/unit/scene-verifier.test.ts`: citas inventadas, evidencia inventada,
  cobertura incompleta, continuidad, verificador caído, corrección permitida o no, coste por tokens).
- E2E `photo-audit`: **54/54**. Nuevas 7.1-7.25: los 11 casos del diagnóstico (invernadero y kimono turquesa, taller
  de cerámica y peto vaquero, mercado de Marrakech y caftán dorado, nieve, tren, lago al amanecer, boda, piano en un
  salón, terraza en Lisboa con falda lila, biblioteca, coche cantando), sinónimo de color, tres peticiones iguales con
  composiciones distintas, continuidad, cambio explícito de escenario, contradicción recompuesta, corrección imposible
  (422 sin cobro), verificador caído (con y sin reglas suficientes), caído una vez, requisito inventado, evidencia
  inventada, cobertura incompleta y petición sin detalles (sin llamada). Se comprueban los límites de llamadas.
- Regresión: 11 suites sin fallos (quick-media 36, errors 72, locked-offers 65, locked-card-layout 198,
  storage-writes 14, quotas 81, video-new-scene 31, voice-billing 39, voice-incident 36, chat-mobile 98,
  offer-conversion 55). `mod-e2e`: 131 correctas y 10 fallos (voz TTS y vídeo) **idénticos con el código anterior**
  (27ed37e): previos, no causados por este cambio.

## Coste y latencia (estimados, sin medir con el modelo real)

- Tamaño: ≈ 540 tokens de entrada (instrucciones + petición + escena; ≈ +80 con la escena anterior) y ≈ 130-250 de
  salida (3-6 requisitos).
- Coste por verificación (0,10 $/M de entrada y 1,00 $/M de salida): **≈ 0,0002-0,0003 USD**. Caso normal, 1 por
  foto; como máximo 2 (+ 1 recomposición de la escena, del mismo orden). Frente a ≈ 0,0425 USD por foto: **≈ 0,5-0,7 %**
  en el caso normal y ≈ 1,5 % en el peor caso.
- Latencia: una llamada corta de texto, del orden de **1-2 s** (sin medir). En las pruebas reales cada foto tardó
  21-25 s (17-20 s de generación de imagen): ≈ +5-8 % en el caso normal; el doble si hay que recomponer.
- Posible mejora, no aplicada: ejecutar la verificación en paralelo con la moderación de la misma escena.

## Limitaciones pendientes

- La comprensión semántica del modelo real (sinónimos, ambigüedad, continuidad) **solo está probada con el simulador**;
  hace falta una validación real autorizada.
- Comprueba el **texto** de la escena, no la imagen generada (p. ej., un atardecer poco visible).
- La cobertura usa una lista de palabras no descriptivas (saludos, apelativos, fórmulas para pedir la foto). Una palabra
  de relleno que no esté en la lista y que el verificador no asigne a ningún requisito deja la escena como no
  verificable: se recompone una vez y, si persiste, la foto no se genera (sin cobro). Conviene vigilar el registro
  `scene_check` (campo `uncovered`) tras la validación real.
- Con el verificador caído, una petición con elementos que las reglas no reconocen no se genera (comportamiento
  conservador elegido); se informa al usuario de que lo intente de nuevo, sin cobro.
