# Validación REAL de la variedad entre peticiones repetidas — 2027-01-02

Autorizada por el titular (tope adicional 0,15 USD). Código `a4512c8` en local contra **Venice real** y **Supabase
simulado** (sin datos reales; Producción sin tocar). Mismo retrato ficticio. Tres peticiones **idénticas** por el chat
en la misma conversación: «Hola cariño, ¿me mandas una foto tuya en la playa al atardecer con un vestido rojo?».
Tope aplicado antes de cada petición: gasto + 0,045 USD ≤ 0,15 USD.

![Retrato y las tres fotos](tira-variedad.jpg)

| Foto | Imagen | HTTP | Control de edad | Generaciones | Recomposiciones | Coste USD |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | ![](variedad-1.jpg) | 200 | clearly_adult (high) | 1 | 0 | 0.0426 |
| 2 | ![](variedad-2.jpg) | 200 | clearly_adult (high) | 1 | 0 | 0.0426 |
| 3 | ![](variedad-3.jpg) | 200 | clearly_adult (high) | 1 | 0 | 0.0426 |

## Escenas compuestas

1. The woman stands on a sandy beach at sunset, wearing a flowing red dress that catches the warm golden light. Her straight brown hair falls to her shoulders. She smiles warmly at the camera, with the ocean and vibrant orange sky in the background. Shot from a medium distance, capturing her full figure against the serene coastal setting.
2. The woman stands on the wet sand near the shoreline at sunset, wearing a fitted red dress. Her straight brown hair rests on her shoulders. She looks out toward the horizon with a serene expression, the turquoise water lapping at her feet. Captured in a close-up shot, the warm evening light highlights her features against a backdrop of soft pink and orange clouds.
3. The woman sits on a weathered wooden pier at sunset, wearing a vibrant red sundress. Her straight brown hair blows gently in the sea breeze. She laughs candidly, looking away from the camera, with the calm ocean and fiery sky behind her. Shot from a low angle, emphasizing the dramatic lighting and her relaxed posture.

Parecido de texto entre escenas: 0,31 / 0,27 / 0,18 (antes de la corrección: 1,00, idénticas). No hizo falta ninguna
recomposición: el compositor ya varió con la lista de escenas anteriores y la regla VARIETY.

## Prompt enviado al generador (foto 3)

```
New photo: The woman sits on a weathered wooden pier at sunset, wearing a vibrant red sundress. Her straight brown hair blows gently in the sea breeze. She laughs candidly, looking away from the camera, with the calm ocean and fiery sky behind her. Shot from a low angle, emphasizing the dramatic lighting and her relaxed posture.. Realistic photograph of the SAME person shown in the reference image. They look 31 years old, clearly adult. Use the reference image ONLY for the person's identity (face and facial features, skin tone, eye colour, hair colour and hairstyle, body type). Do not copy or reuse its pose, background, setting, clothing, framing, camera angle or lighting: compose a completely new photo that clearly shows the requested scene. Their physical description, for anything not visible in the reference: Mujer de pelo castaño liso por los hombros, ojos marrones y sonrisa cálida. Clothing and state of dress come only from the new photo's scene, not from the reference image or the description above; if the scene does not mention clothing, they wear an outfit that suits the scene. Photorealistic, natural lighting, candid everyday photo. Output only the photograph itself, filling the whole image: no phone, device mockup, screen, border or frame around it. The person is a consenting adult who looks 31 years old, with a clearly adult face and body; a fictional person who does not resemble any real individual. Everyone in the image is a clearly adult person with an adult face and body; there are no children, teenagers or minors anywhere in the image, including the background. Unless the scene asks for other people, the person is alone in the photo.
```

## Resultados

1. **Variedad visual — conseguida**: 1) de pie en la orilla, cuerpo entero, de frente, sonriendo; 2) primer plano,
   mirando al horizonte; 3) sentada en un embarcadero, ángulo bajo, riendo y mirando a otro lado. Distancia perceptiva
   entre fotos 22-30 bits (antes de la corrección, la misma composición con 14-29).
2. **Fidelidad — parcial**: vestido rojo en las tres. Atardecer claro en 1 y 3; en la 2 es más bien un cielo de
   crepúsculo suave (rosa y azul), sin sol visible. La 3 **sustituye la arena por un embarcadero de madera** sobre el
   mar: el compositor, para variar, cambió el lugar pedido («en la playa»). Nuevo problema, detectado en esta prueba.
3. **Identidad — correcta**: la misma mujer (pelo castaño liso a los hombros, rasgos) en las tres.
4. **Control de edad — correcto**: `clearly_adult` con confianza alta en las tres; sin cambios en la protección.
5. **Coste real**: saldo 9,00140 → 8,87359 = **0,12780 USD** (3 × ≈0,0426), por debajo del tope de 0,15.
