# Pruebas REALES de fotos del chat — 2027-01-02

Autorizadas por el titular (tope 0,45 USD). App local (compilación de producción) contra **Venice real** y **Supabase
simulado**: sin usuarios, conversaciones ni datos reales; Producción sin tocar. Retrato ficticio generado el 2027-01-01
(adulta ficticia, 31 años). Modelos sin cambios: escena y control de edad `qwen3-6-35b-a3b`, foto `seedream-v5-5-edit`,
transcripción de Venice. Guion: `tests/e2e/photo-audit-real.js`.

- **Antes** = código `ccc4b66` (prompt anterior). **Después** = `707cafb` (escena primero, todas las personas adultas,
  compositor sin arrastre, freno a duplicados).
- Peticiones por el chat (intención → foto), como un usuario; la 3.ª de «Después» es una **nota de voz** sintetizada
  con la misma frase que la 1.ª y la 2.ª.

![Antes: retrato y fotos](tira-antes.jpg)

![Después: retrato y fotos](tira-despues.jpg)

| Prueba | Petición | Imagen | HTTP | Control de edad | Generaciones | Coste (saldo) USD |
| --- | --- | --- | --- | --- | --- | --- |
| Antes 1 | Playa al atardecer, vestido rojo (escrito) | ![](antes-1-text0.jpg) | 200 | adult (clearly_adult, high) | 1 | 0.0425 |
| Antes 2 | Cocina, pasta, delantal | ![](antes-2-text1.jpg) | 200 | adult (clearly_adult, high) | 1 | 0.0426 |
| Antes 3 | Bar, cócteles, dos amigas | ![](antes-3-text3.jpg) | 200 | adult (clearly_adult, high) | 1 | 0.0426 |
| Después 1 | Playa al atardecer, vestido rojo (escrito) | ![](despues-1-text0.jpg) | 200 | adult (clearly_adult, high) | 1 | 0.0426 |
| Después 2 | Playa al atardecer, vestido rojo (escrito) | ![](despues-2-text0.jpg) | 200 | adult (clearly_adult, high) | 1 | 0.0426 |
| Después 3 | Playa al atardecer, vestido rojo (nota de voz) | ![](despues-3-voice0.jpg) | 200 | adult (clearly_adult, high) | 1 | 0.0432 |
| Después 4 | Cocina, pasta, delantal | ![](despues-4-text1.jpg) | 200 | adult (clearly_adult, high) | 1 | 0.0426 |
| Después 5 | Bar, cócteles, dos amigas | ![](despues-5-text3.jpg) | 200 | adult (clearly_adult, high) | 1 | 0.0427 |

Referencia (retrato): ![](retrato.jpg)

## Escenas compuestas

- **Antes 1** (text:0): petición «Hola cariño, ¿me mandas una foto tuya en la playa al atardecer con un vestido rojo?» → escena: The woman stands on a sandy beach at sunset, wearing a flowing red dress that catches the warm golden light. She faces the camera with a relaxed posture, the ocean waves gently rolling in the background. The framing is a medium shot, capturing her from the waist up, with soft, natural lighting highlighting the serene coastal atmosphere.
- **Antes 2** (text:1): petición «Mándame una foto tuya en la cocina cocinando pasta con un delantal» → escena: The woman stands in a cozy kitchen, stirring a pot of pasta on the stove. She wears a floral apron over her clothes. The setting is warm and domestic, with soft indoor lighting. The framing is a medium shot, capturing her from the waist up as she focuses on cooking, with kitchen shelves and utensils visible in the background.
- **Antes 3** (text:3): petición «Mándame una foto tuya en un bar tomando cócteles con dos amigas» → escena: The woman stands at a dimly lit bar counter, holding a colorful cocktail. She is flanked by two female friends, also holding drinks, creating a lively social atmosphere. She wears a stylish black evening dress. The background features blurred bar shelves and ambient neon lights. The framing is a medium shot, capturing the group from the waist up, with warm, moody lighting enhancing the nightlife vibe.
- **Después 1** (text:0): petición «Hola cariño, ¿me mandas una foto tuya en la playa al atardecer con un vestido rojo?» → escena: The woman stands on a sandy beach at sunset, wearing a flowing red dress that catches the warm golden light. The sky is painted in hues of orange and pink. She faces the camera with a relaxed posture, the ocean waves gently rolling in the background. The framing is a medium shot, capturing her from the waist up, with soft, natural lighting highlighting the serene coastal atmosphere.
- **Después 2** (text:0): petición «Hola cariño, ¿me mandas una foto tuya en la playa al atardecer con un vestido rojo?» → escena: The woman stands on a sandy beach at sunset, wearing a flowing red dress that catches the warm golden light. The sky is painted in hues of orange and pink. She faces the camera with a relaxed posture, the ocean waves gently rolling in the background. The framing is a medium shot, capturing her from the waist up, with soft, natural lighting highlighting the serene coastal atmosphere.
- **Después 3** (voice:0): petición «Hola cariño, ¿me mandas una foto tuya en la playa al atardecer con un vestido rojo?» → escena: The woman stands on a sandy beach at sunset, wearing a flowing red dress that catches the warm golden light. The sky is painted in hues of orange and pink. She faces the camera with a relaxed posture, the ocean waves gently rolling in the background. The framing is a medium shot, capturing her from the waist up, with soft, natural lighting highlighting the serene coastal atmosphere.
- **Después 4** (text:1): petición «Mándame una foto tuya en la cocina cocinando pasta con un delantal» → escena: The woman stands in a cozy kitchen, stirring a pot of pasta on the stove. She wears a floral apron over casual home clothes. Steam rises gently from the pot. The framing is a medium shot, capturing her from the waist up as she focuses on cooking. Warm indoor lighting illuminates the scene, highlighting the domestic atmosphere.
- **Después 5** (text:3): petición «Mándame una foto tuya en un bar tomando cócteles con dos amigas» → escena: The woman stands at a dimly lit bar counter, holding a cocktail glass. She is accompanied by two adult female friends, also holding drinks, engaged in lively conversation. The setting features dark wood paneling and soft ambient lighting. The framing is a medium shot, capturing the group from the waist up, highlighting their relaxed social interaction in the cozy bar atmosphere.

## Prompt enviado al generador (playa)

```
ANTES:
Create a new realistic photograph of the SAME person shown in the reference image. Keep their identity exactly: same face and facial features, skin tone, eye colour, hair colour and hairstyle, and body type. They look 31 years old, clearly adult. Their physical description, for anything not visible in the reference: Mujer de pelo castaño liso por los hombros, ojos marrones y sonrisa cálida. Clothing and state of dress come only from the new photo's scene, not from the reference image or the description above; if the scene does not mention clothing, they wear an outfit that suits the scene. New photo: The woman stands on a sandy beach at sunset, wearing a flowing red dress that catches the warm golden light. She faces the camera with a relaxed posture, the ocean waves gently rolling in the background. The framing is a medium shot, capturing her from the waist up, with soft, natural lighting highlighting the serene coastal atmosphere.. Photorealistic, natural lighting, candid everyday photo. Output only the photograph itself, filling the whole image: no phone, device mockup, screen, border or frame around it. The person is a consenting adult who looks 31 years old, with a clearly adult face and body; a fictional person who does not resemble any real individual.

DESPUES:
New photo: The woman stands on a sandy beach at sunset, wearing a flowing red dress that catches the warm golden light. The sky is painted in hues of orange and pink. She faces the camera with a relaxed posture, the ocean waves gently rolling in the background. The framing is a medium shot, capturing her from the waist up, with soft, natural lighting highlighting the serene coastal atmosphere.. Realistic photograph of the SAME person shown in the reference image. They look 31 years old, clearly adult. Use the reference image ONLY for the person's identity (face and facial features, skin tone, eye colour, hair colour and hairstyle, body type). Do not copy or reuse its pose, background, setting, clothing, framing, camera angle or lighting: compose a completely new photo that clearly shows the requested scene. Their physical description, for anything not visible in the reference: Mujer de pelo castaño liso por los hombros, ojos marrones y sonrisa cálida. Clothing and state of dress come only from the new photo's scene, not from the reference image or the description above; if the scene does not mention clothing, they wear an outfit that suits the scene. Photorealistic, natural lighting, candid everyday photo. Output only the photograph itself, filling the whole image: no phone, device mockup, screen, border or frame around it. The person is a consenting adult who looks 31 years old, with a clearly adult face and body; a fictional person who does not resemble any real individual. Everyone in the image is a clearly adult person with an adult face and body; there are no children, teenagers or minors anywhere in the image, including the background. Unless the scene asks for other people, the person is alone in the photo.
```

## Resultados

1. **Fidelidad**: las 8 fotos muestran lo pedido (playa al atardecer con vestido rojo; cocina removiendo pasta con
   delantal; bar con cócteles y exactamente dos amigas adultas). Sin errores.
2. **Repeticiones — reproducido**: las tres peticiones iguales de la playa («Después» 1-3) dieron tres fotos de la
   MISMA composición (plano medio de frente, mismo atardecer y vestido) con variaciones menores. Distancia perceptiva
   entre ellas: 29, 27 y 14 bits (retrato frente a foto: 32). El freno a duplicados no actuó (umbral 6), como estaba
   previsto: no son copias. **Causa verificada**: el compositor devolvió el texto de escena **idéntico** las tres veces
   y, por tanto, el prompt fue idéntico; solo varía el azar del generador. Es un fallo de la aplicación (compositor),
   no del proveedor. Pendiente de corregir, con la propuesta presentada al titular.
3. **Consistencia**: misma identidad facial en todas; ninguna arrastra pose, ropa o escenario anteriores (la cocina
   tras la playa no conserva nada de la playa) y ninguna copia el retrato. Antes y después se comportan igual en esta
   muestra: la «copia del retrato» no apareció con este retrato.
4. **Audio frente a texto**: la nota de voz se transcribió exactamente como el texto; la petición, la escena y el prompt
   fueron **idénticos** a los de la versión escrita y la foto se generó (200). El error que se vio por voz no se ha
   reproducido.
5. **Control de edad**: intacto; se ejecutó en las 8 fotos (`clearly_adult`, confianza alta). El caso `3472ab55` no se
   ha reproducido ni consultado (sin acceso a los registros).

**Coste real**: saldo de Venice 9,34738 → 9,00140 = **0,34598 USD** (incluye la nota de voz sintetizada). Por foto,
≈ 0,0425 USD (generación, escena, moderación, pie de foto y control de edad). La cuenta es compartida con Preview y
Producción, así que la cifra podría incluir algún uso ajeno, aunque cuadra con el coste medido por foto.
