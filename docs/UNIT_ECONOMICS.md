# Rentabilidad de Kascai (borrador)

Estado: **análisis inicial, pendiente de aprobación**. Ningún precio está activo (planes y packs en la base de datos con `active = false`).

## 1. Costes unitarios de proveedores (Venice, en USD)

| Operación | Modelo | Coste | Fuente |
| --- | --- | --- | --- |
| Retrato | `seedream-v5-5` | 0,026 $ | Precio por imagen medido en pruebas (nov. 2026) |
| Foto del chat | `seedream-v5-5-edit` | 0,026 $ | Ídem |
| Control de edad de cada imagen | `qwen3-6-35b-a3b` (visión) | ≈ 0,00018 $ | Medido (batería del 2-12-2026) |
| Moderación de texto | `qwen3-6-35b-a3b` | ≈ 0,000085 $ por consulta | Medido (batería de 19 consultas: 0,00161 $) |
| Vídeo 5 s 720p | `wan-2.6-flash-image-to-video` | 0,28 $ | `POST /video/quote` (2-12-2026 y 9-12-2026). **Medido 9-12-2026:** un vídeo real completo (plan, 2 moderaciones, texto del mensaje y vídeo) costó **0,28075 $** según el saldo de Venice |
| Nota de voz de la pareja | `tts-gemini-3-8-flash` (desde el 21-12-2026) | 56,25 $ / millón de caracteres | `/models` de Venice (2026-12-21): 150 caracteres ≈ 0,0084 $; 300 ≈ 0,0169 $. Antes: `tts-gemini-3-1-flash`, 187,50 $/M (retirado el 18-12-2026). Precios de Kascai sin cambios |
| Transcripción | `openai/whisper-large-v3` | 0,0001 $ / segundo | `/models` de Venice |
| Respuesta de chat | `gemma-4-uncensored` (retirado el 2026-12-01; lo sirve y factura `glm-5-3-flash-uncensored`, 0,165 $ / 0,55 $ por millón) | ≈ 0,0001 $ | Medición de las primeras pruebas con Gemma (pendiente de re-medir con GLM e historial largo) |

Coste completo estimado por unidad (incluye comprobaciones): **foto ≈ 0,027 $**, **vídeo ≈ 0,281 $**,
**nota de voz típica (150-250 caracteres) ≈ 0,03-0,05 $** (máximo permitido: 1.200 caracteres ≈ 0,23 $),
**mensaje de chat con memoria y moderación ≈ 0,0002 $** (cota alta).

## 2. Hipótesis (no son costes de proveedor; hay que confirmarlas)
- Tipo de cambio: **1 $ = 0,93 €** (actualizar con el tipo real).
- IVA: precios con IVA del 21 % (España); ingresos netos = precio / 1,21. Otros países de la UE: tipo local (OSS).
- Comisión de la pasarela: **desconocida** hasta elegir proveedor. Escenarios: 3 % (generalista) y **10 % (alto riesgo/adulto)**.
- No incluye almacenamiento (Supabase), Vercel, correo ni marketing: pendientes de plan contratado.

## 3. Usuario que agota todas sus prestaciones (escenario de comisión del 10 %)

| Concepto | Basic 9,99 € | Premium 19,99 € |
| --- | --- | --- |
| Ingreso neto de IVA | 8,26 € | 16,52 € |
| Comisión (10 % s/ precio) | −1,00 € | −2,00 € |
| Fotos incluidas | 30 × 0,027 $ = 0,81 $ | 60 × 0,027 $ = 1,62 $ |
| Notas de voz incluidas (≈0,047 $ c/u) | — | 30 → 1,41 $ |
| Vídeos incluidos | — | 5 × 0,281 $ = 1,41 $ |
| Chat intensivo (100 mensajes/día) | 0,60 $ | 0,60 $ |
| **Coste variable** | 1,41 $ ≈ 1,31 € | 5,04 $ ≈ 4,69 € |
| **Margen** | **≈ 5,95 € (72 %)** | **≈ 9,83 € (60 %)** |

Si el usuario pide siempre notas de voz del máximo de 1.200 caracteres: Premium +5,4 $ → margen ≈ 4,8 €. Sigue siendo positivo,
pero conviene limitar la longitud de la nota incluida (propuesta abajo).

## 4. Créditos (escenario de comisión del 10 %)

| Pack | Neto por crédito | Foto (1 cr.) | Nota de voz (1 cr.) | Vídeo 5 s (5 cr.) |
| --- | --- | --- | --- | --- |
| 10 € / 50 | 0,145 € | coste 0,025 € → margen 83 % | coste típico 0,044 € → 70 %; **máximo 0,21 € → pérdida** | 0,73 € vs 0,26 € → 64 % |
| 20 € / 110 | 0,132 € | 81 % | 67 %; máximo → pérdida | 61 % |
| 50 € / 300 | 0,121 € | 79 % | 64 %; máximo → pérdida | 57 % |

## 5. Usuario gratuito (coste de adquisición técnico)
Retrato 0,026 $ + 1 foto visible + 3 difuminadas (4 × 0,027 $) + 50 mensajes (≈0,01 $) ≈ **0,14 $ ≈ 0,13 €**,
**más 0,026 $ por cada retrato regenerado (hoy sin límite)**.

## 6. Propuestas que requieren aprobación del usuario
1. **Limitar la nota de voz a ~600 caracteres por crédito** (≈0,11 $) o cobrar 2 créditos por encima: evita pérdidas.
2. **Limitar los retratos gratuitos al crear la pareja** (p. ej. 5): hoy es un coste ilimitado por usuario gratuito.
3. Mantener 3 fotos difuminadas en la prueba (coste máximo 0,08 $ por cuenta): asumible.
4. Confirmar la comisión real de la pasarela elegida antes de activar precios.
