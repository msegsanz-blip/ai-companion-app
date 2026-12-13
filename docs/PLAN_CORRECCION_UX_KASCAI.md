# Plan de corrección UX/UI y funcional de Kascai (para aprobación)

Base: `docs/AUDITORIA_UX_UI_FUNCIONAL_KASCAI.md` (46 hallazgos; commit local `955817e`). Estado: **propuesta, sin implementar**.

## Reglas del plan

- Se conserva la identidad visual actual (paleta crema/vino, Inter, tarjetas redondeadas, botones en píldora, iconos lineales). No hay rediseño: se corrigen piezas y se unifican patrones existentes.
- Ningún paso nuevo para el usuario. El objetivo es quitar pasos, textos y avisos sobrantes.
- Cada fase se implementa y verifica en local con los simuladores (`tests/fakes/`), sin Venice de pago, sin Supabase real y sin Preview. Al final de cada fase: `npm test`, `npx tsc --noEmit`, `npx eslint src`, `npm run build`, la batería visual de la auditoría (6 resoluciones + horizontal, axe) y un commit local. Publicar en Preview requiere una aprobación aparte.
- Notación:
  - **[D]**: defecto confirmado en la auditoría.
  - **[R]**: riesgo, probable pero no reproducible aquí.
  - **[M]**: mejora opcional; puede quedarse fuera sin bloquear el lanzamiento.
  - Complejidad: **S** (< 1 h), **M** (½–1 día), **L** (> 1 día).

---

## Decisión sobre la verificación de edad (punto 2 de tus instrucciones)

**Decisión registrada.** Para el lanzamiento no se contrata ni integra un proveedor externo. Se mantienen:

1. La declaración de mayoría de edad con fecha de nacimiento.
2. La aceptación expresa de condiciones, registrada con versión en `legal_acceptances`.
3. El bloqueo de menores (cookie `age_blocked` de un año + `/bloqueado`).

**La autodeclaración no es una verificación efectiva de edad.** Tampoco se presentará así ni en la interfaz ni en los textos legales. En la base de datos ya consta como `age_verification_method = 'self_declaration'` (`src/lib/auth/post-login.ts:13`), que es lo correcto.

**Cambios previstos (fase 1, sin proveedor):**

- **Retirar el texto provisional.** Quitar «Verificación provisional… se usará un proveedor certificado» (`verificar-edad/page.tsx`) y el comentario equivalente de `api/verificar-edad/route.ts`, que pasa a describir la decisión actual.
- **Separar declaración y condiciones** para no pedir dos veces lo mismo:
  - Puerta de edad: «Tengo 18 años o más» (con la fecha) y la casilla de normas de contenido, que enlaza a la política de contenido adulto.
  - Términos y privacidad: se aceptan **una sola vez** en `/acceder`, con enlaces, que es donde se registra la versión aceptada. Hoy se piden en las dos pantallas y la de edad no enlaza (UX-002).
  - *Alternativa si prefieres mantener los términos en la puerta de edad:* añadir los enlaces y quitar la casilla de `/acceder`.
- **Fecha de nacimiento sin selector nativo** (UX-030): tres campos día/mes/año (selectores grandes de 48 px, año descendente desde el actual − 18) con validación inmediata («Introduce una fecha válida»). Funciona igual en iOS, Android y escritorio y elimina el problema del formato «mm/dd/yyyy».
- **Bloqueo coherente** (UX-039): si existe `age_blocked`, `/verificar-edad` muestra directamente el estado de `/bloqueado` en lugar de un formulario que no sirve.
- **Microcopy** más corto y claro; el botón «Entrar» pasa a «Continuar».

**Requisitos legales pendientes (a confirmar con asesoría; no se contrata ni implementa nada):**

| # | Requisito | Por qué importa | Estado |
| --- | --- | --- | --- |
| L-1 | Valoración jurídica de lanzar contenido para adultos con autodeclaración | Los marcos europeos y nacionales de protección de menores tienden a exigir verificación efectiva para contenido adulto. Debe quedar documentado el riesgo asumido y su revisión. | Pendiente (asesoría) |
| L-2 | Términos de uso, política de privacidad, política de cookies, aviso legal (LSSI-CE art. 10) y política de contenido adulto definitivos | Son los textos que el usuario acepta (UX-001). | Pendiente (`docs/LEGAL_CHECKLIST.md`, B-6) |
| L-3 | Condiciones de contratación: suscripción, renovación, cancelación, créditos, desistimiento en contenido digital y reembolsos | Vendemos con Stripe; la información precontractual y el desistimiento deben figurar antes del pago. | Pendiente |
| L-4 | Versión legal definitiva | Hoy `LEGAL_VERSION = "2026-12-borrador"`. Al publicar los textos hay que cambiar la versión y **volver a pedir la aceptación** a quien aceptó el borrador. | Pendiente (decisión) |
| L-5 | Transparencia de IA | Dejar claro que la pareja es una IA. La landing y la puerta de edad ya lo dicen; confirmar el alcance exigible. | Revisar |
| L-6 | Requisitos de Stripe para contenido adulto | Stripe puede exigir controles adicionales a negocios de contenido para adultos; confirmar la elegibilidad de la cuenta antes de cobrar en LIVE. | Pendiente (comprobar con Stripe) |
| L-7 | Datos que se guardan de la declaración | Hoy no se guarda la fecha, solo el método y la marca de tiempo. Confirmar que basta como prueba de diligencia y que la política de privacidad lo describe. | Revisar |
| L-8 | Decisiones M-11 sobre la eliminación de cuenta (conservación de pagos, reembolsos) | Deben reflejarse en privacidad y en las condiciones de contratación. | Pendiente (`docs/BLOCKERS.md`) |

**UX-003** deja de ser «integrar proveedor» y pasa a ser «retirar el texto provisional + decisión documentada + L-1». La parte técnica sale del P0. El riesgo legal sigue abierto hasta que lo valore la asesoría, y se apuntará en `docs/BLOCKERS.md` y `docs/DECISIONS.md` al implementar.

---

## Resumen de fases

| Fase | Objetivo | Hallazgos | Defectos / mejoras | Compl. |
| --- | --- | --- | --- | --- |
| 1 | Legal, edad y consentimiento | UX-001, 002, 003, 030, 039 | 4 D + 1 D(código) | M (+ textos legales: externo) |
| 2 | Oferta coherente y conversión | UX-004, 005, 006, 007, 011, 032, 040, 042, 043 | 9 D + 1 M (mensajes sugeridos) | M |
| 3 | Chat móvil (cabecera, espacio, teclado, avisos) | UX-008, 009, 018, 033, 034, 045 | 5 D (009 con parte R: teclado real), 1 M | M |
| 4 | Créditos y multimedia (precio visible, modal propio, vídeo, voz) | UX-010, 012, 013, 017, 019 | 4 D, 1 R | M |
| 5 | Errores, carga, pagos y textos técnicos | UX-014, 015, 020, 021, 022, 023, 031, 038 | 8 D | M |
| 6 | Navegación común, formularios y accesibilidad | UX-016, 024, 025, 026, 027, 028, 029, 035, 036, 037, 041 | 9 D, 1 R, 1 M | M |
| 7 | Pulido opcional y preparación de lanzamiento | UX-044, 046 + mejoras M | M | S–M |
| 8 | Validación en dispositivos reales y Preview | Todo lo NO PROBADO | — | M (con tu participación) |

**Orden:** 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8.
- Las fases 1 y 2 tocan sobre todo textos y la landing, así que son de bajo riesgo y desbloquean el lanzamiento.
- Las fases 3 y 4 tocan `chat/page.tsx` (1158 líneas) y conviene hacerlas seguidas, extrayendo componentes.
- La fase 6 introduce la cabecera común y se hace después para no mezclar cambios de navegación con los del chat.

---

## Fase 1 · Legal, edad y consentimiento (P0)

**Incidencias**
- [D] UX-001: textos legales vacíos.
- [D] UX-002: el consentimiento de edad no tiene enlaces.
- [D] UX-003: texto «provisional» (ver la decisión anterior).
- [D] UX-030: fecha nativa.
- [D] UX-039: puerta de edad accesible tras el bloqueo.

**Archivos**
- `src/app/verificar-edad/page.tsx` y `src/app/api/verificar-edad/route.ts` (solo comentario y mensajes; la lógica de edad no cambia).
- `src/proxy.ts` (redirigir de `/verificar-edad` a `/bloqueado` si hay `age_blocked`).
- `src/app/acceder/access-form.tsx` (texto de la casilla única de condiciones).
- `src/app/legal/[doc]/page.tsx` (plantilla de documento: índice, fecha de versión, «Volver»). Solo **estructura**, sin inventar contenido legal.
- `src/lib/auth/config.ts` (`LEGAL_VERSION`, cuando haya textos).
- Pie común con enlaces legales en la landing, `/acceder`, `/planes` y `/cuenta`.

**Solución**
- Lo descrito en la sección de la decisión sobre la edad.
- La plantilla legal queda lista para pegar los textos. Mientras no existan, el bloqueo de lanzamiento se mantiene: el checklist preproducción no puede marcarse.
- En `/planes`, una línea junto al botón de compra: «Al suscribirte aceptas las condiciones de contratación», con enlace.

**Riesgos de regresión**
- Romper la cookie de edad, el parámetro `next` o el bloqueo de menores.
- Que el registro deje de guardar `legal_acceptances`.
- Que Google OAuth pierda la cookie `kascai_terms`.

**Pruebas**
- Unitaria: cálculo de edad con los tres campos (29 de febrero, justo 18 años hoy, 17 años y 364 días).
- E2E con simulador: adulto → `next`; menor → `/bloqueado` y persistencia; con `age_blocked`, `/verificar-edad` → bloqueado.
- `auth-e2e.js`: la aceptación se registra con versión.
- Visual en 320–1440 y axe (casillas y selectores con etiqueta).

**Decisiones pendientes**
- (a) ¿Términos y privacidad solo en `/acceder` (recomendado) o también en la puerta de edad?
- (b) ¿Mantener la fecha de nacimiento (recomendado: permite bloquear menores) o solo una casilla «Tengo 18+»?
- (c) L-1 a L-8.

---

## Fase 2 · Oferta coherente y conversión (P1)

**Incidencias**
- [D] UX-004: la landing dice que no hay pagos.
- [D] UX-005: «escúchala».
- [D] UX-006: «memoria completa» solo en planes de pago.
- [D] UX-007: «Comprar créditos» en el límite de chat.
- [D] UX-011: sin contador de prueba.
- [D] UX-032: precios escritos a mano.
- [D] UX-040: compositor activo tras el límite.
- [D] UX-042: «Más elegido».
- [D] UX-043: botón de voz muerto.
- [M] Mensajes sugeridos para el primer mensaje del chat.

**Archivos**
- `src/app/page.tsx`, `src/lib/kascai/content.ts`.
- Lectura pública del catálogo, reutilizando la lógica de `src/lib/server/billing.ts` (planes, packs y tarifas activos, sin datos de usuario).
- `src/app/crear/page.tsx`.
- `src/app/chat/page.tsx` (paywall y compositor).
- `/api/billing/summary` o `/api/companion` (exponer el uso de la prueba ya calculado en el servidor).
- `src/app/planes/page.tsx` (bloque «Tu prueba»).

**Solución**
- **Landing:**
  - Las tarjetas de planes salen del catálogo de la base de datos, con renderizado en servidor y caché, y con `content.ts` como respaldo solo si falla la lectura.
  - Los CTA pasan a ser «Empezar gratis», «Elegir Basic» y «Elegir Premium», y llevan a registro y luego a `/planes`.
  - FAQ actualizada: ni «muy pronto» ni «pagos no disponibles».
  - La memoria aparece como una característica común a todos los planes.
  - Se elimina «Más elegido» o se cambia por «Recomendado».
- **Voz:**
  - Recomendado: ocultar el botón de escucha y cambiar el texto a «Le asignamos una voz y podrás cambiarla en Mis parejas».
  - Opcional: activar la muestra de voz, que requiere TTS y por tanto coste; queda como decisión.
- **Paywall según el motivo:**
  - `trial_limit` / `plan_limit`: «Has usado tus 50 mensajes de prueba» con un único CTA «Ver planes», más una línea con lo que incluye Basic.
  - Contenido: precio en créditos y «Comprar créditos».
  - El compositor pasa a modo «límite alcanzado»: deshabilitado, con el CTA dentro.
- **Contador de la prueba:** chip discreto bajo la cabecera del chat, que aparece a partir del 80 % («Te quedan 9 mensajes de prueba»). En `/planes`, una tarjeta «Tu prueba: 41/50 mensajes · foto gratis usada».

**Riesgos de regresión**
- La landing se vuelve dinámica, con riesgo de mayor latencia o de error si falla la base de datos: necesita caché y respaldo.
- Que los datos de uso de la prueba no cuadren con lo que impone el servidor (deben salir de la misma función).
- Que el compositor quede bloqueado cuando no debe; por ejemplo, tras comprar un plan sin recargar.

**Pruebas**
- Unitaria: selección del paywall por motivo.
- E2E con simulador: límite de prueba → solo «Ver planes» y compositor bloqueado. Tras activar un plan con el simulador, el compositor vuelve a funcionar.
- Landing con el catálogo del simulador y con el catálogo caído (respaldo).
- Comparación automática de precios entre la landing y `/planes`.

**Decisiones pendientes**
- (d) ¿Muestra de voz real o solo texto (recomendado para el lanzamiento)?
- (e) ¿«Recomendado» en Basic o sin insignia?
- (f) Umbral del contador (80 % propuesto) y si se muestra siempre en `/planes`.
- (g) Texto de beneficios por plan, a partir de los datos definidos en la base de datos, sin inventar ventajas.

---

## Fase 3 · Chat móvil: cabecera, espacio y teclado (P1)

**Incidencias**
- [D] UX-008: nombre truncado a 320 px.
- [D] UX-009: espacio útil mínimo (con un [R] para el teclado real).
- [D] UX-018: avisos apilados.
- [D] UX-033: el panel no se cierra con Escape ni tocando fuera.
- [D] UX-034: corazón ambiguo.
- [M] UX-045: «en línea».

**Archivos**
- `src/app/chat/page.tsx`. Se aprovecha para extraer `ChatHeader`, `ChatNotices`, `Composer` e `InfoSheet` a `src/components/kascai/chat/`, sin cambiar la lógica.
- `src/app/layout.tsx` (`viewport.interactiveWidget`).
- `src/app/globals.css`.

**Solución**
- **Cabecera:**
  - Por debajo de 360 px: retrato de 36 px; el nombre ocupa el espacio flexible con prioridad.
  - «Cambiar de pareja» sale de la cabecera y pasa a tocar el nombre o el retrato, con una flecha ⌄ que abre la lista (patrón habitual de las apps de mensajería).
  - Información y cuenta quedan como iconos de 44 px sin borde.
  - Resultado esperado a 320: «Martina» completo, más el estado.
- **Estado:** «en línea» → «IA · disponible», o se elimina (decisión).
- **Espacio útil:**
  - Compositor de 132 px como máximo → 96 px (≈ 4 líneas) cuando la altura de la ventana es menor de 700 px.
  - Los chips «Pedir foto / vídeo» se ocultan mientras el compositor tiene foco o texto.
  - **Un solo aviso visible** con cola y prioridad (error > paywall > oferta), con cierre por toque y tiempo, en lugar de tres bloques apilados.
- **Teclado:**
  - `interactiveWidget: "resizes-content"` en `viewport`, para que Chrome Android redimensione en vez de superponer.
  - En iOS, ajustar la altura del contenedor con `visualViewport` (resize/scroll) y desplazar al último mensaje al abrir el teclado.
  - Mantener el textarea a 16 px.
- **Panel de información:**
  - Hoja inferior en móvil y lateral en escritorio.
  - Se cierra con Escape, tocando fuera o al enviar.
  - El foco vuelve al botón que la abrió.
  - En horizontal ocupa como máximo el 60 % de la altura.

**Riesgos de regresión**
- Rotura del desplazamiento automático al último mensaje.
- Saltos de diseño al abrir el teclado.
- Pérdida del foco del compositor.
- Regresiones en el envío simultáneo ya corregido (C-9).
- Los avisos de «Reintentar», sin conexión y ocupado no deben perderse en la cola.

**Pruebas**
- Batería visual del chat en 320×568, 375×667, 390×844, 430×932, 568×320, 844×390, 768 y 1440: nombre sin recortar y área de mensajes de al menos el 45 % de la altura con un aviso activo.
- E2E existentes: `partner-switch-e2e.js`, `multi-partner-e2e.js`, `locked-photo-e2e.js`, `voice-e2e2.js` (simulador).
- Prueba de teclado: **solo en dispositivo real** (fase 8).

**Decisiones pendientes**
- (h) ¿Cambiar de pareja desde el nombre (recomendado) o mantener el botón con icono de intercambio?
- (i) ¿«en línea» → «IA · disponible» o sin estado?

---

## Fase 4 · Créditos y multimedia (P1–P2)

**Incidencias**
- [R] UX-010: `window.confirm`.
- [D] UX-012: foto bloqueada sin precio.
- [D] UX-013: plural.
- [D] UX-017: error de vídeo confuso.
- [D] UX-019: oferta de voz con 0 créditos.

**Archivos**
- `src/app/chat/page.tsx` (líneas 421 y 560 del `confirm`).
- Nuevo `src/components/kascai/confirm-sheet.tsx`, un diálogo propio con el estilo actual.
- `src/lib/server/billing.ts:146`.
- `src/components/kascai/chat/media.tsx`.

**Solución**
- **Diálogo propio** para todo gasto de créditos: «Desbloquear esta foto · 1 crédito · Saldo: 10 → 9», con «Usar 1 crédito» y «Cancelar».
  - Se cierra con Escape, mantiene el foco dentro y evita la doble pulsación (botón deshabilitado mientras se procesa).
  - Si el saldo es insuficiente, el mismo diálogo ofrece «Comprar créditos».
- **Precio visible:** «Desbloquear · 1 crédito» en la foto bloqueada. El chip «Pedir vídeo» indica el coste o, si falta una foto desbloqueada, «Pide primero una foto», en vez de fallar después.
- **Error de vídeo:** texto humano sin «⚠️» duplicado; la referencia pasa a un «Código de soporte» secundario (ver la fase 5).
- **Oferta de voz:**
  - Con 0 créditos: «Te has quedado sin notas de voz incluidas» + «Comprar créditos».
  - «Ahora no» se recuerda durante la sesión.
- **Plural** correcto según la cantidad.

**Riesgos de regresión**
- Doble cobro o desbloqueo sin confirmación, porque el flujo de reserva/consumo de créditos depende de la confirmación previa.
- El vídeo deja de poder pedirse en casos válidos.
- Diferencias entre el precio mostrado y el precio cobrado: el precio debe venir del servidor, nunca de una constante del cliente.

**Pruebas**
- E2E con simulador:
  - con 0, 1 y 10 créditos: cancelar no cobra; aceptar cobra una vez;
  - doble pulsación en «Usar crédito» → un solo cargo;
  - vídeo sin foto desbloqueada → aviso previo, sin llamada al servidor.
- `locked-photo-e2e.js`, `video-ui-test.js`, `voice-billing-e2e.js`.
- Unitaria del texto con plural.

**Decisiones pendientes**
- (j) ¿Mostrar el saldo de créditos en la cabecera del chat (recomendado: solo en el diálogo y en el menú de cuenta)?

---

## Fase 5 · Errores, carga, pagos y textos técnicos (P2)

**Incidencias**
- [D] UX-014: «fase/sistema/Venice/ref».
- [D] UX-015: «Venice ha difuminado».
- [D] UX-020: «Error 500» sin salida.
- [D] UX-021: 404 en inglés.
- [D] UX-022: «Pago recibido» con una sesión inválida.
- [D] UX-023: CTA de impago.
- [D] UX-031: una URL inexistente lleva a la puerta de edad.
- [D] UX-038: `/planes` vacío y sin reintento.

**Archivos**
- `src/lib/client/api.ts`: mensajes por código de estado; la referencia se separa del texto.
- `src/app/chat/page.tsx:37-51,1000-1011`.
- `src/app/crear/page.tsx:349`.
- Nuevo `src/app/not-found.tsx` y, opcionalmente, `src/app/error.tsx`.
- `src/proxy.ts`.
- `src/app/planes/page.tsx:80,90,176`.
- `src/app/parejas/page.tsx` (estado de error de carga).

**Solución**
- **Mensajes de error:**
  - Catálogo de mensajes humanos («No hemos podido cargar tus parejas. Revisa tu conexión e inténtalo de nuevo»).
  - La referencia va en una línea secundaria pequeña, «Código de soporte: 8ac6b5ad», y nunca dentro del texto principal.
  - Ningún nombre de proveedor ni «fase/sistema» ante el usuario; esos datos siguen en los registros del servidor.
- **Pantallas de error y vacío:**
  - Las pantallas de error de carga conservan la cabecera, «Reintentar» y «Volver al inicio».
  - 404 propia en español, con la marca y un CTA a inicio o al chat según la sesión.
  - `/planes`: estado vacío («Los planes no están disponibles ahora mismo») y reintento.
- **Vuelta de Stripe:**
  - Pagado → «Pago confirmado».
  - Pendiente → «Lo estamos confirmando…».
  - No encontrado o no pagado → «No hemos podido confirmar el pago. Si se ha cobrado, se reflejará en unos minutos», con un enlace de ayuda.
- **Impago:** CTA principal «Actualizar método de pago» (portal).
- **Proxy:** las rutas desconocidas muestran la 404 sin pasar por la puerta de edad. La 404 no tiene contenido adulto.

**Riesgos de regresión**
- Ocultar información útil para el soporte (la referencia debe seguir visible).
- La lógica de confirmación de pago (`/api/stripe/confirm`) no cambia; solo cambia su interpretación en la interfaz.
- El proxy no debe dejar pasar rutas privadas sin la edad declarada.

**Pruebas**
- Inyectar 401/403/404/429/500/red caída en `/api/*` con los simuladores y revisar el texto, el CTA y la navegación de cada pantalla.
- `pago=ok` con sesión pagada, pendiente o inexistente (simulador de Stripe o respuesta interceptada).
- `http-security-e2e.js` y las pruebas del proxy (rutas privadas siguen protegidas).
- Búsqueda automática en el HTML renderizado: ninguna aparición de «Venice», «fase:», «sistema:» o «Error 5».

**Decisiones pendientes**
- (k) ¿Hay un canal de soporte (correo) para mostrar junto al código? No se inventará: hace falta el dato.

---

## Fase 6 · Navegación común, formularios y accesibilidad (P2–P3)

**Incidencias**
- [D] UX-016: CTA a 320.
- [D] UX-024: «Generar» sin explicación.
- [D] UX-025: contraste del selector.
- [D] UX-026: contraste de «Activa».
- [R] UX-027: campos de 14 px.
- [D] UX-028: objetivos táctiles pequeños.
- [D] UX-029: navegación inconsistente.
- [D] UX-035: «Tu pareja IA».
- [D] UX-036: interruptor sin confirmación.
- [M] UX-037: «ELIMINAR».
- [D] UX-041: CTA largo.

**Archivos**
- Nuevo `src/components/kascai/app-header.tsx`, a partir de la cabecera de `/planes`.
- `src/app/{crear,parejas,planes,cuenta}/page.tsx`, `src/app/page.tsx`.
- `src/components/kascai/ui.tsx`.
- `src/app/globals.css`: tokens para éxito y acento; sustituir `emerald-*` y `accent-[…#c2410c]` por tokens.

**Solución**
- **Cabecera común** de la app: logo, «Chat · Parejas · Planes» y el menú de cuenta.
  - En móvil: logo + «Chat» + menú, con el resto dentro del menú.
  - Las acciones ya existentes no cambian de destino.
  - En `/crear` sin parejas no se muestra «Mis parejas».
- **Formularios:**
  - Todos los campos con `text-base` (16 px).
  - En `/crear`, ayuda bajo la descripción («Mínimo 10 caracteres · 4/600») y el motivo cuando «Generar» está deshabilitado.
  - El aviso «regenera el retrato» se mueve junto al botón de confirmar.
  - «ELIMINAR»: aceptar minúsculas o mostrar «Escribe ELIMINAR en mayúsculas».
- **Contraste y tacto:**
  - Placeholder del selector con `text-ink-soft`; insignia «Activa» con contraste ≥ 4,5:1.
  - Objetivos táctiles de al menos 44×44 en enlaces de cabecera, anclas, preguntas de la FAQ (toda la fila), pie, chips y «Ver planes».
- **Textos:**
  - CTA de cabecera de la landing con `whitespace-nowrap` («Empezar» por debajo de 360 px).
  - «Confirmar y empezar a hablar».
  - «Tus parejas».
  - El interruptor de voz con estado optimista y «Guardado» (o reversión con error).

**Riesgos de regresión**
- Cambios de altura en tarjetas y listas al aumentar los objetivos táctiles.
- La cabecera común no debe aparecer en el chat (tiene la suya) ni en la landing.
- Accesibilidad del menú (foco, Escape).

**Pruebas**
- Batería visual completa (6 resoluciones + horizontal).
- axe en todas las pantallas autenticadas (hoy solo se pasó en las públicas).
- Métrica de objetivos táctiles < 44 px igual a 0 en los CTA principales.
- E2E de creación, parejas, cuenta y eliminación de cuenta (`create-e2e.js`, `account-deletion-e2e.js`).

**Decisiones pendientes**
- (l) Elementos de la cabecera común en móvil (propuesta: Chat + menú).

---

## Fase 7 · Pulido opcional y preparación de lanzamiento (P3, mejoras)

| ID | Tipo | Propuesta |
| --- | --- | --- |
| UX-044 | [M] | `apple-touch-icon`, `manifest.webmanifest` e imagen OG (con la identidad actual). Decisión (m) sobre `robots: noindex` en producción. |
| UX-046 | [M] | Corregir y borrar recuerdos individuales, **en D2** (requiere tu autorización de D2; no forma parte de este plan). |
| — | [M] | Mensajes sugeridos en el primer chat (2–3 chips, p. ej. «Cuéntame de ti»). |
| — | [M] | Unificar las variantes de botón y de aviso en `ui.tsx` (eliminar estilos sueltos). |
| — | [M] | `src/app/error.tsx` global con marca para errores inesperados. |

---

## Fase 8 · Validación real (sin la cual no se cierra el lanzamiento)

1. **Preview** (con tu aprobación expresa): despliegue de la rama tras las fases 1–6 y pruebas reales controladas, sin Venice de pago salvo autorización con límite de gasto.
2. **Safari en iPhone y Chrome en Android reales** (lo haces tú o con un dispositivo disponible). Guion:
   - registro con correo real;
   - teclado en el chat (escribir, enviar, rotar);
   - zoom en los campos;
   - diálogo de créditos;
   - nota de voz;
   - Stripe Checkout TEST (tarjeta `4242…` y tarjeta rechazada);
   - portal de cliente: cancelar y actualizar la tarjeta;
   - borrado de cuenta.
3. **Stripe Checkout y portal en TEST** desde una red que permita `checkout.stripe.com`.
4. Repetir el checklist preproducción de la auditoría y actualizar `docs/AUDITORIA_UX_UI_FUNCIONAL_KASCAI.md` con PROBADO / NO PROBADO real.

---

## Asignación completa de los 46 hallazgos

| Fase | Hallazgos |
| --- | --- |
| 1 | UX-001 (P0), 002 (P0), 003 (P0 → decisión + L-1), 030 (P2), 039 (P3) |
| 2 | UX-004 (P1), 005 (P1), 006 (P1), 007 (P1), 011 (P1), 032 (P2), 040 (P3), 042 (P3), 043 (P3) |
| 3 | UX-008 (P1), 009 (P1), 018 (P2), 033 (P3), 034 (P3), 045 (P3) |
| 4 | UX-010 (P1), 012 (P2), 013 (P2), 017 (P2), 019 (P2) |
| 5 | UX-014 (P2), 015 (P2), 020 (P2), 021 (P2), 022 (P2), 023 (P2), 031 (P2), 038 (P3) |
| 6 | UX-016 (P2), 024 (P2), 025 (P2), 026 (P2), 027 (P2), 028 (P2), 029 (P2), 035 (P3), 036 (P3), 037 (P3), 041 (P3) |
| 7 | UX-044 (P3), 046 (P3, D2) |

Total: 3 P0, 8 P1, 21 P2 y 14 P3 = 46. Fases 1–6: 44 hallazgos. Fase 7: 2 mejoras opcionales (UX-044 y UX-046; esta última queda en D2).

## Decisiones pendientes (a–m) para aprobación

Criterio: lanzar pronto, con muy buena experiencia móvil, sin costes ni fricciones innecesarios y sin verificación externa de edad. «Coste» se refiere solo a costes nuevos de desarrollo o de servicio. No se estiman importes que no estén definidos.

| # | Decisión | Alternativas | Recomendación y razón | Impacto UX | Impacto en conversión | Coste |
| --- | --- | --- | --- | --- | --- | --- |
| a | Dónde se aceptan términos y privacidad | A1: solo en `/acceder`, con enlaces, versión registrada. A2: solo en la puerta de edad, con enlaces. A3: en ambas (como hoy, pero con enlaces). | **A1.** Una sola aceptación, en el momento de crear la cuenta, que es cuando se registra la versión en `legal_acceptances`. La puerta de edad se queda con la declaración +18 y las normas de contenido. | Elimina una casilla redundante y texto largo en la primera pantalla. | Positivo: menos lectura antes de ver el producto. | S, sin servicio nuevo |
| b | Fecha de nacimiento o solo casilla «Tengo 18+» | B1: fecha con tres selectores (día/mes/año). B2: solo casilla. B3: fecha nativa (actual). | **B1.** Permite bloquear menores de forma automática y deja una declaración más concreta (mejor diligencia que una casilla). Los selectores funcionan igual en iOS y Android. B2 es más rápida pero más débil ante L-1. | Tres toques más que la casilla, pero claros y sin teclado. | Neutro o ligeramente negativo frente a B2; asumible. | S |
| c | Textos legales (términos, privacidad, cookies, aviso legal, contenido adulto, contratación) | C1: redacción completa por abogado. C2: borradores preparados por el equipo (agente `kascai-compliance`, a partir de lo que hace la app) **y revisión obligatoria por abogado**. C3: plantillas genéricas sin revisión. | **C2.** Acelera y abarata la revisión porque el abogado parte de textos ajustados al funcionamiento real (datos, IA, créditos, borrado). C3 no es aceptable para contenido adulto con pagos. Requiere los datos de B-6 (razón social, NIF, domicilio, contacto). Bloquea la producción hasta tener la revisión. | Textos claros, con índice y resumen al inicio. | Indirecto: generan confianza en el registro y en el pago. | Honorarios de revisión (no los estimo); el borrador no tiene coste de servicio |
| d | Muestra de voz en `/crear` | D1: quitar el botón y corregir el texto. D2: muestras pregrabadas, una por voz del catálogo (10 voces), generadas una sola vez y servidas como archivos estáticos. D3: TTS en vivo por usuario. | **D1 para el lanzamiento; D2 justo después.** D1 cuesta cero y elimina la promesa falsa. D2 da la experiencia deseada con un coste único y pequeño (10 audios), que requiere tu autorización de Venice. D3 genera coste por usuario y espera: descartada. | D1: sin CTA muerto. D2: elegir voz con criterio. | D2 mejora la vinculación con la pareja; D1 no la empeora. | D1: 0. D2: generación única de 10 audios (requiere autorización). D3: variable |
| e | Insignia en el plan Basic | E1: «Recomendado». E2: ninguna. E3: «Más elegido» (actual). | **E1** si es una decisión comercial tuya. Orienta la elección sin afirmar datos que no tenemos. E3 se retira (sin datos que la respalden). | Ayuda a decidir rápido en móvil. | Positivo moderado. | 0 |
| f | Contador de la prueba gratuita | F1: en el chat desde el 80 % (quedan 10) y siempre en `/planes`. F2: siempre visible en el chat. F3: solo en `/planes`. | **F1.** Avisa con tiempo sin recordar el límite desde el primer mensaje. F2 genera ansiedad y ruido en pantallas pequeñas. F3 apenas se ve. | Evita el «muro» sorpresa del mensaje 50. | Positivo: la oferta llega cuando el usuario ya está implicado. | S–M, sin servicio nuevo (dato ya calculado en servidor) |
| g | Beneficios mostrados por plan | G1: solo los definidos en la base de datos (`plans`, `credit_packs`, `content_prices`) y redactados a partir de ellos. G2: textos de marketing escritos a mano (actual). | **G1.** Una sola fuente evita contradicciones landing/`/planes` (UX-004/006/032) y riesgos de publicidad engañosa. | Coherencia total entre pantallas. | Positivo: confianza en la compra. | M de desarrollo, 0 de servicio |
| h | Cambio de pareja en el chat | H1: tocar nombre o retrato (con ⌄) abre la lista. H2: botón con icono de intercambio. H3: corazón (actual). | **H1.** Patrón conocido de las apps de mensajería; libera espacio para el nombre a 320 px (UX-008). Requiere un indicio visual (⌄) para descubrirlo. El visor del retrato pasa a la hoja de información. | Cabecera limpia, nombre completo. | Neutro; favorece usar varias parejas (Premium). | S |
| i | Estado bajo el nombre | I1: «IA · disponible». I2: sin estado. I3: «en línea» (actual). | **I2 en móvil, I1 en tablet/escritorio.** «en línea» sugiere una persona real (transparencia de IA, L-5). En 320–430 px cada carácter cuenta; el aviso de IA ya está en la puerta de edad y en la información. | Más espacio y menos ambigüedad. | Neutro. | S |
| j | Saldo de créditos en el chat | J1: solo en el diálogo de gasto y en el menú de cuenta. J2: siempre en la cabecera. | **J1.** La cabecera del chat no tiene espacio en móvil y un saldo permanente distrae de la conversación. El diálogo muestra «Saldo 10 → 9» justo cuando importa. | Cabecera despejada; información en el momento útil. | Neutro o positivo: la compra se ofrece en el diálogo cuando falta saldo. | 0 |
| k | Correo de soporte | K1: `soporte@` del dominio comercial (B-8), con buzón propio. K2: correo personal o genérico temporal. K3: sin canal (solo código de error). | **K1.** Es el canal que deben citar los textos legales y Stripe. Mientras no haya dominio, se implementa con una variable de configuración (`NEXT_PUBLIC_SUPPORT_EMAIL`): si no está definida, no se muestra nada y solo aparece el código de soporte. Así el código queda listo sin inventar la dirección. K2 no da imagen profesional; K3 no es aceptable para cobrar. | Ayuda visible en errores y pagos. | Positivo: reduce el abandono tras un error de pago. | Buzón del dominio (según tu proveedor de correo, B-4/B-8) |
| l | Cabecera común en móvil | L1: logo + «Chat» + menú (Parejas, Planes, Cuenta, Cerrar sesión). L2: barra inferior de pestañas. L3: cabeceras distintas (actual). | **L1.** Coherente con la identidad actual y sin restar altura al chat, que es la pantalla principal. Una barra inferior (L2) compite con el compositor y el teclado. | Navegación predecible en todas las pantallas. | Positivo: «Planes» siempre a dos toques. | M |
| m | Indexación en buscadores | M1: indexar solo la landing y los legales; resto `noindex` y bloqueado en `robots.txt`. M2: `noindex` en todo (actual). | **M1 al publicar los textos legales y el dominio.** Sin indexación la adquisición depende solo de pago/redes. Las páginas privadas siguen fuera. Hasta entonces, M2. | Ninguno directo. | Positivo a medio plazo (tráfico orgánico). | S |

### Bloqueos externos relacionados (no son decisiones de diseño)

- **L-1:** valoración jurídica de lanzar con autodeclaración.
- **L-6 / B-5:** confirmación de Stripe para contenido adulto en LIVE.
- **B-4 / B-8:** correo transaccional y dominio.
- **B-6:** datos empresariales.

Sin ellos, el plan puede implementarse y probarse en local y en Preview, pero no publicarse en producción.
