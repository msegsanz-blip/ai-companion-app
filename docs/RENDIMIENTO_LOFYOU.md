# Rendimiento y fluidez de lofyou (auditoría y correcciones)

Rama `claude/kascai-diseno`, solo Preview. Sin cambios en planes, créditos, Stripe, memoria, multimedia ni autenticación.

## Cómo se mide

`tests/e2e/perf-navigation-e2e.js` (Supabase, Venice y Stripe simulados, sin coste; iPhone 13 en Chromium). Registra
lo visible en cada fotograma (requestAnimationFrame): qué pareja aparece en el chat, cuándo se ve el cuadro de texto
y el historial. `FAKE_LATENCY_MS=90` en el Supabase simulado reproduce la espera de red de una función en Washington
contra la base de datos de Fráncfort (cada consulta, ~90 ms).

```
FAKE_LATENCY_MS=90 <arrancar simuladores y app>
PORTRAIT=<retrato.webp> node tests/e2e/perf-navigation-e2e.js
```

## Problemas encontrados

1. **Pareja anterior visible al cambiar o crear pareja (≈ 0,75 s, unos 46 fotogramas).** Next 16 con Cache Components
   conserva las páginas ocultas (`<Activity>`) en lugar de desmontarlas; al entrar en `/chat?p=<otra>` se mostraba la
   misma instancia del chat, con el nombre, el retrato y los mensajes de la pareja anterior, hasta que llegaba la
   respuesta del servidor. Pasaba en Mis parejas → chat, al crear una pareja nueva y al volver con «Atrás».
2. **Consultas a la base de datos en cadena al abrir el chat.** `/api/companion` esperaba: sesión → (parejas ‖ tiempo)
   → nombre del plan → parejas → conversación → (mensajes ‖ audio) → bloqueos de fotos → tarjetas. Con ~90 ms por
   espera, cada eslabón suma.
3. **Región de las funciones.** No había región configurada (por defecto Vercel usa Washington, iad1) y Supabase está en
   Fráncfort (eu-central-1): cada consulta cruza el Atlántico. No se ha podido confirmar la región actual desde aquí
   (el token de la API de Vercel no es válido); el cambio se nota solo al desplegar.
4. **Carga escalonada del chat.** Mientras llegaba la conversación se veía una pantalla vacía con un indicador y luego
   aparecía todo de golpe; el saldo y el plan se pedían después de la conversación, no a la vez.

## Correcciones

- `src/app/chat/page.tsx`: al ocultarse, el chat queda invisible en el propio DOM; al volver a mostrarse sigue invisible
  hasta que la dirección confirma la pareja pedida. Si es la misma, reaparece al instante; si es otra, la vista anterior
  se retira sin dibujarse y se monta una nueva de cero (`key`), que no carga nada de la anterior. El cambio de pareja
  desde el propio chat actualiza la dirección al momento. Mientras llega la conversación se ve el esqueleto del chat
  (cabecera, zona de mensajes y pie, sin datos de ninguna pareja). Saldo y plan se piden a la vez que la conversación.
- `src/app/api/companion/route.ts` + `src/lib/server/store.ts`: la conversación pedida se lee a la vez que la lista de
  parejas (siempre con la sesión del usuario y RLS) y solo se devuelve si la lista confirma que es suya y activa; las
  cinco lecturas de la lista de parejas van juntas; audio y conversación, juntos; bloqueos y tarjetas, juntos.
- `vercel.json`: `regions: ["fra1"]` (Fráncfort, junto a Supabase). Es un archivo de la rama: afecta a Preview; si algún
  día se fusiona con `main`, afectaría también a Producción (decisión aparte).

## Resultados (simulado, 90 ms por consulta, mediana de 5 aperturas)

| Medida | Antes | Después |
| --- | --- | --- |
| Fotogramas con datos de otra pareja al abrir un chat | 40-47 por apertura (≈ 0,75 s) | 0 (en 8 ejecuciones seguidas, 48 aperturas y 8 creaciones) |
| Crear pareja → chat nuevo: fotogramas con la anterior | sí, hasta que llegaba la nueva | 0 |
| Clic en «Chatear» → conversación visible | ≈ 835 ms | ≈ 540 ms (−35 %) |
| Crear → conversación de la nueva visible | ≈ 1.320 ms | ≈ 1.015 ms (−23 %) |
| Primer fotograma del chat tras el clic | ≈ 70 ms (con la pareja anterior) | ≈ 70 ms (esqueleto neutro) |
| Volver a «Mis parejas» | ≈ 60 ms | ≈ 60 ms |

Con la función en Fráncfort, cada espera de red baja de ~90 ms a unos pocos ms: la mejora real en Preview debería ser
mayor que la simulada, pero hay que medirla allí.

## Pendiente (no se ha cambiado)

- Cada petición a la API valida la sesión dos veces con Supabase Auth (en `proxy.ts` y en la ruta). Reducirlo es un
  cambio de autenticación: requiere autorización.
