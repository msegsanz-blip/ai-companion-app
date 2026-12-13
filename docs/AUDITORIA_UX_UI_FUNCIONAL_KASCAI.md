# Auditoría integral de diseño, UX/UI y funcionalidad de Kascai (preproducción)

Fecha: 13-12-2026 · Rama: `claude/kascai-diseno` (código `c89fe0c`) · Tipo: **solo auditoría, sin cambios en el código**.

## 0. Cómo se ha hecho y qué NO se ha probado

**Entorno.** App compilada (`next build` + `next start`) en local con **Supabase simulado** (`tests/fakes/fake-supabase.mjs`), **Venice simulado** (`tests/fakes/fake-venice-mod.mjs`: retratos, fotos, voz y transcripción falsos) y **Stripe en modo TEST** (solo API; la navegación a `checkout.stripe.com` se interceptó). No se ha tocado el Supabase real, ni la cuenta del propietario, ni Producción, ni Venice de pago.

**Herramientas.** Chromium (Playwright) con emulación móvil (táctil, `isMobile`), micrófono simulado, red desconectada, respuestas lentas (9 s) y errores 500 inyectados; `axe-core` 4 (WCAG 2.0/2.1 A y AA) en 390 y 1440; métricas automáticas por pantalla (desbordamiento horizontal, objetivos táctiles < 44 px, textos recortados, errores de consola). Scripts y capturas completas: `scratchpad/ux/` de la sesión (p1–p5); evidencias seleccionadas en `docs/auditoria-ux/`.

**Resoluciones.** 320×568, 375×667, 390×844, 430×932, 768×1024, 1440×900 y horizontal 568×320, 844×390, 932×430.

**NO PROBADO (no se afirma nada sobre ello):**

| Elemento | Motivo |
| --- | --- |
| Safari en iPhone real y WebKit | Solo hay Chromium en el entorno. Ningún resultado de Safari es real. |
| Chrome en Android real | Solo emulación de Chromium de escritorio. |
| Teclado virtual real (iOS/Android), autocompletado del código por SMS/correo, selector de fecha nativo móvil | No se puede emular con fidelidad. |
| Página alojada de Stripe Checkout y portal de cliente | `checkout.stripe.com` no está permitido en la red de esta sesión. |
| Calidad real de retratos, fotos, vídeos y voz de Venice | Se usaron simuladores (sin gasto). |
| Inicio de sesión con Google real y entrega real del correo con el código | Requieren servicios externos reales. |
| Lectores de pantalla (VoiceOver/TalkBack) | Solo `axe-core`. |
| Rendimiento real en red móvil (Lighthouse/Web Vitals) | Solo se simuló latencia en `/api/chat`. |

**Tipos de hallazgo.** *Confirmado*: reproducido en el navegador (con captura) o determinado sin ambigüedad por el código. *Riesgo*: probable, pero no reproducible aquí (p. ej., depende de Safari real). *Sugerencia*: mejora sin defecto.

---

## 1. Resumen ejecutivo

Kascai tiene una base visual sólida y coherente (paleta crema/vino, tipografía Inter, tarjetas redondeadas, botones en píldora), **no desborda horizontalmente en ninguna de las 9 resoluciones**, `axe-core` no encuentra violaciones en las páginas públicas y los flujos críticos resisten bien la doble pulsación (crear pareja, Intro repetido en el chat, «Suscribirme»), la falta de red (el texto no se pierde) y los límites del plan (mensajes claros en `/crear` y `/parejas`).

Los problemas que impiden ir a producción no son de maquetación sino de **cumplimiento y coherencia de la oferta**: los textos legales que el usuario acepta no existen, el consentimiento de edad no enlaza a ellos y la verificación de edad es una autodeclaración provisional. Además, la landing y las FAQ **prometen o niegan cosas que la app hace de otra forma** (pagos «no disponibles» mientras `/planes` vende con Stripe; «escúchala», cuando la escucha está desactivada; «memoria completa» solo en planes de pago, cuando la memoria es igual en todos).

En móvil, el **chat** es la pantalla más débil: a 320 px el nombre de la pareja queda en «M…», y el compositor, los avisos apilados y el panel de información pueden dejar la conversación en una franja mínima (crítico en horizontal y con teclado). En conversión, el aviso de límite de la prueba ofrece **«Comprar créditos», que no sirve para seguir chateando**, no hay contador de mensajes restantes, el precio de una foto bloqueada no se ve hasta pulsar, y el gasto de créditos se confirma con **diálogos nativos del navegador**.

**Recuento:** P0 = 3 · P1 = 8 · P2 = 21 · P3 = 14 (46 hallazgos: 38 confirmados, 5 riesgos, 3 sugerencias).

**Orden recomendado (resumen; detalle en §8):**
1. Bloqueantes legales y de edad (UX-001 a UX-003).
2. Coherencia de la oferta y conversión (UX-004 a UX-007 y UX-011).
3. Chat móvil (UX-008 a UX-010).
4. Estados de error, pagos y textos técnicos (P2).
5. Pulido visual y accesibilidad (P2–P3).

---

## 2. Inventario

### 2.1 Pantallas (rutas de página)

| Ruta | Acceso | Componentes / estados principales |
| --- | --- | --- |
| `/` (landing) | Público | Cabecera fija con anclas y CTA; héroe con `ChatPreview`; «Cómo funciona» (3 pasos), «Características» (6), «Planes» (3 tarjetas + Credits), FAQ (10 `details`), CTA final, pie legal. |
| `/verificar-edad` | Público | Fecha de nacimiento (`input date`), 2 casillas de consentimiento, «Entrar» / «Comprobando…», alerta de error, nota «verificación provisional». |
| `/bloqueado` | Público | Mensaje de acceso no disponible (sin acciones). |
| `/acceder` | Cookie de edad | Pasos: opciones (Google, Apple «próximamente», correo) → correo → código de 6 dígitos (reenvío con cuenta atrás, «Cambiar correo»). Avisos: sesión cerrada, cuenta eliminada, errores OAuth/términos. Modo sin Supabase: «Continuar sin cuenta». |
| `/crear` | Sesión | Formulario (nombre, edad 18–80, descripción ≤ 600, aviso de contenido), retrato (vacío/generando/listo/difuminado/desactualizado), voz asignada (escucha deshabilitada), «Confirmar y hablar con…». Estados: sin hueco (plan/cuenta), pareja existente (modo local). |
| `/chat` | Sesión | Cabecera (atrás, retrato → visor, nombre/estado, selector de pareja, información, cuenta); panel de información y recuerdos; mensajes (texto, foto, foto bloqueada con «Desbloquear», vídeo, nota de voz con transcripción, aviso de la app); escribiendo…; pie con avisos (paywall, oferta de voz, avisos 7 s), chips «Pedir foto/vídeo», adjuntar foto, compositor, grabación de voz (grabando/lista/enviar). |
| `/parejas` | Sesión | Resumen de límites, aviso de plan, elegir parejas activas (radio/checkbox), tarjetas (Activa/Bloqueada, Chatear, Editar, Eliminar), edición en línea (nombre, descripción, voz), eliminación con nombre escrito. |
| `/planes` | Sesión | Modo de prueba, saldo, plan actual (activo/impago/cancelado), suscripciones, packs de créditos, tarifas, movimientos; vuelta de Stripe (`?pago=ok|cancelado`). |
| `/cuenta` | Sesión | Datos de acceso, interruptor «Notas de voz con créditos», eliminación de cuenta (lista de efectos, casilla, escribir ELIMINAR). |
| `/legal/terminos`, `/legal/privacidad`, `/legal/cookies` | Público | Marcador «Documento en preparación». |
| 404 | — | Página por defecto de Next (inglés). |

Rutas de servidor auxiliares: `/auth/callback`, `/auth/continue` y 27 rutas `/api/*` (auth, companion, partners, chat, media, billing, stripe, account, status).

### 2.2 Componentes compartidos

`KascaiLogo`, `ButtonLink`/`btn` (primary, brand, ghost; md 44 px, lg 52 px), `SectionHeading`, `Pill`, `Icon`, `AccountMenu` (menú de cuenta), `ChatPreview`, `chat/media.tsx` (foto, vídeo, audio, visor).

### 2.3 Redirecciones verificadas (390×844)

| Sin cookie de edad | Con cookie de edad, sin sesión |
| --- | --- |
| `/crear`, `/chat`, `/parejas`, `/planes`, `/cuenta`, `/acceder` → `/verificar-edad?next=…` | → `/acceder?next=…` |
| `/no-existe` → `/verificar-edad?next=/no-existe` (UX-031) | `/no-existe` → 404 por defecto (UX-021) |
| `/`, `/legal/*`, `/bloqueado`, `/verificar-edad` → acceso directo | igual |

---

## 3. Matriz de pruebas

Leyenda: ✅ probado y correcto · ⚠️ probado con incidencias · 🔶 parcial (simulador o código) · ⛔ NO PROBADO.

| Flujo / estado | 320 | 375 | 390 | 430 | 768 | 1440 | Horiz. | Resultado |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Landing (anclas, FAQ, CTA) | ⚠️ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | CTA de cabecera en 2 líneas a 320 (UX-016); textos de oferta (UX-004–006) |
| Puerta de edad (vacío, menor, adulto, `next`) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | Menor → `/bloqueado`; adulto → `next`. Consentimiento sin enlaces (UX-002) |
| Acceso por correo (términos, inválido, código erróneo, reenvío, correcto) | ✅ | ✅ | ⚠️ | ✅ | ✅ | ✅ | ✅ | Errores claros; límite por IP correcto (429 «Espera un momento») |
| Google / Apple | ⛔ | | | | | | | Apple deshabilitado «próximamente»; Google real NO PROBADO |
| Crear pareja (validación, generar, desactualizado, doble confirmar) | ✅ | ✅ | ⚠️ | ✅ | ✅ | ✅ | ✅ (844) | 1 sola pareja con doble pulsación. Mínimo de 10 caracteres sin explicar (UX-024) |
| Límite de parejas (sin hueco) | | | ✅ | | | | | Mensaje y CTA correctos |
| Chat: texto, escribiendo, Intro doble, mensaje largo | ⚠️ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | Sin duplicados; cabecera y espacio útil (UX-008, UX-009) |
| Chat: primera foto gratis, foto bloqueada, desbloquear (0 y 10 créditos) | | | ⚠️ | | | | | Funciona; precio no visible y diálogo nativo (UX-012, UX-013) |
| Chat: vídeo (sin créditos / tras desbloquear) | | | ⚠️ | | | | | Error técnico confuso (UX-017); con créditos 🔶 (simulador) |
| Chat: nota de voz (grabar, detener, enviar, transcripción) | | | ✅🔶 | | | | | Micrófono simulado; oferta de voz con 0 créditos (UX-019) |
| Chat: adjuntar foto | | | ⛔ | | | | | El paso se interrumpió en el script; NO PROBADO en esta auditoría |
| Chat: sin conexión / lento 9 s / 500 / límite de prueba | | | ⚠️ | | | | | Texto conservado; «escribiendo…»; paywall con «Comprar créditos» (UX-007) |
| Chat: error de carga | | | ⚠️ | | | | | «Error 500» sin navegación (UX-020) |
| Mis parejas: ver, editar, eliminar (abrir), elegir activas | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — | Campos de 14 px (UX-027); insignia con poco contraste (UX-026) |
| Planes: gratis, activo, impago, cancelado (datos simulados) | ✅ | ✅ | ⚠️ | ✅ | ✅ | ✅ | — | CTA de impago (UX-023) |
| Planes: «Suscribirme» doble pulsación (checkout simulado) | | | ✅ | | | | | 1 sola petición, «Abriendo…» |
| Planes: vuelta `pago=cancelado` / `pago=ok` con sesión inválida | | | ⚠️ | | | | | «Pago recibido» con sesión inexistente (UX-022) |
| Stripe Checkout / portal (páginas alojadas) | ⛔ | | | | | | | Host no permitido |
| Cuenta: interruptor de voz, eliminar (abrir, cancelar, ELIMINAR, doble pulsación) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — | Cuenta eliminada → `/acceder?cuenta=eliminada` |
| Menú de cuenta | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — | Correo recortado con «…» (con `title`) |
| Legales | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | — | Marcadores vacíos (UX-001) |
| Safari iPhone / Chrome Android reales, teclado virtual | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ | — | ⛔ | NO PROBADO |

---

## 4. Hallazgos

Complejidad: **S** (< 1 h), **M** (½–1 día), **L** (> 1 día o requiere decisión de negocio/legal). Resolución «todas» = reproducido en las 6 resoluciones. Las evidencias están en `docs/auditoria-ux/`.

### P0 — Bloquean la producción

**UX-001 · P0 · Confirmado · Textos legales inexistentes que el usuario debe aceptar**
- Ruta: `/legal/terminos`, `/legal/privacidad`, `/legal/cookies` · todas las resoluciones.
- Pasos: abrir cualquiera de las tres → «Documento en preparación. Estará disponible antes del lanzamiento».
- Evidencia: `E03-legal-placeholder-390.jpg`.
- Causa: `src/app/legal/[doc]/page.tsx` es un marcador. Registro (`/acceder`) y puerta de edad exigen aceptar estos documentos.
- Solución: publicar los textos definitivos redactados por un profesional (términos, privacidad, cookies, aviso legal LSSI, condiciones de contratación y desistimiento de suscripciones/créditos) y versionarlos en las aceptaciones. *Complejidad: L (legal).*

**UX-002 · P0 · Confirmado · El consentimiento de la puerta de edad no enlaza a los documentos que se aceptan**
- Ruta: `/verificar-edad` · todas.
- Pasos: leer la primera casilla («…acepto los términos de uso y la política de privacidad») → 0 enlaces (comprobado por script).
- Evidencia: `E04-edad-consentimiento-sin-enlaces-390.jpg`.
- Causa: `src/app/verificar-edad/page.tsx` (texto plano en `Check`).
- Solución: enlazar términos y privacidad, como ya hace `/acceder`, o limitar esta casilla a la declaración de edad y dejar la aceptación legal en el registro. *Complejidad: S.*

**UX-003 · P0 · Confirmado · Verificación de edad provisional por autodeclaración**
- Ruta: `/verificar-edad`.
- Evidencia: el propio texto («Verificación provisional por autodeclaración. Antes del lanzamiento se usará un proveedor certificado»), visible al usuario.
- Causa: decisión pendiente (ya en `docs/BLOCKERS.md`).
- Solución: integrar el proveedor certificado y retirar el texto provisional. Un selector de fecha nativo tampoco es la forma recomendada (UX-030). *Complejidad: L.*

### P1 — Graves (conversión, confianza o uso principal)

**UX-004 · P1 · Confirmado · La landing dice que los pagos no existen mientras `/planes` vende**
- Ruta: `/` (#planes y FAQ) frente a `/planes` · todas.
- Pasos: landing → «Precios provisionales: los pagos todavía no están disponibles», botones «Próximamente» deshabilitados y FAQ «¿Cuándo podré contratar un plan? Muy pronto…». En `/planes`: «Suscribirme a Basic», packs de créditos y Stripe.
- Evidencia: `E02-landing-planes-pagos-no-disponibles-320.jpg`, `E21-planes-escritorio-1440.jpg`.
- Causa: `src/app/page.tsx:115,145` y `src/lib/kascai/content.ts:170`, que son contenido de una fase anterior.
- Solución: CTA de pago real en la landing («Empezar gratis» → registro → `/planes`) y FAQ actualizada. *Complejidad: S.*

**UX-005 · P1 · Confirmado · Promesa de «escuchar» la voz que la app no permite**
- Ruta: `/` (paso 2 y FAQ) y `/crear`.
- Pasos: la landing dice «Escúchala y cámbiala cuando quieras» y «puedes escucharla». En `/crear`, el botón «Escuchar su voz» está deshabilitado («próximamente»).
- Evidencia: `content.ts:13,154`; `crear/page.tsx:342`; captura `p2-crear-retrato` (scratchpad).
- Solución: activar la muestra de voz (ya hay TTS) o corregir el texto («Podrás cambiarla en Mis parejas»). *Complejidad: S (texto) / M (muestra).*

**UX-006 · P1 · Confirmado · «Memoria completa» solo en planes de pago, contra la decisión aprobada**
- Ruta: `/` #planes.
- Pasos: Basic y Premium muestran «Memoria completa de vuestras conversaciones» y la prueba gratuita no; la decisión de D1 es «memoria igual en todos los planes».
- Causa: `content.ts:96,111`.
- Solución: quitar la línea de las tarjetas de pago o ponerla en las tres. Riesgo de publicidad engañosa. *Complejidad: S.*

**UX-007 · P1 · Confirmado · El límite de la prueba ofrece «Comprar créditos», que no desbloquea el chat**
- Ruta: `/chat` · 390.
- Pasos: agotar los 50 mensajes → aviso «Has usado los 50 mensajes… mira los planes» con «Ver planes» y «Comprar créditos».
- Evidencia: `E08-chat-limite-prueba-avisos-apilados-390.jpg`.
- Causa: `chat/page.tsx:739-748`. El mismo bloque de paywall sirve para contenido (donde los créditos sí valen) y para el límite de chat (`reason: trial_limit`).
- Solución: según `reason`, mostrar solo «Ver planes» y explicar qué incluye cada plan. *Complejidad: S.*

**UX-008 · P1 · Confirmado · A 320 px la cabecera del chat reduce el nombre a «M…»**
- Ruta: `/chat` · 320 (375 justo).
- Evidencia: `E05-chat-cabecera-truncada-320.jpg` (métrica: «Martina» y «en línea» recortados).
- Causa: `chat/page.tsx:588-640`. Atrás, retrato, selector con borde, información y cuenta comparten 320 px.
- Solución: a menos de 360 px, mover «Cambiar de pareja» al menú o al retrato y reducir el selector a icono sin borde. *Complejidad: S.*

**UX-009 · P1 · Confirmado (Chromium) / Riesgo (teclado real) · Espacio útil del chat mínimo en pantallas pequeñas y en horizontal**
- Ruta: `/chat` · 320×568, 568×320, 844×390.
- Pasos:
  - Escribir un mensaje largo: el compositor crece hasta ~6 líneas (~130 px) sin tope visible.
  - Con avisos (oferta de voz, error, paywall) y chips, el área de mensajes baja a ~180 px en 390 y desaparece en horizontal.
  - El panel de información tapa toda la conversación en 568×320.
- Evidencia: `E06-chat-compositor-320.jpg`, `E07-chat-horizontal-568x320.jpg`, `E08`.
- Causa: altura `h-dvh` con cabecera, chips, avisos apilados y compositor sin `max-height`. Con el teclado de iOS, `dvh` no descuenta el teclado (NO PROBADO en Safari).
- Solución:
  - Compositor con `max-height` de ~4 líneas y desplazamiento interno.
  - Un solo aviso visible a la vez (cola).
  - Ocultar los chips mientras se escribe.
  - Panel de información como hoja inferior que se cierra al tocar fuera.
  - Probar con `visualViewport` en iPhone. *Complejidad: M.*

**UX-010 · P1 · Riesgo · El gasto de créditos se confirma con `window.confirm`**
- Ruta: `/chat` (desbloquear foto, vídeo, contenido con créditos).
- Pasos: con 10 créditos pulsar «Desbloquear» → diálogo nativo «Desbloquear esta foto cuesta 1 crédito. ¿Quieres usarlos?».
- Causa: `chat/page.tsx:421,560`.
- Problemas:
  - Botones en el idioma del navegador y sin la marca.
  - Fácil de aceptar sin leer.
  - En navegadores integrados (Instagram, TikTok…) los diálogos pueden estar bloqueados o suprimirse, y entonces no se podría pagar contenido (NO PROBADO).
- Solución: modal propio con el coste, el saldo antes y después, y «Usar 1 crédito» / «Cancelar». *Complejidad: M.*

**UX-011 · P1 · Confirmado · La prueba gratuita no muestra cuánto queda**
- Ruta: `/chat`, `/planes`.
- Pasos: en ningún sitio se ve «te quedan N de 50 mensajes» ni el estado de la foto gratuita. El límite aparece de golpe (`E08`).
- Solución: contador discreto en el chat a partir del 80 % y bloque «Tu prueba» en `/planes`. *Complejidad: M.*

### P2 — Importantes

| ID | Tipo | Ruta · resolución | Incidencia y pasos | Evidencia | Causa probable | Solución | Compl. |
| --- | --- | --- | --- | --- | --- | --- | --- |
| UX-012 | Confirmado | `/chat` · 390 | La foto bloqueada muestra «Desbloquear» sin precio. El coste solo aparece en el diálogo, y con 0 créditos después de pulsar. La landing promete «siempre ves el coste antes». | `E10`, `E17` | `chat/page.tsx:1030-1036` | «Desbloquear · 1 crédito» y saldo visible | S |
| UX-013 | Confirmado | `/chat` | Texto «cuesta 1 crédito. ¿Quieres usarlos?» (plural incorrecto). | p5 | `src/lib/server/billing.ts:146` | «¿Quieres usarlo?» / «usarlos» según cantidad | S |
| UX-014 | Confirmado (código) | `/chat` | Los avisos de la app muestran «fase: generación en Venice · sistema: clasificador · ref …»: nombre del proveedor y detalle interno ante el usuario. | código | `chat/page.tsx:1004-1010` (`STAGE_LABEL`, `SYSTEM_LABEL`) | Mensaje humano + «Código de soporte: xxxx» | S |
| UX-015 | Confirmado | `/crear` | «Venice ha difuminado el retrato por su filtro de contenido»: nombre del proveedor. | código | `crear/page.tsx:349` | «El retrato ha salido difuminado; prueba a describirla de otra forma» | S |
| UX-016 | Confirmado | `/` · 320 | El CTA «Crear mi pareja» de la cabecera se parte en dos líneas dentro de la píldora. | `E01` | `page.tsx` cabecera, sin `whitespace-nowrap` | `whitespace-nowrap` y texto corto («Empezar») a < 360 px | S |
| UX-017 | Confirmado | `/chat` · 390 | «Pedir vídeo» sin créditos devuelve «⚠️ No se ha podido generar el vídeo. Esa foto sigue bloqueada; desbloquéala primero… (ref 8ac6b5ad)»: dos iconos de aviso, referencia técnica y no se dice el coste (5 créditos) ni que hace falta una foto desbloqueada. | `E09` | `chat/page.tsx:447`, `src/lib/client/api.ts:52` | Explicar antes de pedir (coste y requisito) y quitar la referencia del texto principal | M |
| UX-018 | Confirmado | `/chat` | El aviso (`flash`) persiste 7 s y se apila con la oferta de voz y el paywall; se ven hasta 3 bloques a la vez. | `E08`, `E20` | `chat/page.tsx:182-184` | Cola de avisos, uno visible | S |
| UX-019 | Confirmado | `/chat` | Tras una nota de voz sin cupo y con **0 créditos** se ofrece «Activar notas de voz con créditos» (inútil sin saldo) y el banner vuelve en cada nota. | `E18` | lógica de `voiceOffer` | Con 0 créditos: «Comprar créditos». Recordar «Ahora no» por sesión | S |
| UX-020 | Confirmado | `/parejas`, `/chat` (carga) | Error de carga → pantalla con «Error 500» y «Reintentar», sin cabecera ni salida. | `E11` | `api.ts:43` usa `Error ${status}` como texto | «No hemos podido cargar tus parejas» + cabecera + enlace a inicio | S |
| UX-021 | Confirmado | 404 · todas | La página 404 es la de Next por defecto, en inglés («This page could not be found»), sin marca ni enlace. | `E12` | falta `src/app/not-found.tsx` | 404 propia en español con CTA | S |
| UX-022 | Confirmado | `/planes?pago=ok&session_id=…` | Con una sesión de Stripe inexistente se muestra «Pago recibido. Lo estamos confirmando…» y luego «Pago recibido. Si tu saldo…». | `E13` | `planes/page.tsx:80,90` | Si `confirm` responde «no pagado» o «no encontrado», decir «No hemos podido confirmar el pago» | S |
| UX-023 | Confirmado (datos simulados) | `/planes` impago | Con `past_due` el texto pide actualizar el método de pago, pero el único botón dice «Cambiar de plan o cancelar». | `E14` | `planes/page.tsx:176` | Botón principal «Actualizar método de pago» (portal) | S |
| UX-024 | Confirmado | `/crear` | «Generar retrato» se deshabilita con descripción < 10 caracteres o sin edad, sin decir por qué. El aviso «regenera el retrato» y el botón deshabilitado quedan bajo el pliegue en móvil. | `E15`, `E16` | `crear/page.tsx` (`canGenerate`) | Ayuda bajo el campo («mínimo 10 caracteres») y aviso junto al formulario | S |
| UX-025 | Confirmado (axe) | `/crear` · 390/1440 | Texto «Elige su edad» del selector con contraste 2,77:1. | `E15` | `text-ink-soft/60` en `select` | Usar `text-ink-soft` (≥ 4,5:1) | S |
| UX-026 | Confirmado (axe) | `/parejas` · 390/1440 | Insignia «Activa» (blanco sobre `emerald-600`, 12 px) con contraste 3,59:1. | `E19` | `parejas/page.tsx:204` | `emerald-700` o texto oscuro | S |
| UX-027 | Riesgo (CSS confirmado) | `/parejas` (editar), `/cuenta` (ELIMINAR) | Campos a 14 px. Safari iOS amplía la página al enfocar campos < 16 px (NO PROBADO en iPhone). | p5 (`14px`) | `text-sm` heredado por `input` | `text-base` en los campos | S |
| UX-028 | Confirmado | `/` · móviles | Objetivos táctiles pequeños: «Entrar» 43×23, anclas 20 px de alto, preguntas de la FAQ 24 px (el resto de la fila no responde), pie 20 px. En el chat, «Ver planes» de la foto bloqueada mide 60×16. | p1/p3 | clases de enlace sin padding | Área mínima 44×44 (padding o `::after`) | S |
| UX-029 | Confirmado | Global | Navegación inconsistente: `/parejas` solo tiene el menú de cuenta (sin «Ir al chat»), `/crear` muestra «Mis parejas» a quien no tiene ninguna, `/planes` y `/cuenta` tienen «Ir al chat». No hay barra común. | p3 | cabeceras por página | Cabecera compartida (Chat · Parejas · Planes · Cuenta) | M |
| UX-030 | Riesgo | `/verificar-edad` | La fecha de nacimiento es un `input type=date` nativo. En Chromium mostró «mm/dd/yyyy» con idioma `es-ES`, y en móvil obliga a retroceder décadas en un selector. | `p2-tras-bloqueo` | `verificar-edad/page.tsx` | Tres selectores (día/mes/año) o lo que exija el proveedor certificado (UX-003) | S |
| UX-031 | Confirmado | rutas desconocidas | Sin cookie de edad, una URL inexistente lleva a la puerta de edad en vez de a la 404. | p1 | `src/proxy.ts` | Excluir del filtro de edad las rutas no definidas o mostrar la 404 | S |
| UX-032 | Confirmado | `/` | Precios, cuotas y packs de la landing están escritos a mano (`content.ts`), mientras `/planes` los lee de la base de datos. Los textos ya difieren: «Chat con uso razonable» y «Cancelas cuando quieras desde tu perfil» frente a «Chat con tus parejas». | código + capturas | `content.ts` | Generar las tarjetas desde la misma fuente (`plans`, `credit_packs`, `content_prices`) | M |

### P3 — Menores

| ID | Tipo | Ruta | Incidencia | Solución | Compl. |
| --- | --- | --- | --- | --- | --- |
| UX-033 | Confirmado | `/chat` | El panel de información no se cierra con Escape ni tocando fuera; sigue abierto al grabar o enviar. | Cerrar con Escape o al tocar fuera; hoja inferior en móvil | S |
| UX-034 | Confirmado | `/chat` · móvil | El selector de pareja es un corazón sin texto a < 768 px: el icono no comunica «cambiar de pareja». | Retrato apilado o icono de intercambio + `aria-label` visible | S |
| UX-035 | Confirmado | `/cuenta` | El texto de eliminación dice «Tu pareja IA» (singular) con varias parejas. | «Tus parejas, sus retratos…» | S |
| UX-036 | Confirmado | `/cuenta` | El interruptor «Notas de voz con créditos» cambia solo tras responder el servidor y sin confirmación visible («Guardado»). | Estado optimista + aviso breve | S |
| UX-037 | Sugerencia (código) | `/cuenta` | La frase se compara de forma exacta (`cuenta/page.tsx:57`): «eliminar» en minúsculas no habilita el botón. Se indica «escribe **ELIMINAR**», pero no hay mensaje si no coincide. | Comparar sin distinguir mayúsculas o avisar | S |
| UX-038 | Confirmado | `/planes` | Con el catálogo vacío las secciones «Suscripciones» y «Comprar créditos» salen vacías. El error de carga no ofrece «Reintentar». | Estado vacío y botón de reintento | S |
| UX-039 | Confirmado | `/verificar-edad` tras bloqueo | Tras declararse menor, la puerta sigue accesible y responde «ok» a una fecha adulta, aunque luego redirige a `/bloqueado` (el bloqueo se mantiene). | Mostrar directamente el estado bloqueado | S |
| UX-040 | Confirmado | `/chat` | Tras el límite de la prueba, el compositor sigue activo y cada envío vuelve a chocar con el aviso. | Compositor en modo «límite alcanzado» con CTA | S |
| UX-041 | Confirmado | `/crear` | Con nombres largos, «Confirmar y hablar con Alejandra Sofía de la Fuente» ocupa dos líneas. | Usar solo el primer nombre o «Confirmar y empezar a hablar» | S |
| UX-042 | Confirmado | `/` | Insignia «Más elegido» en Basic sin datos que la respalden. | Quitar hasta tener datos («Recomendado» si es decisión comercial) | S |
| UX-043 | Confirmado | `/crear` | Botón de escucha deshabilitado visible (CTA muerto) mientras no exista la función. | Ocultarlo hasta que funcione (ver UX-005) | S |
| UX-044 | Sugerencia | Global | Sin `apple-touch-icon`, `manifest`, imagen Open Graph ni tema para el modo oscuro del sistema. `robots: noindex` está fijo en `layout.tsx` (decidir para producción). | Añadir iconos/OG; decidir indexación | S |
| UX-045 | Sugerencia | `/chat` | El estado «en línea» con punto verde sugiere presencia humana permanente. | Valorar quitarlo o «IA · disponible» | S |
| UX-046 | Riesgo | `/chat` (recuerdos) | El panel muestra los recuerdos, pero no permite corregirlos ni borrarlos individualmente (decisión aprobada para D2). | Incluir en D2 | M |

---

## 5. Auditoría de CTA

| CTA | Dónde | Visible / ubicación | Texto | Destino / acción | Feedback y carga | Doble pulsación | Estado |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Crear mi pareja (×3) | Landing | Sí; a 320 se parte (UX-016) | Claro | `/crear` → puerta de edad → acceso → crear | Navegación | n/a | ⚠️ |
| Ver cómo funciona | Landing | Sí | Claro | Ancla `#como-funciona` (respeta la cabecera fija) | Desplazamiento | n/a | ✅ |
| Empezar gratis / Próximamente | Landing #planes | Sí | «Próximamente» contradice `/planes` | `/crear` / deshabilitado | — | n/a | ❌ UX-004 |
| Entrar | Landing cabecera | Sí, pequeño (43×23) | Claro | `/acceder` | — | n/a | ⚠️ UX-028 |
| Entrar (edad) | `/verificar-edad` | Sí | Claro | `next` o `/bloqueado` | «Comprobando…», deshabilitado sin datos | Deshabilitado al enviar | ✅ |
| Continuar con Google / Apple / correo | `/acceder` | Sí | Apple «· próximamente» | OAuth / paso de correo | Exige términos | `busy` | ✅ (Google ⛔) |
| Enviarme el código / Reenviar / Cambiar correo | `/acceder` | Sí | Claro, con cuenta atrás | API OTP | «Enviando…», «Espera N s» | `busy` | ✅ |
| Entrar (código) | `/acceder` | Sí; envío automático a 6 dígitos | Claro | `/crear` o `/chat` | «Comprobando…»; error y borrado del código | `busy` | ✅ |
| Generar / Regenerar retrato | `/crear` | Sí | Claro | API retrato | Superposición «Creando su retrato… ~20 s» | Deshabilitado | ⚠️ UX-024 |
| Confirmar y hablar con X | `/crear` | En móvil, bajo el retrato (desplazamiento automático) | Largo (UX-041) | `/chat?p=` | «Guardando…» | ✅ 1 pareja con doble pulsación | ✅ |
| Escuchar su voz | `/crear` | Deshabilitado | «próximamente» | — | — | — | ❌ UX-005/043 |
| Enviar / Intro | `/chat` | Sí | Icono + `aria-label` | API chat | «escribiendo…», puntos | ✅ sin duplicados | ✅ |
| Pedir foto / Pedir vídeo | `/chat` | Chips 36 px | Claro, sin coste | API foto/vídeo | Mensaje del usuario + espera | Deshabilitado con `busy` | ⚠️ UX-017 |
| Desbloquear | `/chat` foto | Sí | Sin precio | Diálogo nativo → API | Recarga del mensaje | — | ⚠️ UX-010/012 |
| Ver planes (foto) | `/chat` | 60×16 px | Claro | `/planes` | — | — | ⚠️ UX-028 |
| Grabar / detener / enviar nota | `/chat` | Sí | Iconos con `aria-label` | Micrófono → API | «Grabando… 0:02 / 1:00», «Transcribiendo…» | — | ✅ (🔶 simulado) |
| Activar notas de voz con créditos / Ver créditos / Ahora no | `/chat` | Banner | Claro | API / `/planes` / cierra | Estado | — | ⚠️ UX-019 |
| Ver planes / Comprar créditos / Cerrar (paywall) | `/chat` | Banner | «Comprar créditos» engañoso en el límite de chat | `/planes`, `/planes#creditos-h` | — | — | ❌ UX-007 |
| Cambiar de pareja | `/chat` | Corazón | Ambiguo en móvil | Lista de parejas | Deshabilitado mientras responde | — | ⚠️ UX-034 |
| Chatear / Editar / Eliminar / Elegir activas / Guardar | `/parejas` | Sí | Claro | Chat / edición en línea / confirmación por nombre | «Guardando…», «Eliminando…» | Deshabilitado con `busy` | ✅ |
| Suscribirme a X / Cambiar a X / Plan actual | `/planes` | Sí | Claro | API checkout → Stripe | «Abriendo…» | ✅ 1 petición | ✅ (página de Stripe ⛔) |
| Comprar N créditos | `/planes` | Tarjetas | `aria-label` con precio | API checkout | «Abriendo…» | Deshabilitado con `busy` | 🔶 |
| Cambiar de plan o cancelar | `/planes` | Solo con suscripción | En impago no es la acción correcta | Portal de Stripe | «Abriendo…» | — | ⚠️ UX-023 (portal ⛔) |
| Quiero eliminar mi cuenta → Eliminar definitivamente / Cancelar | `/cuenta` | Sí | Claro | API → `/acceder?cuenta=eliminada` | «Eliminando tu cuenta…» | ✅ | ✅ |
| Cerrar sesión | Menú de cuenta | Sí | Claro | `/acceder?sesion=cerrada` | «Cerrando sesión…» | Deshabilitado | ✅ |
| Volver al inicio | `/legal/*` | Sí | Claro | `/` | — | — | ✅ |

---

## 6. Consistencia de diseño

**Correcto.**
- Paleta y tokens en `globals.css` (oklch) usados en toda la app.
- Una sola familia tipográfica (Inter), jerarquía clara (titulares 30–64 px, texto 15–18 px).
- Radios de tarjeta uniformes (1,75 rem) y botones en píldora con 3 variantes y alturas de 44/52 px.
- Errores en rosa suave, avisos en crema e iconografía lineal homogénea.
- Sin desbordamiento horizontal en ninguna resolución.
- `axe-core` limpio en las páginas públicas; `lang="es"`, `viewport-fit=cover` y márgenes de zona segura en el chat.

**Inconsistencias:**

| Tema | Detalle |
| --- | --- |
| Navegación | Cabeceras distintas por página (UX-029); el chat tiene cabecera propia (correcto) pero el resto no comparte una. |
| Mensajes de estado | Tres sistemas: banners de página, `flash` del chat (7 s), diálogos nativos (UX-010) y avisos de la app con detalle técnico (UX-014). |
| Color de acento en casillas | `accent-[var(--brand)]`, `accent-brand` y `accent-[var(--color-brand,#c2410c)]`; el *fallback* naranja es ajeno a la paleta. |
| Verde | La insignia «Activa» y los abonos usan `emerald-*` de Tailwind, fuera de los tokens. |
| Microcopy técnico | «Venice», «fase», «sistema», «ref», «Error 500». |
| Plural/singular | «1 crédito… usarlos», «Tu pareja IA». |
| Fuentes de datos | Planes de la landing frente a los de `/planes` (UX-032). |
| Avisos de «próximamente» | Apple, escucha de voz, pagos en la landing: conviven funciones «próximamente» con otras ya activas. |

---

## 7. Fricciones de conversión

1. **Registro.**
   - Cuatro pantallas antes de crear: landing → edad → acceso (opciones → correo → código).
   - En el paso de opciones, el registro por correo exige marcar términos antes de pulsar «Continuar con correo», y ese texto se repite en la puerta de edad.
   - Sugerencia: unificar los consentimientos en un solo paso y llevar al usuario directamente al correo, con Google como alternativa.
2. **Creación.**
   - El mínimo de 10 caracteres no se explica (UX-024).
   - La voz no se puede escuchar pese a prometerse (UX-005).
   - En móvil el CTA final queda bajo el retrato (aunque hay desplazamiento automático).
3. **Uso del chat.**
   - Sin contador de prueba (UX-011).
   - Coste invisible en fotos bloqueadas y vídeos (UX-012, UX-017).
   - Avisos apilados que tapan la conversación (UX-009, UX-018).
4. **Descubrimiento de funciones.**
   - Las notas de voz se descubren por el icono del micrófono.
   - El vídeo depende de una foto desbloqueada y eso no se explica.
   - No hay *onboarding* en el primer mensaje: solo «Escribe tu primer mensaje para saludar a X». Sugerencia: 2–3 mensajes sugeridos.
5. **Compra y suscripción.**
   - La landing dice que no se puede pagar (UX-004).
   - El paywall del chat ofrece créditos que no sirven (UX-007).
   - `/planes` no compara con la prueba gratuita ni destaca un plan recomendado.
   - El estado de impago tiene un CTA equivocado (UX-023).
   - La vuelta de Stripe afirma «Pago recibido» sin confirmación (UX-022).
   - Los diálogos nativos para gastar créditos dan poca confianza (UX-010).

---

## 8. Plan de corrección recomendado

| Fase | Contenido | Hallazgos | Esfuerzo orientativo |
| --- | --- | --- | --- |
| 1. Bloqueantes legales | Textos legales definitivos, enlaces en la puerta de edad, proveedor de verificación de edad | UX-001, 002, 003, 030 | L (depende de legal/proveedor) |
| 2. Oferta coherente | Landing y FAQ alineadas con `/planes` y generadas desde la BD; quitar promesas no cumplidas; «memoria» igual en todos los planes; paywall del chat según el motivo; contador de prueba | UX-004, 005, 006, 007, 011, 032, 042, 043 | M |
| 3. Chat móvil | Cabecera a 320, compositor con tope, cola de avisos, panel como hoja, modal propio de créditos con precio visible, vídeo explicado | UX-008, 009, 010, 012, 013, 017, 018, 019, 033, 034, 040 | M–L |
| 4. Errores, pagos y textos técnicos | 404 propia, errores humanos con salida, confirmación real de pagos, CTA de impago, sin nombres de proveedor ni detalle interno | UX-014, 015, 020, 021, 022, 023, 031, 038, 039 | M |
| 5. Pulido y accesibilidad | Contraste, objetivos táctiles, campos de 16 px, navegación común, textos, interruptor con confirmación, iconos y OG | UX-016, 024, 025, 026, 027, 028, 029, 035, 036, 037, 041, 044, 045 | M |
| 6. Validación en dispositivos reales | Safari iPhone (teclado, zona segura, zoom, diálogos), Chrome Android, Stripe Checkout/portal en TEST, Google OAuth, correo real | todos los ⛔ | M |

Las correcciones de las fases 2–5 son mayoritariamente de complejidad S. Ninguna requiere migraciones de base de datos, salvo exponer el estado de la prueba (UX-011), que puede leer datos ya existentes.

---

## 9. Checklist preproducción (UX/UI y funcional)

- [ ] Términos, privacidad, cookies, aviso legal y condiciones de contratación publicados y enlazados desde la puerta de edad, el registro, `/planes` y el pie (UX-001/002).
- [ ] Verificación de edad con proveedor certificado; sin texto «provisional» (UX-003).
- [ ] Landing, FAQ y `/planes` muestran los mismos precios, cuotas y estado de los pagos (UX-004/032).
- [ ] Ninguna promesa de la landing sin función real (escucha de voz, memoria por plan, «Más elegido») (UX-005/006/042).
- [ ] El paywall del límite de chat solo ofrece planes (UX-007); contador de prueba visible (UX-011).
- [ ] Chat usable a 320×568 y en horizontal con teclado abierto en iPhone y Android reales (UX-008/009).
- [ ] Gasto de créditos con modal propio y precio visible antes de pulsar (UX-010/012/017).
- [ ] Sin «Venice», «fase/sistema», «Error 500» ni referencias técnicas en el texto principal (UX-014/015/020).
- [ ] 404 propia en español (UX-021).
- [ ] La vuelta de Stripe distingue pagado, pendiente y no encontrado (UX-022); impago con «Actualizar método de pago» (UX-023).
- [ ] Contraste AA en todos los textos (UX-025/026); objetivos táctiles ≥ 44 px (UX-028); campos ≥ 16 px (UX-027).
- [ ] Prueba manual completa en **Safari iPhone** y **Chrome Android**: registro, código por correo real, crear, chat, nota de voz, foto, desbloqueo, compra TEST en Stripe Checkout, portal, cancelación, borrado de cuenta.
- [ ] Prueba de Stripe Checkout y portal en TEST desde una red que permita `checkout.stripe.com`.
- [ ] Decisión sobre `robots: noindex`, iconos de la app e imagen OG (UX-044).
- [ ] Revisión final de microcopy (plurales, singulares de «pareja», tono).

---

## 10. Evidencias

Capturas en `docs/auditoria-ux/` (JPEG comprimido; las originales a resolución completa están en el directorio de la sesión):

| Fichero | Hallazgo |
| --- | --- |
| E01-landing-cabecera-320 | UX-016 |
| E02-landing-planes-pagos-no-disponibles-320 | UX-004, UX-006, UX-042 |
| E03-legal-placeholder-390 | UX-001 |
| E04-edad-consentimiento-sin-enlaces-390 | UX-002, UX-003 |
| E05-chat-cabecera-truncada-320 | UX-008 |
| E06-chat-compositor-320 | UX-009 |
| E07-chat-horizontal-568x320 | UX-009, UX-033 |
| E08-chat-limite-prueba-avisos-apilados-390 | UX-007, UX-011, UX-018 |
| E09-chat-video-error-tecnico-390 | UX-017 |
| E10-chat-foto-bloqueada-sin-precio-390 | UX-012 |
| E11-parejas-error-500-390 | UX-020 |
| E12-404-ingles-390 | UX-021 |
| E13-planes-pago-recibido-sesion-invalida-390 | UX-022 |
| E14-planes-impago-cta-390 | UX-023 |
| E15-crear-vacio-390 | UX-024, UX-025 |
| E16-crear-aviso-regenerar-390 | UX-024 |
| E17-desbloquear-sin-creditos-390 | UX-012 |
| E18-oferta-voz-con-0-creditos-390 | UX-019 |
| E19-parejas-insignia-activa-390 | UX-026 |
| E20-chat-sin-conexion-390 | Correcto (texto conservado) y UX-018 |
| E21-planes-escritorio-1440 | Referencia de `/planes` (datos simulados) |
| E22-chat-escritorio-1440 | Referencia del chat en escritorio |

Datos de `/planes` en E14, E21 y en los estados impago/cancelado: **simulados** (respuesta de `/api/billing/summary` interceptada con los precios de las migraciones 0008/0019), porque el Supabase simulado no tiene catálogo.
