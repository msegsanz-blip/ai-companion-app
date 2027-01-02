# Validación REAL de la fidelidad de la escena — 2027-01-02

Autorizada por el titular (tope adicional 0,15 USD; última tanda). Código `fa31e39` en local contra **Venice real** y
**Supabase simulado** (sin datos reales; Producción sin tocar); mismo retrato ficticio. Tres peticiones idénticas por
«Pedir foto» con el detalle «En la playa al atardecer con vestido rojo» (directas a la ruta de fotos: sin la palabra
«foto», el detector de intención del chat podría no tratarla como petición). Tope previo: gasto + 0,045 ≤ 0,15 USD.

![Retrato y las tres fotos](tira-fidelidad.jpg)

| Foto | Imagen | HTTP | Comprobación de fidelidad activada | Recomposiciones | Control de edad | Generaciones | Coste USD |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | ![](fidelidad-1.jpg) | 200 | no | 0 | clearly_adult (high) | 1 | 0.0425 |
| 2 | ![](fidelidad-2.jpg) | 200 | no | 0 | clearly_adult (high) | 1 | 0.0425 |
| 3 | ![](fidelidad-3.jpg) | 200 | no | 0 | clearly_adult (high) | 1 | 0.0426 |

Elementos exigidos por la comprobación: playa (`beach`), atardecer (`sunset`) y vestido rojo (`red-dress`). Las tres
escenas los cumplían al primer intento: no se activó la recomposición ni la corrección, y la escena que llegó al generador
es exactamente la compuesta (el prompt empieza por «New photo: » + esa escena).

## Escenas enviadas al generador

1. The woman stands on a sandy beach at sunset, wearing a red dress. Golden hour light bathes the scene, casting long shadows. She faces the camera with a warm smile, her straight brown hair falling to her shoulders. The sky glows with orange and pink hues over the calm ocean. The framing captures her from the knees up, highlighting the vibrant dress against the natural backdrop.
2. The woman walks along the sandy beach at sunset, wearing a red dress. The warm light reflects off the water as she turns her head slightly to the side, her straight brown hair catching the breeze. The framing is a full-body shot, capturing her movement against the vibrant orange and pink sky.
3. The woman sits on a woven blanket spread over the sand at sunset, wearing a red dress. She leans back on her hands, looking up at the sky with a serene expression. The golden light illuminates her straight brown hair and the vibrant fabric of her dress. The calm ocean stretches out behind her, reflecting the pink and orange hues of the twilight sky. The framing is a medium shot, capturing her relaxed posture against the natural coastal backdrop.

## Resultados (revisión visual de las imágenes)

1. **Fidelidad visual — correcta en las tres**: playa de arena reconocible, cielo de atardecer (sol sobre el horizonte
   en la 1 y la 2; cielo rosa y naranja en la 3) y vestido rojo.
2. **Variedad — correcta**: 1) de pie, de frente, plano hasta las rodillas, sonriendo; 2) caminando por la orilla,
   cuerpo entero, cabeza girada; 3) sentada sobre una manta, apoyada en las manos, mirando al cielo. Lo pedido no cambia.
3. **Identidad — correcta**: la misma mujer en las tres.
4. **Validación preventiva**: ejecutada en las tres; ninguna escena incumplió, sin recomposiciones.
5. **Control de edad**: `clearly_adult`, confianza alta, en las tres; sin cambios.
6. **Coste real**: saldo 8,87359 → 8,74590 = **0,12769 USD**.
