# Diagnóstico: límites del vocabulario cerrado de la comprobación de fidelidad (sin coste)

Fecha: 2027-01-02. Sin llamadas de pago: análisis del código (`src/lib/media/scene-fidelity.ts`) y ejecución local de la
extracción sobre peticiones menos habituales. **No se ha implementado nada**; esto es una propuesta.

## 1. Qué cubre hoy

Reglas fijas: 16 lugares, 5 momentos del día, 16 prendas, 11 colores, 12 actividades y el número de acompañantes. Lo que
reconoce lo exige y lo verifica; **lo que no reconoce, ni lo exige ni lo bloquea**.

## 2. Prueba con peticiones menos habituales

| Petición | Lo que extraen las reglas | Lo que se pierde |
| --- | --- | --- |
| En un invernadero lleno de orquídeas con un kimono turquesa | (nada) | invernadero, orquídeas, kimono, turquesa |
| Haciendo cerámica en un taller con un peto vaquero | (nada) | cerámica, taller, peto vaquero |
| En la nieve con un abrigo amarillo mostaza | abrigo amarillo | nieve, matiz «mostaza» |
| En un tren nocturno leyendo un libro | noche, leyendo | tren |
| En un mercado de Marrakech con un caftán dorado | (nada) | mercado, Marrakech, caftán, dorado |
| Haciendo paddle surf en un lago al amanecer | amanecer | paddle surf, lago |
| En una biblioteca antigua con gafas y una chaqueta de tweed | chaqueta | biblioteca, gafas, tweed |
| En el coche cantando con una amiga | una amiga | coche, cantando |
| Con un vestido verde esmeralda en una boda | vestido verde | boda |
| En la terraza de un hotel en Lisboa al atardecer con una falda plisada lila | terraza, atardecer, falda lila | hotel, Lisboa, plisada |
| Tocando el piano en un salón con un jersey de cuello alto burdeos | salón (como «living room»), jersey | piano, cuello alto, burdeos |

Problemas observados:
- **Cobertura**: en peticiones poco comunes, la comprobación simplemente no actúa.
- **Falsos negativos por sinónimos**: «vestido verde esmeralda» exige `green|emerald`; una escena con «teal dress» se
  daría por infiel y se forzaría la corrección.
- **Ambigüedad**: «salón» se trata como sala de estar, aunque puede ser un salón de baile o de un hotel.
- Ampliar las listas no resuelve nada de esto: siempre habrá lugares, prendas, colores y acciones nuevos, además de los
  sinónimos y matices en los dos idiomas (la petición en español, la escena en inglés).

## 3. Opciones valoradas

| Opción | Cobertura | Coste por foto | Latencia | Fiabilidad | Valoración |
| --- | --- | --- | --- | --- | --- |
| A. Ampliar las listas a mano | Baja, siempre incompleta | 0 | 0 | Alta en lo que cubre | Descartada: es la lista interminable |
| B. Que el propio compositor declare qué conservó | Alta | 0 (misma llamada) | 0 | Baja: quien se desvía es quien se corrige | Insuficiente por sí sola |
| C. **Verificador independiente de texto** (segunda llamada al modelo de moderación ya usado, `qwen3-6-35b-a3b`, temperatura 0, JSON estricto) | Alta (cualquier lugar, prenda, color o acción, y sinónimos) | Una llamada corta de texto (cota superior medida: todas las llamadas de texto y visión de una foto suman ≈ 0,0125 USD; esta sería una fracción) | ≈ 1-2 s, ocultable en paralelo con la moderación | Buena, con anclajes comprobables | **Recomendada** |
| D. Verificar la IMAGEN con visión | Alta; es la única que comprueba la foto final | Una llamada de visión por foto, y regenerar (+0,03 USD) si falla | +2-4 s | Buena | Como medición opcional, no como bloqueo |

## 4. Propuesta (C, conservando las reglas como primera capa)

1. **Verificador independiente** tras componer la escena, con el mismo modelo que ya usa la app para moderar (sin
   cambiar modelos ni proveedores). Recibe la petición, la escena de la foto anterior (para «otra igual») y la escena
   propuesta, y devuelve la lista de elementos pedidos expresamente, cada uno con su categoría, la cita literal de la
   petición, su estado (`kept`, `missing` o `contradicted`) y la cita literal de la escena que lo demuestra.
2. **Anclajes comprobados por el servidor** (sin coste), para no depender de lo que diga el modelo:
   - cada «cita de la petición» debe aparecer de verdad en la petición: así no se inventan requisitos;
   - cada «cita de la escena» de un elemento `kept` debe aparecer de verdad en la escena: si no, cuenta como `missing`.
3. **Se mantiene todo el flujo actual**: una sola recomposición con el fallo concreto, corrección sin modelo usando las
   frases del verificador y, si no se puede confirmar, no se genera ni se cobra. Como máximo 2 llamadas al compositor y
   2 al verificador por foto.
4. **Las reglas actuales siguen como primera capa**: gratuitas y deterministas. Si el verificador no responde (caída o
   tiempo agotado), se aplican solo las reglas y la foto sigue: una caída del verificador no bloquea fotos.
5. **Latencia**: el verificador se ejecuta en paralelo con la moderación existente (las dos leen la escena), así que en el
   caso normal apenas añade tiempo; solo lo añade cuando hay que recomponer.
6. **Opcional (D)**: registrar durante un tiempo, sin bloquear, un control visual de fidelidad sobre una muestra de fotos,
   para medir con datos reales cuántas veces la imagen no refleja una escena correcta antes de decidir si vale la pena.
   Sería una llamada separada; el control de edad no se toca.

Pruebas previstas (simuladas, sin coste): las peticiones de la tabla del apartado 2, sinónimos («teal» frente a
«turquesa»), citas inventadas por el verificador (deben descartarse), verificador caído (solo reglas), «otra igual» y
cambios explícitos. Coste estimado de una validación real posterior: la misma tanda de tres fotos (≈ 0,13 USD) más las
llamadas del verificador, previa autorización.
