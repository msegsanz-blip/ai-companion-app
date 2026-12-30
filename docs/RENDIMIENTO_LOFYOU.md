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

## Validación real en Preview (967c1d6, 30-12-2026)

**Prueba funcional del titular**, en Preview y en condiciones reales: carga más rápida, ya no aparece la conversación de
la pareja anterior y el indicador de carga dura mucho menos. Optimización validada funcionalmente.

**Región de las funciones: Fráncfort (fra1), confirmada.** La API de Vercel no es accesible desde aquí (token
rechazado, 403); la región se ha confirmado desde los registros de entrada de Supabase (solo datos agregados: centro de
datos de origen y organización de red, sin IPs ni contenido):

| Periodo | Peticiones del servidor (Vercel → Supabase) |
| --- | --- |
| 24 h antes del despliegue | 4.212 desde IAD (Washington, EE. UU.); ninguna desde Europa |
| Desde el despliegue (09:07-09:45 UTC) | 337 desde FRA (Fráncfort, DE); 4 desde IAD, todas a las 09:07:48: lecturas del catálogo (planes, precios, packs, ajustes) durante la compilación, que se hace en las máquinas de compilación de Vercel |

**Registros de Preview desde el despliegue** (09:07-09:55 UTC):
- Supabase API (edge): ninguna respuesta ≥ 400; todas 200/201/204/206.
- Postgres: solo mensajes informativos (tarea programada de correos y puntos de control); ningún ERROR, FATAL ni WARNING.
- Auth y Storage: ningún error ni aviso.
- Los registros de ejecución de las funciones de Vercel no se han podido leer (misma falta de acceso a la API de
  Vercel); conviene revisarlos en el panel (Deployments → este despliegue → Logs, filtro Error).

**Seguridad y aislamiento** (revisión del código cambiado + pruebas con Supabase simulado):
- Servidor: la conversación anticipada se lee con la sesión del usuario (RLS) y con filtro `user_id`; solo se devuelve si
  `listPartners` confirma que la pareja es suya y está activa; si no, se descarta. Las tablas que lee
  (`conversations`, `messages`, `characters`, `content_offers`, `media_items`) y el Storage (`media`) tienen RLS por
  `auth.uid()` en las migraciones. La única lectura con la clave de servicio es el catálogo público de planes
  (`id, name`). No se ha añadido ninguna caché; `/chat` se prerenderiza solo con el esqueleto, sin datos.
- Pruebas de aislamiento (7/7): otro usuario que pide la pareja de A recibe 404 sin nombre, mensajes ni ids de A; un
  id no válido no devuelve nada; una pareja propia no activa (conservada) no devuelve su conversación; dos parejas de la
  misma cuenta no mezclan mensajes.
- **Defecto encontrado (regresión de 967c1d6) — CORREGIDO después (ver «Corrección de la carrera de navegación»):** si se sale del chat antes de
  que termine de cargar, la carga que sigue en curso reescribe la dirección (`history.replaceState`, en `load()` de
  `src/app/chat/page.tsx`) aunque ya se esté en «Mis parejas»: la pantalla sigue en «Mis parejas» pero la dirección
  pasa a `/chat?p=<esa pareja>`, y al recargar se abre ese chat. En 1 de 3 intentos, salir y abrir enseguida otra
  pareja terminó en el chat de la primera. Siempre son parejas de la misma cuenta: no hay fuga entre usuarios. En la
  versión anterior (369c766) no ocurre. Corrección propuesta: en `load()`, no tocar la dirección ni
  `rememberPartner` si la vista está retirada (`retired()`) o la dirección ya no es la del chat que se cargó.

## Corrección de la carrera de navegación (autorizada)

- **Causa:** `load()` en `src/app/chat/page.tsx` aplicaba la respuesta de `/api/companion` aunque la persona ya hubiera
  salido de ese chat o elegido otra pareja: reescribía la dirección (`history.replaceState`), recordaba la pareja y,
  en algunos casos, la vista nueva acababa cargando la pareja abandonada.
- **Corrección:** cada carga comprueba tras cada espera que sigue siendo la vigente: la última de su vista, la vista
  no se ha retirado y la dirección sigue siendo la del chat de la pareja pedida. Si no, descarta la respuesta entera
  (no toca la dirección, no navega, no cambia el estado ni muestra errores). Al volver a esa pareja se carga de nuevo.
  Las optimizaciones anteriores se mantienen tal cual.
- **Pruebas de regresión nuevas:**
  - `tests/e2e/chat-navigation-race-e2e.js` (35 comprobaciones): retrasa `/api/companion` en el navegador para provocar
    siempre la carrera. Salir durante la carga (30, 200 y 560 ms; enlace y «Atrás» del navegador) y recargar; salir y
    abrir otra pareja (3 veces); cambiar rápido entre tres parejas; elegir otra desde el propio chat y salir; volver a
    la abandonada; salir y crear una pareja nueva. En todos, ningún fotograma con datos de otra pareja. Con la versión
    967c1d6 falla (8 fallos); con la corrección, 35/35 en 5 ejecuciones seguidas, con retrasos de 300, 700 y 1.500 ms y
    con 90 ms de latencia por consulta en el simulador.
  - `tests/e2e/partner-isolation-e2e.js` (7 comprobaciones): aislamiento entre usuarios y parejas en `/api/companion`.
- **Sin cambios de rendimiento:** `perf-navigation-e2e.js` 7/7 (3 ejecuciones), conversación visible ≈ 540 ms.

## Pendiente (no se ha cambiado)

- Cada petición a la API valida la sesión dos veces con Supabase Auth (en `proxy.ts` y en la ruta). Reducirlo es un
  cambio de autenticación: requiere autorización.
